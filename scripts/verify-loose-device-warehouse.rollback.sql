-- Run inside the schema verification savepoint on isolated staging only.
DO $$
DECLARE
  prefix text := 'SYN-WH-' || gen_random_uuid();
  owner_id uuid;
  session_id uuid;
  actor_group record;
  actors jsonb := '{}';
  device_table text;
  revision timestamptz;
  result jsonb;
  found integer;
  region text;
  expected integer;
  policies text;
BEGIN
  IF to_regprocedure('public.initialize_staging_test_profile()') IS NULL THEN
    RAISE EXCEPTION 'APPROVED_STAGING_FIXTURES_REQUIRED';
  END IF;
  FOR actor_group IN SELECT * FROM (VALUES ('admin','Toàn Quốc'),
    ('technician','Miền Bắc'), ('technician','Miền Trung'), ('technician','Miền Nam')) AS fixture(role, region)
  LOOP
    owner_id := gen_random_uuid();
    session_id := gen_random_uuid();
    INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
    VALUES(owner_id,'nasun-rls-warehouse-'||owner_id||'@example.invalid',
      jsonb_build_object('nasun_rls_fixture',true,'fixture_role',actor_group.role,'fixture_region',actor_group.region),'{}');
    INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after)
    VALUES(session_id,owner_id,now(),now(),now()+interval '1 hour');
    actors := actors || jsonb_build_object(actor_group.region, jsonb_build_object(
      'sub',owner_id,'role','authenticated','session_id',session_id,'aal','aal1','exp',extract(epoch FROM now()+interval '1 hour')::bigint));
    PERFORM set_config('request.jwt.claims',(actors->actor_group.region)::text,true);
    SET LOCAL ROLE authenticated;
    PERFORM public.register_trusted_device_session(prefix || owner_id,'Synthetic warehouse test','UTC');
    IF public.get_my_role() IS DISTINCT FROM actor_group.role THEN RAISE EXCEPTION 'FIXTURE_ROLE_MISMATCH'; END IF;
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims',(actors->'Toàn Quốc')::text,true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.dispensers(id, model) VALUES(prefix,'Satint');
  INSERT INTO public.mixers(id, model) VALUES(prefix,'KMC');
  INSERT INTO public.computers(id, type) VALUES(prefix,'Case');
  INSERT INTO public.printers(id, model) VALUES(prefix,'QL700');
  FOREACH device_table IN ARRAY ARRAY['dispensers','mixers','computers','printers'] LOOP
    EXECUTE format('SELECT updated_at FROM public.%I WHERE id=$1 AND warehouse_region IS NULL', device_table)
      INTO revision USING prefix;
    IF revision IS NULL THEN RAISE EXCEPTION 'WAREHOUSE_DEFAULT_NOT_NULL:%', device_table; END IF;
    SELECT value INTO result FROM public.edit_loose_device_warehouse(device_table,prefix,'{"is_assigned":false,"set_code":null}',revision,'Miền Bắc') value;
    IF result->>'warehouse_region' IS DISTINCT FROM 'Miền Bắc' THEN RAISE EXCEPTION 'WAREHOUSE_INITIAL_WRITE_FAILED:%', device_table; END IF;
    BEGIN
      PERFORM public.edit_loose_device_warehouse(device_table,prefix,'{}',revision,'Miền Trung');
      RAISE EXCEPTION 'WAREHOUSE_STALE_WRITE_ALLOWED';
    EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    SELECT value INTO result FROM public.edit_loose_device_warehouse(device_table,prefix,'{}',
      (result->>'updated_at')::timestamptz,'Miền Trung') value;
    SELECT value INTO result FROM public.edit_loose_device_warehouse(device_table,prefix,'{}',
      (result->>'updated_at')::timestamptz,'Miền Nam') value;
    IF result->>'warehouse_region' IS DISTINCT FROM 'Miền Nam' THEN RAISE EXCEPTION 'WAREHOUSE_TRANSFER_FAILED:%', device_table; END IF;
    BEGIN
      PERFORM public.edit_loose_device_warehouse(device_table,prefix,'{}',(result->>'updated_at')::timestamptz,'Toàn Quốc');
      RAISE EXCEPTION 'UNSUPPORTED_WAREHOUSE_ALLOWED';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  END LOOP;
  RESET ROLE;

  FOREACH region IN ARRAY ARRAY['Miền Bắc','Miền Trung','Miền Nam'] LOOP
    expected := CASE WHEN region='Miền Nam' THEN 1 ELSE 0 END;
    PERFORM set_config('request.jwt.claims',(actors->region)::text,true);
    SET LOCAL ROLE authenticated;
    FOREACH device_table IN ARRAY ARRAY['dispensers','mixers','computers','printers'] LOOP
      EXECUTE format('SELECT count(*) FROM public.%I WHERE id=$1 AND warehouse_region=''Miền Nam''', device_table)
        INTO found USING prefix;
      IF found <> expected THEN
        SELECT string_agg(policyname || '=' || permissive || '/' || cmd, ',' ORDER BY policyname) INTO policies
        FROM pg_policies WHERE schemaname='public' AND tablename=device_table;
        RAISE EXCEPTION 'WAREHOUSE_READ_MISMATCH:% region=% found=% own=% role=% scope=% session=% allowed=% policies=%',
          device_table,region,found,expected,public.get_my_role(),public.get_my_region(),public.has_active_app_session(),public.can_view_region('Miền Nam'),policies;
      END IF;
      BEGIN
        PERFORM public.edit_loose_device_warehouse(device_table,prefix,'{}',now(),'Miền Bắc');
        RAISE EXCEPTION 'TECHNICIAN_CAN_TRANSFER_WAREHOUSE';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims',(actors->'Toàn Quốc')::text,true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.system_sets(set_code,npp_name,region,status,ownership)
    VALUES(prefix,'Synthetic warehouse set','Miền Bắc','TRONG_KHO','COMPANY');
  UPDATE public.mixers SET is_assigned=true,set_code=prefix WHERE id=prefix RETURNING updated_at INTO revision;
  IF NOT EXISTS (SELECT FROM public.mixers WHERE id=prefix AND warehouse_region IS NULL) THEN
    RAISE EXCEPTION 'WAREHOUSE_NOT_CLEARED_ON_ASSIGNMENT';
  END IF;
  BEGIN
    PERFORM public.edit_loose_device_warehouse('mixers',prefix,'{}',revision,'Miền Trung');
    RAISE EXCEPTION 'ASSIGNED_DEVICE_WAREHOUSE_WRITE_ALLOWED';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RESET ROLE;
END;
$$;
