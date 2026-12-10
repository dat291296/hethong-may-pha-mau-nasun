BEGIN;

ALTER TABLE public.distributors
  ADD COLUMN point_type text NOT NULL DEFAULT 'NPP',
  ADD COLUMN parent_npp_id text REFERENCES public.distributors(id) ON DELETE RESTRICT,
  ADD CONSTRAINT distributor_point_kind_check CHECK (
    (point_type = 'NPP' AND parent_npp_id IS NULL)
    OR (point_type = 'C2' AND parent_npp_id IS NOT NULL AND parent_npp_id <> id)
  );

CREATE FUNCTION public.guard_installation_point() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.point_type IS DISTINCT FROM OLD.point_type THEN
    RAISE EXCEPTION 'POINT_TYPE_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF NEW.point_type = 'C2' AND NOT EXISTS (
    SELECT 1 FROM public.distributors WHERE id = NEW.parent_npp_id AND point_type = 'NPP'
  ) THEN
    RAISE EXCEPTION 'C2_REQUIRES_PARENT_NPP' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_installation_point() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_installation_point BEFORE INSERT OR UPDATE OF point_type, parent_npp_id
  ON public.distributors FOR EACH ROW EXECUTE FUNCTION public.guard_installation_point();

ALTER TABLE public.system_sets
  ADD COLUMN ownership text CHECK (ownership IN ('COMPANY', 'CUSTOMER')),
  ADD COLUMN operating_state text CHECK (operating_state IN ('RUNNING', 'DEGRADED', 'STOPPED', 'EXTERNAL_REPAIR')),
  ADD COLUMN warehouse_state text CHECK (warehouse_state IN ('WAITING_RECEIPT', 'WAITING_SERVICE', 'SERVICING', 'READY', 'REJECTED')),
  ADD COLUMN withdrawn_point_id text,
  ADD COLUMN withdrawn_at timestamptz,
  ADD COLUMN stopped_at timestamptz,
  ADD COLUMN restored_at timestamptz,
  ADD COLUMN service_appointment_at timestamptz,
  ADD COLUMN service_technician text,
  ADD COLUMN lifecycle_note text;

