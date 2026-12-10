-- Run within the staging-only transaction before ROLLBACK.
CREATE TEMP TABLE lifecycle_test_results (
  check_name text NOT NULL,
  observed text NOT NULL
) ON COMMIT DROP;
GRANT INSERT ON lifecycle_test_results TO authenticated;

CREATE FUNCTION pg_temp.lifecycle_command(kind text, code text, payload jsonb)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('version', 1, 'kind', kind, 'entityId', code,
    'expected', (SELECT updated_at FROM public.system_sets WHERE set_code = code),
    'payload', payload || jsonb_build_object('setCode', code),
    'operationId', gen_random_uuid(), 'owner', auth.uid(), 'checksum', repeat('0', 64))
$$;

DO $$
DECLARE
  prefix text := 'SYN-LIFE-' || gen_random_uuid();
  session_id uuid;
  actor uuid;
  test_role record;
  actors jsonb := '{}';
  machine text := prefix || '-M';
  source text := prefix || '-C2';
  destination text := prefix || '-TARGET';
  customer text := prefix || '-CUSTOMER';
  stage text;
  test_region text;
  cmd jsonb;
  response jsonb;
  day date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  matched integer;
BEGIN
  IF to_regprocedure('public.initialize_staging_test_profile()') IS NULL THEN
    RAISE EXCEPTION 'STAGING_REQUIRED';
  END IF;

  FOR test_role IN SELECT * FROM (VALUES
    ('admin','Toàn Quốc'), ('viewer','Toàn Quốc'),
    ('technician','Miền Bắc'), ('technician','Miền Trung'), ('technician','Miền Nam')
  ) AS actors_to_create(role, region) LOOP
    actor := gen_random_uuid();
    session_id := gen_random_uuid();
    INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
    VALUES(actor,'nasun-rls-lifecycle-'||actor||'@example.invalid',
      jsonb_build_object('nasun_rls_fixture',true,'fixture_role',test_role.role,'fixture_region',test_role.region),'{}');
    INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after)
    VALUES(session_id,actor,now(),now(),now()+interval '1 hour');
    actors := actors || jsonb_build_object(test_role.role || test_role.region,
      jsonb_build_object('sub',actor,'role','authenticated','session_id',session_id,'aal','aal1',
        'exp',extract(epoch FROM now()+interval '1 hour')::bigint));
    PERFORM set_config('request.jwt.claims',(actors->(test_role.role || test_role.region))::text,true);
    SET LOCAL ROLE authenticated;
    PERFORM public.register_trusted_device_session(prefix || actor, 'Synthetic lifecycle test', 'UTC');
    IF public.get_my_role() IS DISTINCT FROM test_role.role THEN RAISE EXCEPTION 'FIXTURE_ROLE_MISMATCH'; END IF;
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims',(actors->'adminToàn Quốc')::text,true);
  SET LOCAL ROLE authenticated;
  IF public.is_month_locked(day) THEN RAISE EXCEPTION 'STAGING_MONTH_LOCKED'; END IF;
  INSERT INTO public.distributors(id,name,region,point_type,parent_npp_id) VALUES
    (prefix,'Synthetic parent','Miền Trung','NPP',NULL);
  INSERT INTO public.distributors(id,name,region,point_type,parent_npp_id) VALUES
    (source,'Synthetic source C2','Miền Trung','C2',prefix),
    (destination,'Synthetic destination C2','Miền Nam','C2',prefix),
    (prefix||'-RETAIL','Synthetic retail','Miền Nam','DEALER',NULL);
  BEGIN
    INSERT INTO public.distributors(id,name,region,point_type,parent_npp_id)
    VALUES(prefix||'-BAD','Synthetic invalid parent','Miền Trung','C2',source);
    RAISE EXCEPTION 'NESTED_C2_ACCEPTED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'C2_REQUIRES_PARENT_NPP' THEN RAISE; END IF;
  END;
  INSERT INTO public.system_sets(set_code,npp_name,region,status,ownership)
  VALUES(machine,'Synthetic set','Miền Trung','TRONG_KHO','COMPANY');
  INSERT INTO public.dispensers(id,model,set_code,is_assigned) VALUES(machine,'Synthetic',machine,true);
  INSERT INTO public.mixers(id,model,set_code,is_assigned) VALUES(machine,'Synthetic',machine,true);
  INSERT INTO public.computers(id,set_code,is_assigned) VALUES(machine,machine,true);
  INSERT INTO public.printers(id,set_code,is_assigned) VALUES(machine,machine,true);
  UPDATE public.system_sets SET dispenser_id=machine,mixer_id=machine,computer_id=machine,printer_id=machine WHERE set_code=machine;
  cmd := pg_temp.lifecycle_command('INSTALL',machine,jsonb_build_object('nppId',source,
    'installedDate',day,'nextMaintenanceDue',day+365));
  response := public.execute_field_command(cmd);
  IF response->>'ok' <> 'true' OR public.execute_field_command(cmd) IS DISTINCT FROM response THEN
    RAISE EXCEPTION 'INSTALL_RECEIPT_MISMATCH';
  END IF;
  BEGIN
    INSERT INTO public.system_sets(set_code,npp_id,npp_name,region,status)
    VALUES(prefix||'-DUP',source,'Synthetic duplicate','Miền Trung','DA_LAP_DAT');
    RAISE EXCEPTION 'DUPLICATE_POINT_ACCEPTED';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS stage = CONSTRAINT_NAME;
    IF stage <> 'system_sets_one_current_per_point_uidx' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.execute_field_command(pg_temp.lifecycle_command('WITHDRAW',machine,
      jsonb_build_object('warehouseRegion','Miền Trung','withdrawDate',day,'reason','Synthetic wrong technician',
        'technicianId',actors->'technicianMiền Bắc'->>'sub')));
    RAISE EXCEPTION 'WRONG_REGION_TECHNICIAN_ACCEPTED';
  EXCEPTION WHEN SQLSTATE 'NWT02' THEN
    INSERT INTO lifecycle_test_results VALUES ('assigned technician outside source region','NWT02');
  END;
  BEGIN
    PERFORM public.execute_field_command(pg_temp.lifecycle_command('WITHDRAW',machine,
      jsonb_build_object('warehouseRegion','Kho tổng','withdrawDate',day,'reason','Synthetic invalid destination',
        'technicianId',actors->'technicianMiền Trung'->>'sub')));
    RAISE EXCEPTION 'INVALID_WAREHOUSE_ACCEPTED';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'INVALID_WITHDRAWAL_WAREHOUSE' THEN RAISE; END IF;
    INSERT INTO lifecycle_test_results VALUES ('invalid warehouse selection','23514');
  END;

  -- Verify that the actual RPC rejects the name-only request sent by the local form.
  BEGIN
    PERFORM public.execute_field_command(pg_temp.lifecycle_command('WITHDRAW',machine,
      jsonb_build_object('warehouseRegion','Miền Trung','withdrawDate',day,'reason','Synthetic missing identity','technician','Name only')));
    RAISE EXCEPTION 'ROLLBACK_NAME_ONLY_PROBE' USING ERRCODE='P0002';
  EXCEPTION
    WHEN SQLSTATE 'NWT01' THEN INSERT INTO lifecycle_test_results VALUES ('withdrawal_without_technician_id','NWT01');
    WHEN SQLSTATE 'P0002' THEN
      IF SQLERRM <> 'ROLLBACK_NAME_ONLY_PROBE' THEN RAISE; END IF;
      INSERT INTO lifecycle_test_results VALUES ('withdrawal_without_technician_id','accepted');
  END;

  FOR test_role IN SELECT * FROM (VALUES
    ('viewer','Toàn Quốc'),('technician','Miền Bắc'),('technician','Miền Nam'),('technician','Miền Trung')
  ) AS access_checks(role, region) LOOP
    PERFORM set_config('request.jwt.claims',(actors->(test_role.role || test_role.region))::text,true);
    BEGIN
      PERFORM public.execute_field_command(pg_temp.lifecycle_command('WITHDRAW',machine,
        jsonb_build_object('warehouseRegion','Miền Nam','withdrawDate',day,'reason','Synthetic cross-region trial',
          'technicianId',actors->'technicianMiền Trung'->>'sub')));
      RAISE EXCEPTION 'UNAUTHORIZED_WITHDRAWAL_ACCEPTED: % %',test_role.role,test_role.region;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF test_role.role='technician' AND test_role.region='Miền Trung' AND SQLERRM <> 'FORBIDDEN_WAREHOUSE_REGION' THEN RAISE; END IF;
        INSERT INTO lifecycle_test_results VALUES (test_role.role || ' ' || test_role.region || ' cross withdrawal','42501');
    END;
    BEGIN
      UPDATE public.system_sets SET lifecycle_note='Synthetic regional write' WHERE set_code=machine;
      GET DIAGNOSTICS matched = ROW_COUNT;
    EXCEPTION WHEN insufficient_privilege THEN matched := 0;
    END;
    IF (matched=1) IS DISTINCT FROM (test_role.role='technician' AND test_role.region='Miền Trung') THEN
      RAISE EXCEPTION 'REGIONAL_WRITE_POLICY_MISMATCH: % %',test_role.role,test_role.region;
    END IF;
  END LOOP;

  cmd := pg_temp.lifecycle_command('MAINTENANCE',machine,jsonb_build_object(
    'lastMaintenanceDate',day,'nextMaintenanceDue',day+365,'notes','Synthetic periodic service','photos','[]'::jsonb,
    'checklist',jsonb_build_object('version',1,'model','','serial','',
      'steps',jsonb_build_array(jsonb_build_object('id',1,'label','Synthetic inspection','result','PASS')))));
  PERFORM public.execute_field_command(cmd);
  IF NOT EXISTS(SELECT 1 FROM public.system_sets WHERE set_code=machine AND last_maintenance_date=day) THEN
    RAISE EXCEPTION 'IN_REGION_MAINTENANCE_FAILED';
  END IF;
  PERFORM public.execute_field_command(pg_temp.lifecycle_command('WITHDRAW',machine,
    jsonb_build_object('warehouseRegion','Miền Trung','withdrawDate',day,'reason','Synthetic in-region trial',
      'technicianId',actors->'technicianMiền Trung'->>'sub')));
  IF NOT EXISTS(SELECT 1 FROM public.system_sets WHERE set_code=machine AND npp_id IS NULL AND region='Miền Trung'
    AND warehouse_state='WAITING_RECEIPT' AND withdrawn_point_id=source AND dispenser_id=machine
    AND mixer_id=machine AND computer_id=machine AND printer_id=machine) THEN RAISE EXCEPTION 'WITHDRAWAL_STATE_MISMATCH'; END IF;

  PERFORM set_config('request.jwt.claims',(actors->'adminToàn Quốc')::text,true);
  BEGIN
    PERFORM public.execute_field_command(pg_temp.lifecycle_command('INSTALL',machine,
      jsonb_build_object('nppId',destination,'installedDate',day)));
    RAISE EXCEPTION 'UNCHECKED_INSTALL_ACCEPTED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'MACHINE_NOT_READY_FOR_INSTALLATION' THEN RAISE; END IF;
  END;
  FOREACH stage IN ARRAY ARRAY['WAITING_SERVICE','SERVICING','REJECTED','SERVICING','READY'] LOOP
    UPDATE public.system_sets SET warehouse_state=stage,lifecycle_note='Synthetic '||stage WHERE set_code=machine;
  END LOOP;
  PERFORM public.execute_field_command(pg_temp.lifecycle_command('INSTALL',machine,
    jsonb_build_object('nppId',destination,'installedDate',day,'nextMaintenanceDue',day+700)));
  IF NOT EXISTS(SELECT 1 FROM public.system_sets WHERE set_code=machine AND npp_id=destination AND operating_state='RUNNING'
    AND warehouse_state IS NULL AND last_maintenance_date=day AND next_maintenance_due=day+365 AND withdrawn_point_id=source)
  THEN RAISE EXCEPTION 'REINSTALLATION_STATE_MISMATCH'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE set_code=machine AND npp_id=source AND type='THU HỒI') THEN
    RAISE EXCEPTION 'WITHDRAWAL_HISTORY_MISSING';
  END IF;
  cmd := pg_temp.lifecycle_command('WITHDRAW',machine,
    jsonb_build_object('warehouseRegion','Miền Bắc','withdrawDate',day,'reason','Synthetic admin cross-region trial',
      'technicianId',actors->'technicianMiền Nam'->>'sub'));
  response := public.execute_field_command(cmd);
  IF public.execute_field_command(cmd) IS DISTINCT FROM response THEN RAISE EXCEPTION 'WITHDRAW_RECEIPT_MISMATCH'; END IF;
  INSERT INTO lifecycle_test_results SELECT 'admin requested Miền Bắc', region
  FROM public.system_sets WHERE set_code=machine AND region='Miền Bắc' AND warehouse_state='WAITING_RECEIPT';
  IF NOT FOUND THEN RAISE EXCEPTION 'ADMIN_WAREHOUSE_SELECTION_MISMATCH'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE id='AUDIT-'||(cmd->>'operationId')
      AND npp_id=destination AND type='THU HỒI'
      AND technician=(SELECT full_name FROM public.list_withdrawal_technicians('Miền Nam') WHERE id=(actors->'technicianMiền Nam'->>'sub')::uuid))
  THEN RAISE EXCEPTION 'ADMIN_WITHDRAWAL_AUDIT_MISMATCH'; END IF;

  FOREACH test_region IN ARRAY ARRAY['Miền Bắc','Miền Trung','Miền Nam'] LOOP
    PERFORM set_config('request.jwt.claims',(actors->'adminToàn Quốc')::text,true);
    INSERT INTO public.distributors(id,name,region) VALUES(prefix||test_region,'Synthetic in-region point',test_region);
    INSERT INTO public.system_sets(set_code,npp_id,npp_name,region,status,ownership)
    VALUES(prefix||test_region,prefix||test_region,'Synthetic in-region set',test_region,'DA_LAP_DAT','COMPANY');
    PERFORM set_config('request.jwt.claims',(actors->('technician'||test_region))::text,true);
    PERFORM public.execute_field_command(pg_temp.lifecycle_command('WITHDRAW',prefix||test_region,
      jsonb_build_object('warehouseRegion',test_region,'withdrawDate',day,'reason','Synthetic authorized withdrawal',
        'technicianId',actors->('technician'||test_region)->>'sub')));
    IF NOT EXISTS(SELECT 1 FROM public.system_sets WHERE set_code=prefix||test_region
      AND npp_id IS NULL AND region=test_region AND warehouse_state='WAITING_RECEIPT') THEN
      RAISE EXCEPTION 'IN_REGION_WITHDRAWAL_FAILED: %',test_region;
    END IF;
    INSERT INTO lifecycle_test_results VALUES ('technician '||test_region||' same-region withdrawal','PASS');
  END LOOP;
  PERFORM set_config('request.jwt.claims',(actors->'adminToàn Quốc')::text,true);
  INSERT INTO public.system_sets(set_code,npp_id,npp_name,region,status,ownership,operating_state)
  VALUES(customer,source,'Synthetic customer machine','Miền Trung','DA_LAP_DAT','CUSTOMER','EXTERNAL_REPAIR');
  BEGIN
    PERFORM public.execute_field_command(pg_temp.lifecycle_command('WITHDRAW',customer,
      jsonb_build_object('warehouseRegion','Miền Trung','withdrawDate',day,'reason','Synthetic customer trial',
        'technicianId',actors->'technicianMiền Trung'->>'sub')));
    RAISE EXCEPTION 'CUSTOMER_STOCK_WITHDRAWAL_ACCEPTED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'WITHDRAW_REQUIRES_COMPANY_OWNERSHIP' THEN RAISE; END IF;
  END;
  INSERT INTO lifecycle_test_results VALUES ('C2, uniqueness, install replay, RLS, maintenance, withdrawal, reinstallation, history and customer ownership','PASS');
  RESET ROLE;
END $$;
