BEGIN;

CREATE TABLE IF NOT EXISTS nasun_internal.withdrawal_scope (
  transaction_id xid8 PRIMARY KEY,
  actor uuid NOT NULL,
  set_code text NOT NULL
);
REVOKE ALL ON nasun_internal.withdrawal_scope FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION nasun_internal.has_withdrawal_scope(p_set_code text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM nasun_internal.withdrawal_scope s
    WHERE s.transaction_id = pg_catalog.pg_current_xact_id_if_assigned()
      AND s.actor = auth.uid() AND s.set_code = p_set_code
  );
$$;
REVOKE ALL ON FUNCTION nasun_internal.has_withdrawal_scope(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_withdrawal_machines()
RETURNS TABLE("setCode" text, "managementCode" text, "nppId" text, "nppName" text,
              region text, province text, ownership text, status text, "updatedAt" timestamptz, brand text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.set_code, s.management_code, d.id, d.name, s.region, d.province,
         s.ownership, s.status, s.updated_at, d.brand
  FROM public.system_sets s JOIN public.distributors d ON d.id = s.npp_id
  WHERE public.has_active_app_session() AND public.get_my_role() = 'technician'
    AND s.status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI')
    AND s.ownership IS DISTINCT FROM 'CUSTOMER'
    AND s.region = d.region AND d.region IN ('Miền Bắc', 'Miền Trung', 'Miền Nam');
$$;
REVOKE ALL ON FUNCTION public.list_withdrawal_machines() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.list_withdrawal_machines() TO authenticated;

CREATE OR REPLACE FUNCTION public.list_withdrawal_technicians(p_region text)
RETURNS TABLE(id uuid, full_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id, p.full_name FROM public.profiles p
  WHERE public.has_active_app_session()
    AND public.get_my_role() IN ('admin','manager','technician','qc')
    AND (public.get_my_role() = 'technician' OR public.technician_can_write_region(p_region))
    AND p_region IN ('Miền Bắc', 'Miền Trung', 'Miền Nam') AND p.is_active
    AND (p.role = 'admin' OR (p.role = 'technician' AND (p.managed_region = p_region OR p.id = auth.uid())))
    AND NULLIF(btrim(p.full_name), '') IS NOT NULL
  ORDER BY p.full_name, p.id;
$$;

DO $migration$
DECLARE
  field_fn text := replace(pg_get_functiondef('public.execute_field_command(jsonb)'::regprocedure), E'\r\n', E'\n');
  workflow_fn text := replace(pg_get_functiondef('public.execute_equipment_workflow(text,text,jsonb)'::regprocedure), E'\r\n', E'\n');
  lifecycle_fn text := replace(pg_get_functiondef('public.guard_machine_lifecycle()'::regprocedure), E'\r\n', E'\n');
  region_fn text := replace(pg_get_functiondef('public.guard_technician_region_write()'::regprocedure), E'\r\n', E'\n');
  audit_fn text := replace(pg_get_functiondef('public.create_audit_log(jsonb)'::regprocedure), E'\r\n', E'\n');
  field_call constant text := '  checked_result:=public.execute_equipment_workflow';
  field_exception constant text := '(kind = ''WITHDRAW'' AND public.get_my_role() = ''technician'' AND COALESCE(body->>''isDistributorClosure'',''false'') = ''false'')';
  scoped_workflow constant text := '(current_user <> ''authenticated'' AND p_workflow = ''WITHDRAW'' AND NOT v_is_closure AND nasun_internal.has_withdrawal_scope(v_set_code))';
  source_check constant text := '    IF NOT public.technician_can_write_region(v_source_npp.region)';
  ownership_check constant text := $rule$
    IF NOT v_is_closure AND (v_set.ownership = 'CUSTOMER'
       OR (v_set.ownership IS NULL AND p_payload->'confirmedCompanyOwnership' IS DISTINCT FROM 'true'::jsonb)) THEN
      RAISE EXCEPTION 'WITHDRAW_REQUIRES_COMPANY_OWNERSHIP' USING ERRCODE='23514';
    END IF;
    IF v_cross_region AND (v_set.region IS DISTINCT FROM v_source_npp.region
       OR p_payload->>'technicianId' IS DISTINCT FROM auth.uid()::text) THEN
      RAISE EXCEPTION 'FORBIDDEN_WORKFLOW_REGION' USING ERRCODE='42501';
    END IF;
$rule$;
BEGIN
  IF position('nasun_internal.withdrawal_scope' IN field_fn) = 0 THEN
    IF position(field_call IN field_fn) = 0 OR position('IF NOT FOUND OR NOT COALESCE(public.can_access_region(machine.region),false)' IN field_fn) = 0
       OR position('IF NOT COALESCE(public.can_access_region(source_region),false)' IN field_fn) = 0 THEN
      RAISE EXCEPTION 'WITHDRAWAL_FIELD_SCHEMA_MISMATCH';
    END IF;
    field_fn := replace(field_fn, 'IF NOT FOUND OR NOT COALESCE(public.can_access_region(machine.region),false)',
      'IF NOT FOUND OR (NOT ' || field_exception || ' AND NOT COALESCE(public.can_access_region(machine.region),false))');
    field_fn := replace(field_fn,
      E'SELECT region INTO source_region FROM public.distributors WHERE id=machine.npp_id;\n   IF NOT COALESCE(public.can_access_region(source_region),false)',
      E'SELECT region INTO source_region FROM public.distributors WHERE id=machine.npp_id;\n   IF NOT ' || field_exception || ' AND NOT COALESCE(public.can_access_region(source_region),false)');
    IF position('IF NOT ' || field_exception || ' AND NOT COALESCE(public.can_access_region(source_region),false)' IN field_fn) = 0 THEN
      RAISE EXCEPTION 'WITHDRAWAL_SOURCE_REGION_MISMATCH';
    END IF;
    field_fn := replace(field_fn, field_call, '  IF ' || field_exception || $ctx$ THEN
    INSERT INTO nasun_internal.withdrawal_scope VALUES (pg_current_xact_id(), v_actor, entity);
  END IF;
$ctx$ || field_call);
    field_fn := replace(field_fn, E'body-''expectedRevision''-''confirmedOnline''-''operationId'');\n END IF;',
       E'body-''expectedRevision''-''confirmedOnline''-''operationId'');\n  IF ' || field_exception ||
       E' THEN DELETE FROM nasun_internal.withdrawal_scope WHERE transaction_id = pg_current_xact_id(); END IF;\n END IF;');
    IF position('DELETE FROM nasun_internal.withdrawal_scope' IN field_fn) = 0 THEN RAISE EXCEPTION 'WITHDRAWAL_SCOPE_CLEANUP_MISSING'; END IF;
    EXECUTE field_fn;
  END IF;

  IF position('v_cross_region' IN workflow_fn) = 0 THEN
    IF position(source_check IN workflow_fn) = 0
       OR position('v_source_npp_id := v_set.npp_id;' IN workflow_fn) = 0
       OR position('SET npp_id = NULL,' IN workflow_fn) = 0 THEN
      RAISE EXCEPTION 'WITHDRAWAL_WORKFLOW_SCHEMA_MISMATCH';
    END IF;
    workflow_fn := replace(workflow_fn, '  v_source_npp_id TEXT;',
      E'  v_source_npp_id TEXT;\n  v_cross_region boolean := false;');
    workflow_fn := replace(workflow_fn, 'v_source_npp_id := v_set.npp_id;',
      'v_source_npp_id := v_set.npp_id;' || E'\n  IF current_user NOT IN (''authenticated'', ''anon'') THEN v_cross_region := ' || scoped_workflow || '; END IF;');
    workflow_fn := replace(workflow_fn, 'IF NOT public.can_access_region(v_set.region) OR',
      'IF NOT v_cross_region AND (NOT public.can_access_region(v_set.region) OR');
    workflow_fn := replace(workflow_fn, 'NOT public.technician_can_write_region(v_set.region)) THEN',
      'NOT public.technician_can_write_region(v_set.region))) THEN');
    workflow_fn := replace(workflow_fn, source_check, ownership_check ||
      '    IF NOT v_cross_region AND (NOT public.technician_can_write_region(v_source_npp.region)');
    workflow_fn := replace(workflow_fn, 'AND NOT public.technician_can_write_region(s.region))) THEN',
      'AND NOT public.technician_can_write_region(s.region)))) THEN');
    workflow_fn := replace(workflow_fn,
      E'    ELSE\n      UPDATE public.system_sets\n      SET npp_id = NULL,',
      E'    ELSE\n      UPDATE public.system_sets\n      SET ownership = COALESCE(ownership, ''COMPANY''), npp_id = NULL,');
    IF position('SET ownership = COALESCE' IN workflow_fn)=0 THEN RAISE EXCEPTION 'WITHDRAWAL_OWNERSHIP_UPDATE_MISSING'; END IF;
    workflow_fn := replace(workflow_fn, E'''notes'', COALESCE(p_payload->>''notes'', ''''),',
      E'''notes'', concat_ws(E''\\n'', CASE WHEN p_workflow = ''WITHDRAW'' AND v_set.ownership IS NULL AND NOT v_is_closure THEN ''Đã xác nhận bộ máy thuộc công ty khi thu hồi.'' END, NULLIF(p_payload->>''notes'', '''')),');
    EXECUTE workflow_fn;
  END IF;

  IF position('OLD.ownership = ''CUSTOMER'' OR NEW.ownership' IN lifecycle_fn) = 0 THEN
    IF position('OLD.ownership IS DISTINCT FROM ''COMPANY'' OR NEW.ownership IS DISTINCT FROM ''COMPANY''' IN lifecycle_fn) = 0 THEN
      RAISE EXCEPTION 'WITHDRAWAL_LIFECYCLE_SCHEMA_MISMATCH';
    END IF;
    EXECUTE replace(lifecycle_fn, 'OLD.ownership IS DISTINCT FROM ''COMPANY'' OR NEW.ownership IS DISTINCT FROM ''COMPANY''',
      'OLD.ownership = ''CUSTOMER'' OR NEW.ownership IS DISTINCT FROM ''COMPANY''');
  END IF;

  IF position('nasun_internal.has_withdrawal_scope' IN region_fn) = 0 THEN
    IF position('new_region := NEW.region;' IN region_fn) = 0 THEN RAISE EXCEPTION 'WITHDRAWAL_REGION_GUARD_MISMATCH'; END IF;
    EXECUTE replace(region_fn, '    new_region := NEW.region;', $guard$
    IF TG_TABLE_NAME = 'system_sets' AND TG_OP = 'UPDATE' THEN
      IF nasun_internal.has_withdrawal_scope(OLD.set_code)
         AND OLD.npp_id IS NOT NULL AND OLD.status IN ('DA_LAP_DAT','BAO_THUONG_BAO_TRI')
         AND NEW.set_code = OLD.set_code AND NEW.npp_id IS NULL AND NEW.status = 'TRONG_KHO'
         AND NEW.region = OLD.region AND NEW.ownership = 'COMPANY'
      THEN RETURN NEW; END IF;
    END IF;
    new_region := NEW.region;$guard$);
  END IF;

  IF position('nasun_internal.has_withdrawal_scope' IN audit_fn) = 0 THEN
    IF position('IF caller_role IN (''manager'',''technician'') AND NOT EXISTS' IN audit_fn) = 0 THEN
      RAISE EXCEPTION 'WITHDRAWAL_AUDIT_GUARD_MISMATCH';
    END IF;
    EXECUTE replace(audit_fn, 'IF caller_role IN (''manager'',''technician'') AND NOT EXISTS',
      'IF caller_role IN (''manager'',''technician'') AND NOT (audit_type IN (''THU HỒI'', ''VẬN HÀNH BỘ MÁY'') AND nasun_internal.has_withdrawal_scope(p_payload->>''set_code'')) AND NOT EXISTS');
  END IF;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
