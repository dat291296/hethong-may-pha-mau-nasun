BEGIN;

SET LOCAL lock_timeout = '10s';
DROP INDEX IF EXISTS public.system_sets_one_current_per_point_uidx;
-- idx_sets_npp_id remains available for point lookups.
ALTER TABLE public.system_sets DROP CONSTRAINT IF EXISTS system_sets_status_check;
ALTER TABLE public.system_sets ADD CONSTRAINT system_sets_status_check CHECK (
  status IN ('DA_LAP_DAT', 'TRONG_KHO', 'DA_THU_HOI', 'BAO_THUONG_BAO_TRI', 'DA_BAN')
);

CREATE OR REPLACE FUNCTION public.prepare_machine_sale(
  p_old public.system_sets, p_new public.system_sets
) RETURNS public.system_sets
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  buyer public.distributors%ROWTYPE;
  actor_role text := public.get_my_role();
BEGIN
  IF auth.uid() IS NULL OR COALESCE(actor_role, '') NOT IN ('admin', 'manager', 'technician', 'qc') THEN
    RAISE EXCEPTION 'FORBIDDEN_MACHINE_SALE' USING ERRCODE = '42501';
  END IF;
  IF p_old.ownership = 'CUSTOMER' OR p_new.ownership IS DISTINCT FROM 'CUSTOMER'
     OR p_old.status NOT IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI', 'TRONG_KHO')
     OR (p_old.status = 'TRONG_KHO' AND p_old.warehouse_state IS NOT NULL AND p_old.warehouse_state <> 'READY')
     OR (p_old.npp_id IS NOT NULL AND p_new.npp_id IS DISTINCT FROM p_old.npp_id)
     OR (p_old.status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI') AND p_old.npp_id IS NULL) THEN
    RAISE EXCEPTION 'INVALID_MACHINE_SALE' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO buyer FROM public.distributors WHERE id = p_new.npp_id FOR SHARE;
  IF NOT FOUND OR buyer.point_type NOT IN ('NPP', 'C2') OR buyer.status <> 'Đang hợp tác' THEN
    RAISE EXCEPTION 'INVALID_MACHINE_BUYER' USING ERRCODE = '23514';
  END IF;
  IF NOT COALESCE(public.can_access_region(p_old.region), false)
     OR NOT COALESCE(public.can_access_region(buyer.region), false)
     OR (actor_role = 'technician' AND (
       NOT COALESCE(public.technician_can_write_region(p_old.region), false)
       OR NOT COALESCE(public.technician_can_write_region(buyer.region), false)
     )) THEN
    RAISE EXCEPTION 'FORBIDDEN_MACHINE_SALE' USING ERRCODE = '42501';
  END IF;
  -- Only the sale changes here. Keep equipment, dates, external IDs and source history.
  p_old.ownership := 'CUSTOMER';
  p_old.status := 'DA_BAN';
  p_old.npp_id := buyer.id;
  p_old.npp_name := buyer.name;
  p_old.region := buyer.region;
  p_old.province := buyer.province;
  p_old.warehouse_state := NULL;
  p_old.lifecycle_note := 'Ghi nhận đã bán bộ máy';
  RETURN p_old;
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_machine_sale(public.system_sets, public.system_sets) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prepare_machine_sale(public.system_sets, public.system_sets) TO authenticated;

DO $migration$
DECLARE
  lifecycle text := pg_get_functiondef('public.guard_machine_lifecycle()'::regprocedure);
  audit_def text := pg_get_functiondef('public.audit_machine_lifecycle()'::regprocedure);
  maintenance text := pg_get_functiondef('public.complete_machine_maintenance(uuid,text,date,date,text,jsonb,boolean)'::regprocedure);
  workflow_def text := pg_get_functiondef('public.execute_equipment_workflow(text,text,jsonb)'::regprocedure);
  closure_update constant text := 'WHERE npp_id = v_source_npp_id;';
  closure_scope constant text := 'WHERE s.npp_id = v_source_npp_id';
  closure_filter constant text := ' AND status IS DISTINCT FROM ''DA_BAN'';';
  insert_anchor constant text := '  IF TG_OP = ''INSERT'' THEN';
  update_anchor constant text := '  was_installed := OLD.npp_id IS NOT NULL';
  sale_rules constant text := $sale$
  IF OLD.status = 'DA_BAN' THEN
    IF (to_jsonb(NEW) - ARRAY['last_maintenance_date','next_maintenance_due','installation_photos','updated_at','record_version','region','province'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['last_maintenance_date','next_maintenance_due','installation_photos','updated_at','record_version','region','province']) THEN
      RAISE EXCEPTION 'SOLD_MACHINE_MAINTENANCE_ONLY' USING ERRCODE = '23514';
    END IF;
    IF (NEW.region, NEW.province) IS DISTINCT FROM (OLD.region, OLD.province)
       AND NOT EXISTS (SELECT 1 FROM public.distributors buyer WHERE buyer.id = OLD.npp_id
         AND (buyer.region, buyer.province) IS NOT DISTINCT FROM (NEW.region, NEW.province)) THEN
      RAISE EXCEPTION 'SOLD_MACHINE_MAINTENANCE_ONLY' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'DA_BAN' THEN
    NEW := public.prepare_machine_sale(OLD, NEW);
    RETURN NEW;
  END IF;
$sale$;
  maintenance_anchor constant text := 'status = CASE WHEN p_has_issues THEN';
BEGIN
  IF position('public.prepare_machine_sale(OLD, NEW)' IN lifecycle) = 0 THEN
    IF position(insert_anchor IN lifecycle) = 0 OR position(update_anchor IN lifecycle) = 0 THEN
      RAISE EXCEPTION 'MACHINE_LIFECYCLE_SCHEMA_MISMATCH';
    END IF;
    lifecycle := replace(lifecycle, insert_anchor, insert_anchor ||
      E'\n    IF NEW.status = ''DA_BAN'' THEN RAISE EXCEPTION ''INVALID_MACHINE_SALE'' USING ERRCODE = ''23514''; END IF;');
    EXECUTE replace(lifecycle, update_anchor, sale_rules || update_anchor);
  END IF;
  IF position('BÁN BỘ MÁY' IN audit_def) = 0 THEN
    IF position('''type'', ''VẬN HÀNH BỘ MÁY''' IN audit_def) = 0 THEN RAISE EXCEPTION 'MACHINE_AUDIT_SCHEMA_MISMATCH'; END IF;
    EXECUTE replace(audit_def, '''type'', ''VẬN HÀNH BỘ MÁY''',
      '''type'', CASE WHEN NEW.status = ''DA_BAN'' AND OLD.status <> ''DA_BAN'' THEN ''BÁN BỘ MÁY'' ELSE ''VẬN HÀNH BỘ MÁY'' END');
  END IF;
  -- Closure can involve several company-owned sets at the same point. Sold machines remain linked for maintenance.
  IF position(closure_filter IN workflow_def) = 0 THEN
    IF position(closure_update IN workflow_def) = 0 OR position(closure_scope IN workflow_def) = 0 THEN
      RAISE EXCEPTION 'MACHINE_WITHDRAWAL_SCHEMA_MISMATCH';
    END IF;
    EXECUTE replace(
      replace(workflow_def, closure_update, 'WHERE npp_id = v_source_npp_id' || closure_filter),
      closure_scope, closure_scope || ' AND s.status IS DISTINCT FROM ''DA_BAN''');
  END IF;
  IF position('status = CASE WHEN status = ''DA_BAN'' THEN status' IN maintenance) = 0 THEN
    IF position(maintenance_anchor IN maintenance) = 0 THEN RAISE EXCEPTION 'MACHINE_MAINTENANCE_SCHEMA_MISMATCH'; END IF;
    EXECUTE replace(maintenance, maintenance_anchor, 'status = CASE WHEN status = ''DA_BAN'' THEN status WHEN p_has_issues THEN');
  END IF;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
