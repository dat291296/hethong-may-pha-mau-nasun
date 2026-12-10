-- Store only recorded locations for loose inventory. Existing equipment stays unclassified.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_loose_device_warehouse()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF COALESCE(NEW.is_assigned, false) OR NEW.set_code IS NOT NULL THEN
    NEW.warehouse_region := NULL;
  ELSIF ((TG_OP = 'INSERT' AND NEW.warehouse_region IS NOT NULL)
       OR (TG_OP = 'UPDATE' AND NEW.warehouse_region IS DISTINCT FROM OLD.warehouse_region))
     AND public.get_my_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'DEVICE_WAREHOUSE_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.warehouse_region IS DISTINCT FROM OLD.warehouse_region THEN
    -- This trigger runs after trg_updated_*, which otherwise reuses the transaction timestamp.
    NEW.updated_at := greatest(clock_timestamp(), OLD.updated_at + interval '1 millisecond');
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_loose_device_warehouse() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE target_table text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['dispensers','mixers','computers','printers'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS warehouse_region text
      CHECK (warehouse_region IN (''Miền Bắc'', ''Miền Trung'', ''Miền Nam''))', target_table);
    EXECUTE format('DROP TRIGGER IF EXISTS guard_loose_device_warehouse ON public.%I', target_table);
    EXECUTE format('DROP TRIGGER IF EXISTS zz_guard_loose_device_warehouse ON public.%I', target_table);
    EXECUTE format('CREATE TRIGGER zz_guard_loose_device_warehouse BEFORE INSERT OR UPDATE OF warehouse_region, is_assigned, set_code
      ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_loose_device_warehouse()', target_table);
    EXECUTE format('DROP POLICY IF EXISTS canonical_region_read ON public.%I', target_table);
    EXECUTE format('CREATE POLICY canonical_region_read ON public.%1$I AS RESTRICTIVE FOR SELECT TO authenticated USING (
      public.get_my_role() IN (''admin'',''viewer'')
      OR EXISTS (SELECT 1 FROM public.system_sets s WHERE s.set_code=%1$I.set_code AND public.can_view_region(s.region))
      OR (NOT COALESCE(is_assigned,false) AND set_code IS NULL
          AND warehouse_region IS NOT NULL AND public.can_view_region(warehouse_region)))', target_table);
    EXECUTE format('DROP POLICY IF EXISTS regional_loose_inventory_read ON public.%I', target_table);
    EXECUTE format('CREATE POLICY regional_loose_inventory_read ON public.%I FOR SELECT TO authenticated USING (
      NOT COALESCE(is_assigned,false) AND set_code IS NULL AND warehouse_region IS NOT NULL
      AND public.can_view_region(warehouse_region))', target_table);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.edit_loose_device_warehouse(
  p_table text, p_id text, p_updates jsonb, p_expected_updated_at timestamptz,
  p_warehouse_region text, p_management_code text DEFAULT NULL
) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE current_device record; linked boolean; slot_column text; saved jsonb;
BEGIN
  IF public.get_my_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'DEVICE_WAREHOUSE_ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  slot_column := CASE p_table WHEN 'dispensers' THEN 'dispenser_id' WHEN 'mixers' THEN 'mixer_id'
    WHEN 'computers' THEN 'computer_id' WHEN 'printers' THEN 'printer_id' END;
  IF slot_column IS NULL OR p_warehouse_region IS NULL OR p_warehouse_region NOT IN ('Miền Bắc', 'Miền Trung', 'Miền Nam')
    OR p_expected_updated_at IS NULL OR jsonb_typeof(p_updates) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'INVALID_DEVICE_WAREHOUSE' USING ERRCODE = '22023';
  END IF;
  EXECUTE format('SELECT id, set_code, is_assigned, updated_at FROM public.%I WHERE id=$1 FOR UPDATE', p_table)
    INTO current_device USING p_id;
  IF current_device.id IS NULL OR current_device.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'WRITE_CONFLICT' USING ERRCODE = 'PT409';
  END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.system_sets WHERE %I=$1)', slot_column)
    INTO linked USING p_id;
  IF linked OR current_device.set_code IS NOT NULL OR COALESCE(current_device.is_assigned, false)
    OR p_updates->>'set_code' IS NOT NULL OR COALESCE((p_updates->>'is_assigned')::boolean, false) THEN
    RAISE EXCEPTION 'DEVICE_WAREHOUSE_REQUIRES_LOOSE_STOCK' USING ERRCODE = '23514';
  END IF;
  IF p_management_code IS NOT NULL THEN
    PERFORM public.edit_device_management_code(p_table,p_id,p_updates,p_expected_updated_at,p_management_code);
  ELSIF p_updates <> '{}'::jsonb THEN
    PERFORM public.edit_device_atomic(p_table,p_id,p_updates,p_expected_updated_at);
  END IF;
  EXECUTE format('UPDATE public.%I SET warehouse_region=$1, updated_at=clock_timestamp()
    WHERE id=$2 RETURNING jsonb_build_object(''id'',id,''updated_at'',updated_at,''warehouse_region'',warehouse_region)', p_table)
    INTO saved USING p_warehouse_region,p_id;
  IF saved IS NULL THEN RAISE EXCEPTION 'DEVICE_WRITE_DENIED' USING ERRCODE = '42501'; END IF;
  RETURN NEXT saved;
END;
$$;
REVOKE ALL ON FUNCTION public.edit_loose_device_warehouse(text,text,jsonb,timestamptz,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.edit_loose_device_warehouse(text,text,jsonb,timestamptz,text,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