CREATE FUNCTION public.guard_machine_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  was_installed boolean;
  is_installed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.warehouse_state IS NOT NULL OR NEW.withdrawn_at IS NOT NULL OR NEW.withdrawn_point_id IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_INITIAL_LIFECYCLE' USING ERRCODE = '23514';
    END IF;
    IF NEW.npp_id IS NOT NULL AND NEW.status = 'DA_LAP_DAT' AND NEW.install_date IS NOT NULL THEN
      NEW.operating_state := COALESCE(NEW.operating_state, 'RUNNING');
    END IF;
    IF NEW.status = 'TRONG_KHO' AND NEW.npp_id IS NULL AND NEW.region IN ('Miền Bắc', 'Miền Trung', 'Miền Nam') THEN
      NEW.npp_name := 'Kho miền ' || substr(NEW.region, 6);
    END IF;
    RETURN NEW;
  END IF;

  was_installed := OLD.npp_id IS NOT NULL AND OLD.status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI');
  is_installed := NEW.npp_id IS NOT NULL AND NEW.status IN ('DA_LAP_DAT', 'BAO_THUONG_BAO_TRI');
  IF OLD.ownership IS NOT NULL AND NEW.ownership IS DISTINCT FROM OLD.ownership THEN
    RAISE EXCEPTION 'MACHINE_OWNERSHIP_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF was_installed AND NOT is_installed AND NEW.status NOT IN ('TRONG_KHO', 'DA_THU_HOI') THEN
    RAISE EXCEPTION 'INVALID_INSTALLATION_POINT_REMOVAL' USING ERRCODE = '23514';
  END IF;
  IF was_installed AND NOT is_installed AND NEW.status IN ('TRONG_KHO', 'DA_THU_HOI') THEN
    IF OLD.ownership IS DISTINCT FROM 'COMPANY' OR NEW.ownership IS DISTINCT FROM 'COMPANY' THEN
      RAISE EXCEPTION 'WITHDRAW_REQUIRES_COMPANY_OWNERSHIP' USING ERRCODE = '23514';
    END IF;
    IF OLD.region IS NULL OR OLD.region NOT IN ('Miền Bắc', 'Miền Trung', 'Miền Nam') THEN
      RAISE EXCEPTION 'WITHDRAW_REQUIRES_REGION' USING ERRCODE = '23514';
    END IF;
    IF NEW.region IS NULL OR NEW.region NOT IN ('Miền Bắc', 'Miền Trung', 'Miền Nam') THEN
      RAISE EXCEPTION 'INVALID_WITHDRAWAL_WAREHOUSE' USING ERRCODE = '23514';
    END IF;
    IF NEW.region <> OLD.region AND public.get_my_role() IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'FORBIDDEN_WAREHOUSE_REGION' USING ERRCODE = '42501';
    END IF;
    NEW.npp_id := NULL;
    NEW.npp_name := 'Kho miền ' || substr(NEW.region, 6);
    NEW.status := 'TRONG_KHO';
    NEW.warehouse_state := 'WAITING_RECEIPT';
    NEW.withdrawn_point_id := OLD.npp_id;
    NEW.withdrawn_at := clock_timestamp();
    NEW.operating_state := NULL;
    NEW.stopped_at := NULL;
    NEW.restored_at := NULL;
    NEW.service_appointment_at := NULL;
    NEW.service_technician := NULL;
  ELSE
    NEW.withdrawn_point_id := OLD.withdrawn_point_id;
    NEW.withdrawn_at := OLD.withdrawn_at;
    IF is_installed AND NOT was_installed THEN
      IF OLD.status = 'DA_THU_HOI'
         OR (OLD.warehouse_state IS NOT NULL AND (
           OLD.warehouse_state <> 'READY' OR OLD.ownership IS DISTINCT FROM 'COMPANY'
           OR NEW.dispenser_id IS NULL OR NEW.mixer_id IS NULL OR NEW.computer_id IS NULL OR NEW.printer_id IS NULL
         )) OR (OLD.ownership = 'CUSTOMER' AND OLD.status = 'TRONG_KHO') THEN
        RAISE EXCEPTION 'MACHINE_NOT_READY_FOR_INSTALLATION' USING ERRCODE = '23514';
      END IF;
      IF OLD.withdrawn_at IS NOT NULL THEN
        NEW.last_maintenance_date := OLD.last_maintenance_date;
        NEW.next_maintenance_due := OLD.next_maintenance_due;
      END IF;
      NEW.warehouse_state := NULL;
      NEW.operating_state := 'RUNNING';
    ELSIF NEW.warehouse_state IS DISTINCT FROM OLD.warehouse_state THEN
      IF OLD.status <> 'TRONG_KHO' OR NEW.status <> 'TRONG_KHO' OR NEW.npp_id IS NOT NULL
        OR NOT COALESCE(
          (OLD.warehouse_state = 'WAITING_RECEIPT' AND NEW.warehouse_state = 'WAITING_SERVICE')
          OR (OLD.warehouse_state IN ('WAITING_SERVICE', 'REJECTED') AND NEW.warehouse_state = 'SERVICING')
          OR (OLD.warehouse_state = 'SERVICING' AND NEW.warehouse_state IN ('READY', 'REJECTED')), false)
        OR NULLIF(btrim(NEW.lifecycle_note), '') IS NULL THEN
        RAISE EXCEPTION 'INVALID_WAREHOUSE_TRANSITION' USING ERRCODE = '23514';
      END IF;
      IF NEW.warehouse_state = 'READY' AND (
        NEW.ownership IS DISTINCT FROM 'COMPANY' OR
        NEW.dispenser_id IS NULL OR NEW.mixer_id IS NULL OR NEW.computer_id IS NULL OR NEW.printer_id IS NULL
      ) THEN
        RAISE EXCEPTION 'MACHINE_NOT_READY_FOR_INSTALLATION' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF OLD.warehouse_state IS NOT NULL AND NOT is_installed THEN
      IF NEW.ownership IS DISTINCT FROM 'COMPANY' OR NEW.status <> 'TRONG_KHO' OR NEW.npp_id IS NOT NULL
         OR NEW.region IS DISTINCT FROM OLD.region THEN
        RAISE EXCEPTION 'INVALID_WAREHOUSE_TRANSITION' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF NEW.operating_state = 'EXTERNAL_REPAIR' AND (NOT is_installed OR NEW.ownership IS DISTINCT FROM 'CUSTOMER') THEN
    RAISE EXCEPTION 'EXTERNAL_REPAIR_REQUIRES_CUSTOMER_POINT' USING ERRCODE = '23514';
  END IF;
  IF (NEW.restored_at IS NOT NULL AND (NEW.stopped_at IS NULL OR NEW.restored_at < NEW.stopped_at))
     OR NEW.stopped_at > clock_timestamp() OR NEW.restored_at > clock_timestamp()
     OR (NEW.operating_state IN ('STOPPED', 'EXTERNAL_REPAIR') AND NEW.restored_at IS NOT NULL) THEN
    RAISE EXCEPTION 'INVALID_MACHINE_DOWNTIME' USING ERRCODE = '23514';
  END IF;
  IF NEW.service_appointment_at IS DISTINCT FROM OLD.service_appointment_at
     AND is_installed AND NULLIF(btrim(NEW.lifecycle_note), '') IS NULL THEN
    RAISE EXCEPTION 'SERVICE_APPOINTMENT_NOTE_REQUIRED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_machine_lifecycle() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_machine_lifecycle BEFORE INSERT OR UPDATE ON public.system_sets
  FOR EACH ROW EXECUTE FUNCTION public.guard_machine_lifecycle();

