-- Synthetic, isolated staging fixture. The release runner rolls back its savepoint.
DO $fixture$
DECLARE
  prefix text := 'SYN-WD-' || gen_random_uuid();
  actor_id uuid;
  session_id uuid;
  actor_group record;
  actors jsonb := '{}';
  parent text := prefix || '-NPP';
  child text := prefix || '-C2';
  retail text := prefix || '-DEALER';
  warehouse text := prefix || '-WAREHOUSE';
  installed text := prefix || '-INSTALLED';
  cmd jsonb;
  rev timestamptz;
  result jsonb;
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
    VALUES(actor_id,'nasun-rls-wd-'||actor_id||'@example.invalid',
      jsonb_build_object('nasun_rls_fixture',true,'fixture_role',actor_group.role,'fixture_region',actor_group.region),'{}');
    INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after)
    VALUES(session_id,actor_id,now(),now(),now()+interval '1 hour');
    actors := actors || jsonb_build_object(actor_group.role,jsonb_build_object(
      'sub',actor_id,'role','authenticated','session_id',session_id,'aal','aal1','exp',extract(epoch FROM now()+interval '1 hour')::bigint));
    PERFORM set_config('request.jwt.claims',(actors->actor_group.role)::text,true);
    SET LOCAL ROLE authenticated;
    PERFORM public.register_trusted_device_session(prefix || actor_id,'Synthetic withdrawal test','UTC');
    IF public.get_my_role() IS DISTINCT FROM actor_group.role THEN RAISE EXCEPTION 'FIXTURE_ROLE_MISMATCH'; END IF;
    RESET ROLE;
  END LOOP;


  PERFORM set_config('request.jwt.claims',(actors->'admin')::text,true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.distributors(id,name,region,point_type) VALUES(parent,'Synthetic NPP','Miền Nam','NPP');
  INSERT INTO public.system_sets(set_code,npp_id,npp_name,region,status,ownership,install_date)
  VALUES(installed,parent,'Synthetic NPP','Miền Nam','DA_LAP_DAT',NULL,day)
  RETURNING updated_at INTO rev;
  IF NOT EXISTS (SELECT 1 FROM public.list_withdrawal_technicians('Miền Nam') WHERE id=auth.uid()) THEN
    RAISE EXCEPTION 'ADMIN_WITHDRAWAL_OPERATOR_MISSING';
  END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims',(actors->'viewer')::text,true);
  SET LOCAL ROLE authenticated;
  IF EXISTS(SELECT 1 FROM public.list_withdrawal_machines()) THEN RAISE EXCEPTION 'VIEWER_SAW_WITHDRAWAL_MACHINES'; END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims',(actors->'technician')::text,true);
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.list_withdrawal_machines() WHERE "setCode"=installed)
     OR NOT EXISTS (SELECT 1 FROM public.list_withdrawal_technicians('Miền Nam') WHERE id=auth.uid()) THEN
    RAISE EXCEPTION 'NATIONAL_WITHDRAWAL_OPTIONS_MISSING';
  END IF;
  IF public.technician_can_write_region('Miền Nam') THEN RAISE EXCEPTION 'REGIONAL_WRITE_POLICY_CHANGED'; END IF;
  cmd:=jsonb_build_object('version','1','owner',auth.uid(),'entityId',installed,'expected',rev,
    'operationId',gen_random_uuid(),'kind','WITHDRAW','checksum',repeat('0',64),'payload',jsonb_build_object(
      'setCode',installed,'withdrawDate',day,'warehouseRegion','Miền Nam','reason','Synthetic withdrawal',
      'technicianId',auth.uid(),'isDistributorClosure',false));
  BEGIN
    PERFORM public.execute_field_command(cmd);
    RAISE EXCEPTION 'WITHDRAWAL_ACCEPTED_WITHOUT_OWNERSHIP_CONFIRMATION';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'WITHDRAW_REQUIRES_COMPANY_OWNERSHIP' THEN RAISE; END IF;
  END;
  cmd:=jsonb_set(cmd,'{payload,confirmedCompanyOwnership}','true'::jsonb);
  BEGIN
    PERFORM public.execute_field_command(jsonb_set(cmd,'{payload,technicianId}',to_jsonb(actors->'admin'->>'sub')));
    RAISE EXCEPTION 'WITHDRAWAL_ACCEPTED_DIFFERENT_OPERATOR';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  result:=public.execute_field_command(cmd);
  IF result->>'ok' IS DISTINCT FROM 'true' OR public.execute_field_command(cmd) IS DISTINCT FROM result THEN
    RAISE EXCEPTION 'WITHDRAWAL_RECEIPT_INVALID';
  END IF;
  RESET ROLE;

  IF NOT EXISTS (SELECT 1 FROM public.system_sets WHERE set_code=installed AND npp_id IS NULL
      AND region='Miền Nam' AND status='TRONG_KHO' AND warehouse_state='WAITING_RECEIPT' AND ownership='COMPANY')
     OR NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE set_code=installed AND type='THU HỒI'
      AND user_id=(actors->'technician'->>'sub')::uuid)
     OR EXISTS (SELECT 1 FROM nasun_internal.withdrawal_scope WHERE set_code=installed) THEN
    RAISE EXCEPTION 'NATIONAL_WITHDRAWAL_RESULT_INVALID';
  END IF;
END;
$fixture$;
