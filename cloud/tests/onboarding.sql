begin;
insert into auth.users(id,email,email_confirmed_at) values
('10000000-0000-4000-8000-000000000001','admin-test@managemed.example',now()),
('10000000-0000-4000-8000-000000000002','platform-test@managemed.example',now()),
('10000000-0000-4000-8000-000000000003','nurse-test@managemed.example',now());
insert into private.platform_admins values ('10000000-0000-4000-8000-000000000002');
set local role authenticated;
do $$
declare req uuid; hid uuid; code text;
begin
 perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
 req:=public.apply_for_hospital('ManageMed rollback test');
 if exists(select 1 from public.memberships) then raise exception 'Pending applicant received membership'; end if;
 perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
 hid:=public.review_hospital(req,true);
 perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
 code:=public.create_staff_invite(hid,'nurse-test@managemed.example','nurse');
 begin
  perform public.accept_staff_invite(code);
  raise exception 'Wrong email accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
 if public.accept_staff_invite(code) is distinct from hid then raise exception 'Wrong membership'; end if;
 if not exists(select 1 from public.memberships where role='nurse' and hospital_id=hid) then raise exception 'Missing nurse membership'; end if;
 begin
  perform public.accept_staff_invite(code);
  raise exception 'Reused invite accepted';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
 perform public.deactivate_member(hid,'10000000-0000-4000-8000-000000000003');
 perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
 if exists(select 1 from public.hospitals where id=hid) then raise exception 'Inactive member retained access'; end if;
end $$;
select 'onboarding assertions passed' as result;
rollback;
