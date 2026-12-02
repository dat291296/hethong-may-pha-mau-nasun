BEGIN;

CREATE OR REPLACE FUNCTION public.list_withdrawal_technicians(p_region text)
RETURNS TABLE(id uuid, full_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, p.full_name FROM public.profiles p
  WHERE public.has_active_app_session()
    AND public.technician_can_write_region(p_region)
    AND p_region IN ('Miền Bắc', 'Miền Trung', 'Miền Nam')
    AND p.role = 'technician' AND p.is_active AND p.managed_region = p_region
    AND nullif(btrim(p.full_name), '') IS NOT NULL
  ORDER BY p.full_name, p.id;
$$;

REVOKE ALL ON FUNCTION public.list_withdrawal_technicians(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_withdrawal_technicians(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.execute_equipment_workflow(
  p_operation_id TEXT,
  p_workflow TEXT,
  p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_request_hash TEXT := encode(sha256(convert_to(p_workflow || p_payload::text, 'UTF8')), 'hex');
  v_event_date DATE := COALESCE(NULLIF(COALESCE(p_payload->>'installedDate',p_payload->>'withdrawDate',p_payload->>'transferDate'),'')::DATE,(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_result JSONB;
  v_set public.system_sets%ROWTYPE;
  v_target_npp public.distributors%ROWTYPE;
  v_source_npp_id TEXT;
  v_source_npp public.distributors%ROWTYPE;
  v_withdrawal_technician_id uuid;
  v_technician_name TEXT := COALESCE(p_payload->>'technician', '');
  v_set_code TEXT := NULLIF(BTRIM(p_payload->>'setCode'), '');
  v_target_npp_id TEXT := NULLIF(BTRIM(COALESCE(p_payload->>'nppId', p_payload->>'newNppId')), '');
  v_warehouse_region TEXT := COALESCE(NULLIF(BTRIM(p_payload->>'warehouseRegion'), ''), 'Miền Bắc');
  v_is_closure BOOLEAN := COALESCE((p_payload->>'isDistributorClosure')::BOOLEAN, FALSE);
  v_audit_id TEXT := 'AUDIT-' || p_operation_id;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;
  IF COALESCE(public.get_my_role(),'') NOT IN ('admin', 'manager', 'technician', 'qc') THEN
    RAISE EXCEPTION 'FORBIDDEN_WORKFLOW' USING ERRCODE='42501';
  END IF;
  IF p_operation_id IS NULL OR BTRIM(p_operation_id) = '' OR v_set_code IS NULL THEN
    RAISE EXCEPTION 'INVALID_WORKFLOW_PAYLOAD';
  END IF;
  IF p_workflow NOT IN ('INSTALL', 'WITHDRAW', 'TRANSFER') THEN
    RAISE EXCEPTION 'INVALID_WORKFLOW_TYPE';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation_id, 0));
  SELECT result INTO v_existing
  FROM public.sync_operations
  WHERE operation_id = p_operation_id;
  IF FOUND THEN
    IF v_existing->>'actorId' IS DISTINCT FROM auth.uid()::text OR v_existing->>'requestHash' IS DISTINCT FROM v_request_hash THEN
      RAISE EXCEPTION 'OPERATION_ID_REUSE_MISMATCH' USING ERRCODE = '23514';
    END IF;
    RETURN v_existing;
  END IF;

  SELECT * INTO v_set
  FROM public.system_sets
  WHERE set_code = v_set_code
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SYSTEM_SET_NOT_FOUND: %', v_set_code;
  END IF;
  v_source_npp_id := v_set.npp_id;
  IF NOT public.can_access_region(v_set.region) OR
     (public.get_my_role()='technician' AND NOT public.technician_can_write_region(v_set.region)) THEN
    RAISE EXCEPTION 'FORBIDDEN_WORKFLOW_REGION' USING ERRCODE='42501';
  END IF;
  IF (p_workflow='INSTALL' AND v_set.status NOT IN ('TRONG_KHO','DA_THU_HOI')) OR
     (p_workflow IN ('WITHDRAW','TRANSFER') AND v_set.status NOT IN ('DA_LAP_DAT','BAO_THUONG_BAO_TRI')) THEN
    RAISE EXCEPTION 'INVALID_WORKFLOW_STATE' USING ERRCODE='23514';
  END IF;
  IF v_event_date>(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date OR public.is_month_locked(v_event_date) THEN
    RAISE EXCEPTION 'WORKFLOW_DATE_LOCKED_OR_FUTURE' USING ERRCODE='23514';
  END IF;
  IF LENGTH(COALESCE(p_payload->>'notes',''))>4000 OR LENGTH(COALESCE(p_payload->>'reason',''))>1000 THEN
    RAISE EXCEPTION 'WORKFLOW_TEXT_TOO_LONG' USING ERRCODE='23514';
  END IF;
  IF p_workflow='WITHDRAW' AND NULLIF(BTRIM(p_payload->>'reason'),'') IS NULL THEN
    RAISE EXCEPTION 'WITHDRAW_REASON_REQUIRED' USING ERRCODE='23514';
  END IF;
  IF p_payload ? 'photos' AND (jsonb_typeof(p_payload->'photos')<>'array' OR jsonb_array_length(p_payload->'photos')>6) THEN
    RAISE EXCEPTION 'INVALID_WORKFLOW_PHOTOS' USING ERRCODE='23514';
  END IF;


  IF p_workflow = 'WITHDRAW' THEN
    SELECT * INTO v_source_npp FROM public.distributors WHERE id = v_source_npp_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'WITHDRAW_SOURCE_REQUIRED' USING ERRCODE = '23514'; END IF;
    IF NOT public.technician_can_write_region(v_source_npp.region)
       OR NOT public.technician_can_write_region(v_set.region)
       OR (v_is_closure AND EXISTS (
         SELECT 1 FROM public.system_sets s WHERE s.npp_id = v_source_npp_id
           AND NOT public.technician_can_write_region(s.region))) THEN
      RAISE EXCEPTION 'FORBIDDEN_WORKFLOW_REGION' USING ERRCODE = '42501';
    END IF;
    IF COALESCE(p_payload->>'technicianId', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'WITHDRAW_TECHNICIAN_REQUIRED' USING ERRCODE = 'NWT01';
    END IF;
    v_withdrawal_technician_id := (p_payload->>'technicianId')::uuid;
    SELECT t.full_name INTO v_technician_name
      FROM public.list_withdrawal_technicians(v_source_npp.region) t
      WHERE t.id = v_withdrawal_technician_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'WITHDRAW_TECHNICIAN_REGION' USING ERRCODE = 'NWT02'; END IF;
    v_warehouse_region := v_source_npp.region;
  END IF;

  IF p_workflow IN ('INSTALL', 'TRANSFER') THEN
    IF v_target_npp_id IS NULL THEN RAISE EXCEPTION 'TARGET_NPP_REQUIRED'; END IF;
    SELECT * INTO v_target_npp
    FROM public.distributors
    WHERE id = v_target_npp_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'TARGET_NPP_NOT_FOUND: %', v_target_npp_id; END IF;
    IF v_target_npp.status <> 'Đang hợp tác' THEN RAISE EXCEPTION 'TARGET_NPP_INACTIVE: %', v_target_npp_id; END IF;
    IF NOT public.can_access_region(v_target_npp.region) OR
       (public.get_my_role()='technician' AND NOT public.technician_can_write_region(v_target_npp.region)) THEN
      RAISE EXCEPTION 'FORBIDDEN_TARGET_REGION' USING ERRCODE='42501';
    END IF;
    IF p_workflow='TRANSFER' AND v_source_npp_id=v_target_npp_id THEN
      RAISE EXCEPTION 'SAME_SOURCE_AND_TARGET' USING ERRCODE='23514';
    END IF;


    UPDATE public.system_sets
    SET npp_id = v_target_npp.id,
        npp_name = v_target_npp.name,
        region = v_target_npp.region,
        province = v_target_npp.province,
        status = 'DA_LAP_DAT',
        agent_status = CASE WHEN p_workflow = 'INSTALL' THEN 'Online' ELSE agent_status END,
        install_date = CASE WHEN p_workflow = 'INSTALL' THEN NULLIF(p_payload->>'installedDate', '')::DATE ELSE install_date END,
        last_maintenance_date = CASE WHEN p_workflow = 'INSTALL' THEN NULLIF(p_payload->>'installedDate', '')::DATE ELSE last_maintenance_date END,
        next_maintenance_due = CASE WHEN p_workflow = 'INSTALL' THEN NULLIF(p_payload->>'nextMaintenanceDue', '')::DATE ELSE next_maintenance_due END,
        stabilizer = CASE WHEN p_workflow = 'INSTALL' THEN COALESCE(p_payload->>'stabilizer', stabilizer) ELSE stabilizer END,
        technician = COALESCE(NULLIF(p_payload->>'technician', ''), technician),
        installation_photos = CASE WHEN p_workflow = 'INSTALL' THEN COALESCE(p_payload->'photos', '[]'::JSONB) ELSE installation_photos END
    WHERE set_code = v_set_code;


  ELSE
    IF v_is_closure AND v_source_npp_id IS NOT NULL THEN
      UPDATE public.distributors SET status = 'Đã ngưng hợp tác' WHERE id = v_source_npp_id;
      UPDATE public.system_sets
      SET npp_id = NULL,
          npp_name = 'Tự do trong kho',
          region = v_warehouse_region,
          status = 'TRONG_KHO',
          agent_status = 'Offline',
          notes = CONCAT_WS(E'\n', NULLIF(notes, ''), 'Tự động thu hồi do NPP ngưng hợp tác.')
      WHERE npp_id = v_source_npp_id;
    ELSE
      UPDATE public.system_sets
      SET npp_id = NULL,
          npp_name = 'Tự do trong kho',
          region = v_warehouse_region,
          status = 'TRONG_KHO',
          agent_status = 'Offline'
      WHERE set_code = v_set_code;
    END IF;
  END IF;

  PERFORM public.create_audit_log(jsonb_build_object(
    'id', v_audit_id,
    'type', CASE p_workflow WHEN 'INSTALL' THEN 'LẮP ĐẶT MỚI' WHEN 'WITHDRAW' THEN 'THU HỒI' ELSE 'ĐIỀU CHUYỂN NPP' END,
    'set_code', v_set_code,
    'npp_id', COALESCE(v_target_npp.id, v_source_npp_id, '—'),
    'npp_name', COALESCE(v_target_npp.name, v_source_npp.name, v_set.npp_name, ''),
    'serial_list', 'Bộ máy ' || v_set_code,
    'technician', v_technician_name,
    'reason', COALESCE(p_payload->>'reason', CASE p_workflow WHEN 'INSTALL' THEN 'Lắp mới bộ máy pha màu cho NPP' ELSE '' END),
    'notes', COALESCE(p_payload->>'notes', ''),
    'severity', CASE WHEN p_workflow = 'WITHDRAW' THEN 'WARNING' ELSE 'INFO' END
  ));

  v_result := jsonb_build_object(
    'ok', TRUE,
    'actorId', auth.uid(),
    'requestHash', v_request_hash,
    'operationId', p_operation_id,
    'workflow', p_workflow,
    'setCode', v_set_code,
    'completedAt', NOW()
  );
  IF p_workflow = 'WITHDRAW' THEN
    v_result := v_result || jsonb_build_object(
      'withdrawalDate', v_event_date,
      'withdrawalTechnicianId', v_withdrawal_technician_id,
      'withdrawalRegion', v_source_npp.region,
      'withdrawalBrand', v_source_npp.brand
    );
  END IF;
  INSERT INTO public.sync_operations (operation_id, workflow, entity_id, result, user_id, payload_hash)
  VALUES (p_operation_id, p_workflow, v_set_code, v_result, auth.uid(), v_request_hash);
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.execute_equipment_workflow(TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.execute_equipment_workflow(TEXT, TEXT, JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_dashboard_withdrawals()
RETURNS TABLE(id text, npp_id text, npp_name text, set_code text, withdrawn_on date,
  recorded_at timestamptz, technician text, region text, brand text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT a.id, a.npp_id, coalesce(nullif(btrim(a.npp_name), ''), d.name, a.npp_id), a.set_code,
    CASE WHEN pg_input_is_valid(o.result->>'withdrawalDate', 'date')
      THEN (o.result->>'withdrawalDate')::date
      ELSE (a.timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')::date END,
    a.timestamp, a.technician, scope.region, coalesce(o.result->>'withdrawalBrand', d.brand)
  FROM public.audit_logs a
  LEFT JOIN public.distributors d ON d.id = a.npp_id
  LEFT JOIN public.sync_operations o ON o.operation_id = substr(a.id, 7)
    AND a.id LIKE 'AUDIT-%' AND o.workflow = 'WITHDRAW' AND o.entity_id = a.set_code
    AND o.user_id IS NOT DISTINCT FROM a.user_id
  CROSS JOIN LATERAL (SELECT CASE WHEN o.result->>'withdrawalRegion' IN ('Miền Bắc', 'Miền Trung', 'Miền Nam')
    THEN o.result->>'withdrawalRegion' ELSE d.region END AS region) scope
  WHERE a.type = 'THU HỒI' AND a.npp_id NOT IN ('', '—')
    AND public.can_view_region(scope.region)
  ORDER BY 5 DESC, a.timestamp DESC, a.id;
$$;

REVOKE ALL ON FUNCTION public.list_dashboard_withdrawals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_dashboard_withdrawals() TO authenticated;

ALTER TABLE public.technical_documents DROP CONSTRAINT technical_document_source;
ALTER TABLE public.technical_documents ADD CONSTRAINT technical_document_source CHECK (
  (url IS NOT NULL AND storage_path IS NULL)
  OR (url IS NULL AND storage_path IS NOT NULL
    AND storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](docx|xlsx|pptx|doc|xls|ppt|odt|ods|odp|rtf|dwg|dxf|csv|txt|pdf|png|jpg|jpeg|webp|gif|bmp|tif|tiff)$'
    AND split_part(storage_path, '/', 1) = created_by::text
    AND file_name IS NOT NULL AND length(file_name) BETWEEN 1 AND 255
    AND file_size IS NOT NULL AND file_size BETWEEN 1 AND 20971520
    AND mime_type IS NOT NULL AND mime_type IN ('application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation','application/msword','application/vnd.ms-excel','application/vnd.ms-powerpoint','application/vnd.oasis.opendocument.text','application/vnd.oasis.opendocument.spreadsheet','application/vnd.oasis.opendocument.presentation','application/rtf','image/vnd.dwg','image/vnd.dxf','text/csv','text/plain','application/pdf','image/png','image/jpeg','image/webp','image/gif','image/bmp','image/tiff'))
);

UPDATE storage.buckets SET allowed_mime_types = ARRAY(
  SELECT DISTINCT item FROM unnest(allowed_mime_types || ARRAY[
    'application/msword','application/vnd.ms-excel','application/vnd.ms-powerpoint',
    'application/vnd.oasis.opendocument.text','application/vnd.oasis.opendocument.spreadsheet',
    'application/vnd.oasis.opendocument.presentation','application/rtf','image/vnd.dwg','image/vnd.dxf'
  ]) AS item ORDER BY item
) WHERE id = 'technical-documents' AND public = false;

ALTER POLICY technical_files_insert ON storage.objects WITH CHECK (
  bucket_id = 'technical-documents'
  AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](docx|xlsx|pptx|doc|xls|ppt|odt|ods|odp|rtf|dwg|dxf|csv|txt|pdf|png|jpg|jpeg|webp|gif|bmp|tif|tiff)$'
  AND split_part(name,'/',1) = auth.uid()::text
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_active AND role IN ('admin','technician'))
);

NOTIFY pgrst, 'reload schema';
COMMIT;
