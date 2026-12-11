BEGIN;
-- Extend the existing condition checks while retaining every previously allowed status.
DO $migration$
DECLARE
  device_table text;
  constraint_name text;
  expression text;
BEGIN
  FOREACH device_table IN ARRAY ARRAY['dispensers','mixers','printers'] LOOP
    constraint_name := device_table || '_status_check';
    SELECT pg_get_expr(conbin, conrelid) INTO expression
    FROM pg_constraint
    WHERE conrelid = format('public.%I',device_table)::regclass
      AND conname = constraint_name AND contype = 'c';
    IF expression IS NULL THEN
      RAISE EXCEPTION 'DEVICE_STATUS_SCHEMA_MISMATCH';
    END IF;
    IF position('Đã qua sử dụng' IN expression) = 0 THEN
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',device_table,constraint_name);
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK ((%s) OR status = %L)',
        device_table,constraint_name,expression,'Đã qua sử dụng');
    END IF;
  END LOOP;
END;
$migration$;
NOTIFY pgrst, 'reload schema';
COMMIT;
