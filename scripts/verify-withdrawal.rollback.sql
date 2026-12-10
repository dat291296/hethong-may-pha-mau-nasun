BEGIN;
SET LOCAL statement_timeout='60s';
DO $$
DECLARE prefix text:='SYN-WITHDRAW-'||gen_random_uuid(); actor uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); technician uuid:=gen_random_uuid();
  foreign_technician uuid:=gen_random_uuid(); foreign_session uuid:=gen_random_uuid();
  item record; total integer; payload jsonb;
  lifecycle boolean := to_regprocedure('public.guard_machine_lifecycle()') IS NOT NULL;
  expected_install_error text;
BEGIN
  IF to_regprocedure('public.initialize_staging_test_profile()') IS NULL THEN RAISE EXCEPTION 'STAGING_REQUIRED'; END IF;
  INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES(actor,'nasun-rls-module2-'||actor||'@example.invalid','{"nasun_rls_fixture":true,"fixture_role":"admin","fixture_region":"Toàn Quốc"}','{}');
  INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES
    (technician,'nasun-rls-module2-'||technician||'@example.invalid',
     '{"nasun_rls_fixture":true,"fixture_role":"technician","fixture_region":"Miền Trung"}','{"full_name":"Synthetic Central technician"}'),
    (foreign_technician,'nasun-rls-module2-'||foreign_technician||'@example.invalid',
     '{"nasun_rls_fixture":true,"fixture_role":"technician","fixture_region":"Miền Nam"}','{"full_name":"Synthetic South technician"}');
  INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after) VALUES
    (sid,actor,now(),now(),now()+interval '1 hour'),
    (foreign_session,foreign_technician,now(),now(),now()+interval '1 hour');
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',sid,'aal','aal1','exp',extract(epoch from now()+interval '1 hour')::bigint)::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM public.register_trusted_device_session(prefix,'Synthetic withdrawal','UTC');
  INSERT INTO public.system_sets(set_code,npp_name,region,status) VALUES(prefix||'-WAREHOUSE','Synthetic warehouse maintenance','Miền Trung','BAO_THUONG_BAO_TRI');
  UPDATE public.system_sets SET status='TRONG_KHO' WHERE set_code=prefix||'-WAREHOUSE';
  IF NOT EXISTS(SELECT 1 FROM public.system_sets WHERE set_code=prefix||'-WAREHOUSE' AND status='TRONG_KHO') THEN RAISE EXCEPTION 'WAREHOUSE_MAINTENANCE_MISCLASSIFIED'; END IF;
  INSERT INTO public.distributors(id,name,region,status) VALUES(prefix,'Synthetic withdrawal NPP','Miền Trung','Đang hợp tác');
  INSERT INTO public.system_sets(set_code,npp_id,npp_name,region,status,dispenser_serial) VALUES(prefix,prefix,'Synthetic withdrawal NPP','Miền Trung','DA_LAP_DAT','SYN-SERIAL');
  IF lifecycle THEN UPDATE public.system_sets SET ownership='COMPANY' WHERE set_code=prefix; END IF;
  INSERT INTO public.dispensers(id,model,set_code,is_assigned) VALUES(prefix,'Synthetic',prefix,true);
  INSERT INTO public.mixers(id,model,set_code,is_assigned) VALUES(prefix,'Synthetic',prefix,true);
  INSERT INTO public.computers(id,set_code,is_assigned) VALUES(prefix,prefix,true);
  INSERT INTO public.printers(id,set_code,is_assigned) VALUES(prefix,prefix,true);
  UPDATE public.system_sets SET dispenser_id=prefix,mixer_id=prefix,computer_id=prefix,printer_id=prefix WHERE set_code=prefix;
  payload:=jsonb_build_object('setCode',prefix,'warehouseRegion','Miền Trung','reason','Synthetic withdrawal',
    'isDistributorClosure',true,'technicianId',technician,'technician','Untrusted client text');
  IF to_regprocedure('public.list_withdrawal_technicians(text)') IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.list_withdrawal_technicians('Miền Trung') t WHERE t.id=technician)
      OR EXISTS(SELECT 1 FROM public.list_withdrawal_technicians('Miền Trung') t WHERE t.id=foreign_technician)
    THEN RAISE EXCEPTION 'WITHDRAWAL_DIRECTORY_SCOPE_FAILED'; END IF;
    BEGIN
      PERFORM public.execute_equipment_workflow(prefix,'WITHDRAW',payload-'technicianId');
      RAISE EXCEPTION 'WITHDRAWAL_WITHOUT_ACCOUNT_ALLOWED';
    EXCEPTION WHEN SQLSTATE 'NWT01' THEN NULL; END;
    BEGIN
      PERFORM public.execute_equipment_workflow(prefix,'WITHDRAW',payload||jsonb_build_object('technicianId',foreign_technician));
      RAISE EXCEPTION 'FOREIGN_TECHNICIAN_ASSIGNMENT_ALLOWED';
    EXCEPTION WHEN SQLSTATE 'NWT02' THEN NULL; END;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',foreign_technician,'role','authenticated',
      'session_id',foreign_session,'aal','aal1','exp',extract(epoch from now()+interval '1 hour')::bigint)::text,true);
    PERFORM public.register_trusted_device_session(prefix||'-foreign','Synthetic foreign technician','UTC');
    BEGIN
      PERFORM public.execute_equipment_workflow(prefix,'WITHDRAW',payload);
      RAISE EXCEPTION 'CROSS_REGION_WITHDRAWAL_ALLOWED';
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
      IF SQLERRM = 'CROSS_REGION_WITHDRAWAL_ALLOWED' THEN RAISE; END IF;
    END;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated',
      'session_id',sid,'aal','aal1','exp',extract(epoch from now()+interval '1 hour')::bigint)::text,true);
  END IF;
  PERFORM public.execute_equipment_workflow(prefix,'WITHDRAW',payload);
  IF to_regprocedure('public.list_dashboard_withdrawals()') IS NOT NULL THEN
    IF NOT EXISTS(
      SELECT 1 FROM public.list_dashboard_withdrawals() w WHERE w.npp_id=prefix AND w.set_code=prefix
        AND w.region='Miền Trung' AND w.technician='Synthetic Central technician'
    ) THEN RAISE EXCEPTION 'WITHDRAWAL_HISTORY_LOST'; END IF;
  END IF;
  IF lifecycle THEN
    IF NOT EXISTS(SELECT 1 FROM public.system_sets WHERE set_code=prefix AND npp_id IS NULL
      AND status='TRONG_KHO' AND region='Miền Trung' AND warehouse_state='WAITING_RECEIPT'
      AND withdrawn_point_id=prefix AND dispenser_id=prefix AND mixer_id=prefix AND computer_id=prefix AND printer_id=prefix)
      THEN RAISE EXCEPTION 'WAREHOUSE_RECEIPT_MISMATCH'; END IF;
    FOR item IN SELECT unnest(ARRAY['dispensers','mixers','computers','printers']) tbl LOOP
      EXECUTE format('SELECT count(*) FROM public.%I WHERE id=$1 AND set_code=$1 AND is_assigned=true',item.tbl) INTO total USING prefix;
      IF total<>1 THEN RAISE EXCEPTION 'DEVICE_ASSEMBLY_NOT_RETAINED'; END IF;
    END LOOP;
  ELSE
    IF NOT EXISTS(SELECT 1 FROM public.system_sets WHERE set_code=prefix AND npp_id IS NULL AND status='DA_THU_HOI' AND dispenser_id IS NULL AND mixer_id IS NULL AND computer_id IS NULL AND printer_id IS NULL AND dispenser_serial='SYN-SERIAL') THEN RAISE EXCEPTION 'PARENT_RELEASE_FAILED'; END IF;
    FOR item IN SELECT unnest(ARRAY['dispensers','mixers','computers','printers']) tbl LOOP
      EXECUTE format('SELECT count(*) FROM public.%I WHERE id=$1 AND set_code IS NULL AND is_assigned=false',item.tbl) INTO total USING prefix;
      IF total<>1 THEN RAISE EXCEPTION 'DEVICE_RELEASE_FAILED'; END IF;
    END LOOP;
  END IF;
  expected_install_error := 'WITHDRAWN_SET_REQUIRES_NEW_ASSEMBLY';
  IF lifecycle THEN expected_install_error := 'MACHINE_NOT_READY_FOR_INSTALLATION'; END IF;
  -- A repeated acknowledged operation returns the receipt rather than releasing twice.
  PERFORM public.execute_equipment_workflow(prefix,'WITHDRAW',payload);
  BEGIN
    UPDATE public.system_sets SET status='DA_LAP_DAT',npp_id=prefix WHERE set_code=prefix;
    RAISE EXCEPTION 'EMPTY_ARCHIVE_INSTALL_ALLOWED';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM IS DISTINCT FROM expected_install_error THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;

