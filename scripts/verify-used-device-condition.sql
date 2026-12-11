DO $verify$
DECLARE
  device_table text;
  condition_check text;
BEGIN
  FOREACH device_table IN ARRAY ARRAY['dispensers','mixers','printers'] LOOP
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT condition_check
    FROM pg_constraint
    WHERE conrelid = format('public.%I',device_table)::regclass
      AND conname = device_table || '_status_check' AND contype = 'c';
    EXECUTE format('CREATE TEMP TABLE condition_probe (status text NOT NULL CHECK (%s)) ON COMMIT DROP',condition_check);
    INSERT INTO condition_probe(status) VALUES ('Mới 100%'), ('Đã qua sử dụng');
    BEGIN
      INSERT INTO condition_probe(status) VALUES ('INVALID_STATUS');
      RAISE EXCEPTION 'DEVICE_STATUS_CHECK_MISSING';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    DROP TABLE condition_probe;
  END LOOP;
END;
$verify$;
