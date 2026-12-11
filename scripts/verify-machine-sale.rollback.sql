-- Synthetic, isolated staging fixture. The release runner rolls back its savepoint.
DO $fixture$
DECLARE
  prefix text := 'SYN-SALE-' || gen_random_uuid();
  actor_id uuid;
  session_id uuid;
  actor_group record;
  actors jsonb := '{}';
  parent text := prefix || '-NPP';
  child text := prefix || '-C2';
  retail text := prefix || '-DEALER';
  warehouse text := prefix || '-WAREHOUSE';
  installed text := prefix || '-INSTALLED';
  day date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
  IF to_regprocedure('public.initialize_staging_test_profile()') IS NULL THEN
    RAISE EXCEPTION 'APPROVED_STAGING_FIXTURES_REQUIRED';
  END IF;
  FOR actor_group IN SELECT * FROM (VALUES ('admin','Toàn Quốc'), ('technician','Miền Bắc'),
    ('viewer','Toàn Quốc')) AS fixture(role, region)
  LOOP
    actor_id := gen_random_uuid();
    session_id := gen_random_uuid();
    INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
    VALUES(actor_id,'nasun-rls-sale-'||actor_id||'@example.invalid',
      jsonb_build_object('nasun_rls_fixture',true,'fixture_role',actor_group.role,'fixture_region',actor_group.region),'{}');
    INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after)
    VALUES(session_id,actor_id,now(),now(),now()+interval '1 hour');
    actors := actors || jsonb_build_object(actor_group.role,jsonb_build_object(
      'sub',actor_id,'role','authenticated','session_id',session_id,'aal','aal1','exp',extract(epoch FROM now()+interval '1 hour')::bigint));
    PERFORM set_config('request.jwt.claims',(actors->actor_group.role)::text,true);
    SET LOCAL ROLE authenticated;
    PERFORM public.register_trusted_device_session(prefix || actor_id,'Synthetic sale test','UTC');
    IF public.get_my_role() IS DISTINCT FROM actor_group.role THEN RAISE EXCEPTION 'FIXTURE_ROLE_MISMATCH'; END IF;
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims',(actors->'admin')::text,true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.distributors(id,name,region,point_type,parent_npp_id) VALUES
    (parent,'Synthetic NPP','Miền Bắc','NPP',NULL),
    (retail,'Synthetic retail','Miền Bắc','DEALER',NULL);
  INSERT INTO public.distributors(id,name,region,point_type,parent_npp_id) VALUES
    (child,'Synthetic C2','Miền Trung','C2',parent);
  INSERT INTO public.system_sets(set_code,npp_id,npp_name,region,status,ownership,install_date) VALUES
    (installed,parent,'Synthetic NPP','Miền Bắc','DA_LAP_DAT','COMPANY',day),
    (prefix||'-N2',parent,'Synthetic NPP','Miền Bắc','BAO_THUONG_BAO_TRI','COMPANY',day),
    (prefix||'-C1',child,'Synthetic C2','Miền Trung','DA_LAP_DAT','COMPANY',day),
    (prefix||'-C2-M',child,'Synthetic C2','Miền Trung','DA_LAP_DAT','COMPANY',day),
    (warehouse,NULL,'Synthetic stock','Miền Bắc','TRONG_KHO','COMPANY',NULL);
  IF (SELECT count(*) FROM public.system_sets WHERE npp_id=parent AND set_code LIKE prefix||'%') <> 2
     OR (SELECT count(*) FROM public.system_sets WHERE npp_id=child AND set_code LIKE prefix||'%') <> 2 THEN
    RAISE EXCEPTION 'MULTIPLE_MACHINES_NOT_RETAINED';
  END IF;
  INSERT INTO public.dispensers(id,model,set_code,is_assigned) VALUES(warehouse,'Synthetic',warehouse,true);
  UPDATE public.system_sets SET dispenser_id=warehouse, dispenser_serial='SYN-123' WHERE set_code=warehouse;
  BEGIN
    UPDATE public.system_sets SET ownership='CUSTOMER',status='DA_BAN',npp_id=retail WHERE set_code=warehouse;
    RAISE EXCEPTION 'INVALID_BUYER_ACCEPTED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'INVALID_MACHINE_BUYER' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.system_sets SET ownership='CUSTOMER',status='DA_BAN',npp_id=child WHERE set_code=installed;
    RAISE EXCEPTION 'SALE_CHANGED_INSTALLED_POINT';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'INVALID_MACHINE_SALE' THEN RAISE; END IF;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',(actors->'technician')::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.system_sets SET ownership='CUSTOMER',status='DA_BAN',npp_id=child WHERE set_code=warehouse;
    IF FOUND THEN RAISE EXCEPTION 'CROSS_REGION_SALE_ACCEPTED'; END IF;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN NULL;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',(actors->'viewer')::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.system_sets SET ownership='CUSTOMER',status='DA_BAN',npp_id=parent WHERE set_code=installed;
    IF FOUND THEN RAISE EXCEPTION 'VIEWER_SALE_ACCEPTED'; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims',(actors->'admin')::text,true);
  SET LOCAL ROLE authenticated;
  UPDATE public.system_sets SET ownership='CUSTOMER',status='DA_BAN' WHERE set_code=installed;
  UPDATE public.system_sets SET ownership='CUSTOMER',status='DA_BAN',npp_id=child WHERE set_code=warehouse;
  IF NOT EXISTS (SELECT 1 FROM public.system_sets WHERE set_code=installed AND npp_id=parent
     AND status='DA_BAN' AND ownership='CUSTOMER' AND install_date=day)
     OR NOT EXISTS (SELECT 1 FROM public.system_sets WHERE set_code=warehouse AND npp_id=child
     AND region='Miền Trung' AND status='DA_BAN' AND ownership='CUSTOMER' AND install_date IS NULL
     AND dispenser_id=warehouse AND dispenser_serial='SYN-123')
     OR NOT EXISTS (SELECT 1 FROM public.dispensers WHERE id=warehouse AND set_code=warehouse AND is_assigned) THEN
    RAISE EXCEPTION 'SALE_HISTORY_OR_EQUIPMENT_LOST';
  END IF;
  IF (SELECT count(*) FROM public.audit_logs WHERE set_code IN (installed,warehouse) AND type='BÁN BỘ MÁY') <> 2 THEN
    RAISE EXCEPTION 'SALE_AUDIT_MISSING';
  END IF;
  PERFORM public.complete_machine_maintenance(gen_random_uuid(),warehouse,day,day+365,'Synthetic sale maintenance fixture','[]'::jsonb,true);
  IF NOT EXISTS (SELECT 1 FROM public.system_sets WHERE set_code=warehouse AND last_maintenance_date=day AND status='DA_BAN') THEN
    RAISE EXCEPTION 'MAINTENANCE_CHANGED_SALE_STATUS';
  END IF;
  UPDATE public.distributors SET region='Miền Nam' WHERE id=child;
  IF NOT EXISTS (SELECT 1 FROM public.system_sets WHERE set_code=warehouse AND region='Miền Nam' AND status='DA_BAN') THEN
    RAISE EXCEPTION 'SOLD_MACHINE_POINT_REGION_NOT_SYNCED';
  END IF;
  PERFORM public.execute_equipment_workflow(gen_random_uuid()::text,'WITHDRAW',jsonb_build_object(
    'setCode',prefix||'-N2','withdrawDate',day,'reason','Synthetic point closure',
    'technicianId',actors->'technician'->>'sub','isDistributorClosure',true));
  IF NOT EXISTS (SELECT 1 FROM public.system_sets WHERE set_code=installed AND npp_id=parent AND status='DA_BAN')
     OR NOT EXISTS (SELECT 1 FROM public.system_sets WHERE set_code=prefix||'-N2' AND npp_id IS NULL AND status='TRONG_KHO') THEN
    RAISE EXCEPTION 'POINT_CLOSURE_CHANGED_SOLD_MACHINE';
  END IF;
  BEGIN
    UPDATE public.system_sets SET ownership='COMPANY' WHERE set_code=installed;
    RAISE EXCEPTION 'SALE_REVERSAL_ACCEPTED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'SOLD_MACHINE_MAINTENANCE_ONLY' THEN RAISE; END IF;
  END;
  RESET ROLE;
END;
$fixture$;
