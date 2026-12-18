-- Run with the staging SQL editor after applying the migration. All fixtures roll back.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-8000-000000000001','nurse-a@managemed.example',now()),
 ('00000000-0000-4000-8000-000000000002','admin-b@managemed.example',now()),
 ('00000000-0000-4000-8000-000000000003','platform@managemed.example',now());
insert into public.hospitals(id,name,code) values
 ('00000000-0000-4000-9000-000000000001','Northbridge Hospital','MM-TEST-A'),
 ('00000000-0000-4000-9000-000000000002','Westlake Medical Centre','MM-TEST-B');
insert into public.memberships(hospital_id,user_id,role) values
 ('00000000-0000-4000-9000-000000000001','00000000-0000-4000-8000-000000000001','nurse'),
 ('00000000-0000-4000-9000-000000000002','00000000-0000-4000-8000-000000000002','hospital_admin');
insert into private.platform_admins values ('00000000-0000-4000-8000-000000000003');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
begin
 if (select count(*) from public.hospitals)<>1 or exists(select 1 from public.hospitals where code='MM-TEST-B') then
  raise exception 'Nurse tenant isolation failed';
 end if;
 begin
  perform public.create_staff_invite('00000000-0000-4000-9000-000000000001','staff@managemed.example','hospital_admin');
  raise exception 'Nurse was allowed to create an invitation';
 exception when insufficient_privilege then null;
 end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
do $$
begin
 if not public.is_platform_admin() or exists(select 1 from public.hospitals) then
  raise exception 'Platform admin inherited hospital access';
 end if;
end $$;
rollback;
