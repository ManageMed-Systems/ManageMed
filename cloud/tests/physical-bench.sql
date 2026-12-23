begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('cf000000-0000-4000-8000-000000000001','bench-nurse-fixture@managemed.example',now()),
 ('cf000000-0000-4000-8000-000000000002','bench-other-fixture@managemed.example',now());
insert into public.hospitals(id,name,code) values
 ('cf000000-0000-4000-8000-000000000010','Rollback bench fixture','MM-BENCH-ROLLBACK');
insert into public.departments(id,hospital_id,name) values
 ('cf000000-0000-4000-8000-000000000011','cf000000-0000-4000-8000-000000000010','Fixture ward');
insert into public.memberships(hospital_id,user_id,role) values
 ('cf000000-0000-4000-8000-000000000010','cf000000-0000-4000-8000-000000000001','nurse'),
 ('cf000000-0000-4000-8000-000000000010','cf000000-0000-4000-8000-000000000002','nurse');
insert into public.department_assignments(hospital_id,department_id,user_id) values
 ('cf000000-0000-4000-8000-000000000010','cf000000-0000-4000-8000-000000000011','cf000000-0000-4000-8000-000000000001');
insert into public.residents(id,hospital_id,department_id,display_name,room_label) values
 ('cf000000-0000-4000-8000-000000000020','cf000000-0000-4000-8000-000000000010','cf000000-0000-4000-8000-000000000011','Synthetic fixture','B1');
insert into public.care_orders(id,hospital_id,department_id,resident_id) values
 ('cf000000-0000-4000-8000-000000000021','cf000000-0000-4000-8000-000000000010','cf000000-0000-4000-8000-000000000011','cf000000-0000-4000-8000-000000000020');
insert into public.care_order_versions(id,hospital_id,department_id,order_id,version,medication_label,order_text,reason,created_by) values
 ('cf000000-0000-4000-8000-000000000022','cf000000-0000-4000-8000-000000000010','cf000000-0000-4000-8000-000000000011',
 'cf000000-0000-4000-8000-000000000021',1,'Empty fixture','No medication','Rollback test','cf000000-0000-4000-8000-000000000001');
insert into public.care_tasks(id,hospital_id,department_id,order_id,version_id,scheduled_at,primary_user) values
 ('cf000000-0000-4000-8000-000000000023','cf000000-0000-4000-8000-000000000010','cf000000-0000-4000-8000-000000000011',
 'cf000000-0000-4000-8000-000000000021','cf000000-0000-4000-8000-000000000022',now()-interval '1 minute','cf000000-0000-4000-8000-000000000001');
insert into public.cabinet_devices(id,hospital_id,department_id,label,mode) values
 ('cf000000-0000-4000-8000-000000000030','cf000000-0000-4000-8000-000000000010','cf000000-0000-4000-8000-000000000011','Empty fixture','physical');
insert into private.cabinet_credentials(device_id,source,credential_hash,expires_at) values
 ('cf000000-0000-4000-8000-000000000030','cabinet',extensions.digest(repeat('f',64),'sha256'),now()+interval '1 minute');
insert into private.physical_bench_bindings(task_id,device_id,nurse_id,cabinet,enabled) values
 ('cf000000-0000-4000-8000-000000000023','cf000000-0000-4000-8000-000000000030','cf000000-0000-4000-8000-000000000001',1,true);

set local role authenticated;
do $$
declare tid uuid:='cf000000-0000-4000-8000-000000000023'; op uuid:='cf000000-0000-4000-8000-000000000040';
begin
  perform set_config('request.jwt.claim.sub','cf000000-0000-4000-8000-000000000002',true);
  if public.nurse_physical_bench(tid) is not null then raise exception 'Unbound nurse can see device'; end if;
  begin
    perform public.nurse_physical_bench(tid,op);
    raise exception 'Unbound nurse can submit command';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','cf000000-0000-4000-8000-000000000001',true);
  if public.nurse_physical_bench(tid,op)->>'state' is distinct from 'queued'
    or public.nurse_physical_bench(tid,op)->>'state' is distinct from 'queued' then raise exception 'Queue or retry failed'; end if;
end $$;

set local role anon;
do $$
declare did uuid:='cf000000-0000-4000-8000-000000000030'; op uuid:='cf000000-0000-4000-8000-000000000040';
begin
  begin
    perform public.physical_bench_controller(did);
    raise exception 'Missing device credential accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.headers',jsonb_build_object('x-managemed-device-token',repeat('f',64))::text,true);
  if public.physical_bench_controller(did)->>'id' is distinct from op::text
    or public.physical_bench_controller(did) is not null then raise exception 'Command must be claimed once'; end if;
  if public.physical_bench_controller(did,op,'released') is distinct from '"released"'::jsonb
    or public.physical_bench_controller(did,op,'released') is distinct from '"released"'::jsonb then
    raise exception 'Release receipt or receipt retry failed'; end if;
end $$;

set local role authenticated;
do $$
declare tid uuid:='cf000000-0000-4000-8000-000000000023';
begin
  if public.nurse_physical_bench(tid)->>'state' is distinct from 'released' then raise exception 'Nurse cannot see release'; end if;
  begin
    perform public.nurse_physical_bench(tid,gen_random_uuid());
    raise exception 'A claimed physical action was repeated';
  exception when sqlstate 'PT409' then null; end;
  if exists(select 1 from public.care_outcomes where task_id=tid) then
    raise exception 'Opening the lock recorded a medication outcome';
  end if;
end $$;

select 'physical bench authorization and receipt assertions passed' as result;
rollback;
