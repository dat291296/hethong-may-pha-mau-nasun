BEGIN;

ALTER TABLE public.distributors
  DROP CONSTRAINT distributor_point_kind_check,
  ADD CONSTRAINT distributor_point_kind_check CHECK (
    (point_type IN ('NPP', 'DEALER') AND parent_npp_id IS NULL)
    OR (point_type = 'C2' AND parent_npp_id IS NOT NULL AND parent_npp_id <> id)
  );

-- Check references across regions even when the writer can only modify one region.
CREATE OR REPLACE FUNCTION public.guard_installation_point() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.point_type IS DISTINCT FROM OLD.point_type THEN
    IF OLD.point_type = 'NPP' AND EXISTS (
      SELECT 1 FROM public.distributors WHERE parent_npp_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'POINT_HAS_CHILD_C2' USING ERRCODE = '23514';
    END IF;
    IF NEW.point_type = 'DEALER' AND EXISTS (
      SELECT 1 FROM public.system_sets WHERE npp_id = OLD.id
        AND status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI')
    ) THEN
      RAISE EXCEPTION 'DEALER_HAS_CURRENT_MACHINE' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.point_type = 'C2' THEN
    PERFORM 1 FROM public.distributors WHERE id = NEW.parent_npp_id AND point_type = 'NPP' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'C2_REQUIRES_PARENT_NPP' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.guard_dealer_machine_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE target_type text;
BEGIN
  IF NEW.npp_id IS NOT NULL AND NEW.status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI') THEN
    SELECT point_type INTO target_type FROM public.distributors WHERE id = NEW.npp_id FOR SHARE;
    IF target_type = 'DEALER' THEN
      RAISE EXCEPTION 'DEALER_HAS_CURRENT_MACHINE' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_dealer_machine_assignment() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_dealer_machine_assignment
  BEFORE INSERT OR UPDATE OF npp_id, status ON public.system_sets
  FOR EACH ROW EXECUTE FUNCTION public.guard_dealer_machine_assignment();

NOTIFY pgrst, 'reload schema';
COMMIT;