-- The lifecycle guard runs first. Managed withdrawals retain the assembled set.
DROP TRIGGER release_withdrawn_set_devices ON public.system_sets;
CREATE TRIGGER release_withdrawn_set_devices BEFORE UPDATE ON public.system_sets FOR EACH ROW
  WHEN (NEW.warehouse_state IS NULL) EXECUTE FUNCTION public.release_withdrawn_set_devices();

CREATE FUNCTION public.audit_machine_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    PERFORM public.create_audit_log(jsonb_build_object(
      'type', 'VẬN HÀNH BỘ MÁY',
      'set_code', NEW.set_code,
      'npp_id', COALESCE(NEW.npp_id, NEW.withdrawn_point_id),
      'npp_name', NEW.npp_name,
      'technician', COALESCE(NEW.service_technician, NEW.technician),
      'reason', NEW.lifecycle_note,
      'notes', jsonb_build_object(
        'operating_state', NEW.operating_state, 'previous_operating_state', OLD.operating_state,
        'started', NEW.stopped_at, 'restored', NEW.restored_at,
        'previous_started', OLD.stopped_at, 'previous_restored', OLD.restored_at,
        'previous_appointment', OLD.service_appointment_at, 'appointment', NEW.service_appointment_at,
        'warehouse_state', NEW.warehouse_state, 'region', NEW.region, 'ownership', NEW.ownership
      )::text
    ));
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_machine_lifecycle() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER audit_machine_lifecycle AFTER UPDATE ON public.system_sets
FOR EACH ROW WHEN (
  (OLD.ownership, OLD.operating_state, OLD.warehouse_state, OLD.stopped_at, OLD.restored_at, OLD.service_appointment_at, OLD.service_technician)
  IS DISTINCT FROM
  (NEW.ownership, NEW.operating_state, NEW.warehouse_state, NEW.stopped_at, NEW.restored_at, NEW.service_appointment_at, NEW.service_technician)
) EXECUTE FUNCTION public.audit_machine_lifecycle();

NOTIFY pgrst, 'reload schema';
COMMIT;
