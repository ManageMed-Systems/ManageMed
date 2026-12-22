begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('50000000-0000-4000-8000-000000000001','care-manager@managemed.example',now()),
 ('50000000-0000-4000-8000-000000000002','care-nurse@managemed.example',now()),
 ('50000000-0000-4000-8000-000000000003','care-other@managemed.example',now());
insert into public.hospitals(id,name,code) values
 ('50000000-0000-4000-9000-000000000001','Care test A','CARE-TEST-A'),
 ('50000000-0000-4000-9000-000000000002','Care test B','CARE-TEST-B');
insert into public.departments(id,hospital_id,name) values
 ('50000000-0000-4010-9000-000000000001','50000000-0000-4000-9000-000000000001','Demo ward');
insert into public.memberships(hospital_id,user_id,role) values
 ('50000000-0000-4000-9000-000000000001','50000000-0000-4000-8000-000000000001','manager'),
 ('50000000-0000-4000-9000-000000000001','50000000-0000-4000-8000-000000000002','nurse'),
 ('50000000-0000-4000-9000-000000000002','50000000-0000-4000-8000-000000000003','manager');
insert into public.department_assignments values
 ('50000000-0000-4000-9000-000000000001','50000000-0000-4010-9000-000000000001','50000000-0000-4000-8000-000000000002');
set local role authenticated;
do $$
declare
 h constant uuid:='50000000-0000-4000-9000-000000000001';
 w constant uuid:='50000000-0000-4010-9000-000000000001';
 manager constant text:='50000000-0000-4000-8000-000000000001';
 nurse constant uuid:='50000000-0000-4000-8000-000000000002';
 due constant timestamptz:=now()-interval '1 hour';
 future constant timestamptz:=now()+interval '1 hour';
 r uuid; o uuid; t uuid; t_future uuid; operation uuid:=gen_random_uuid(); original_version uuid;
begin
 perform set_config('request.jwt.claim.sub',manager,true);
 if (select count(*) from public.list_demo_care_staff(h))<>1 then raise exception 'Expected assigned nurse'; end if;
 r:=public.add_demo_resident(h,w,'Resident Demo','Ward D1');
 o:=public.save_demo_order_version(h,r,null,'Demo item','Synthetic instructions A','Initial fixture version');
 t:=public.schedule_demo_care_task(h,o,due,nurse,null);
 if public.schedule_demo_care_task(h,o,due,nurse,null) is distinct from t then raise exception 'Schedule retry generated a duplicate'; end if;
 t_future:=public.schedule_demo_care_task(h,o,future,nurse,null);
 select version_id into original_version from public.care_tasks where id=t;
 perform set_config('request.jwt.claim.sub',nurse::text,true);
 begin
  perform public.save_demo_order_version(h,r,o,'Demo item','Unauthorized edit','Guard regression');
  raise exception 'Nurse edited order';
 exception when insufficient_privilege then null; end;
 begin
  perform public.record_demo_care_outcome(h,t_future,gen_random_uuid(),'held','Synthetic future outcome');
  raise exception 'Future task could be recorded';
 exception when sqlstate 'PT409' then null; end;
 perform public.record_demo_care_outcome(h,t,operation,'refused','Synthetic refusal observed');
 perform public.record_demo_care_outcome(h,t,operation,'refused','Synthetic refusal observed');
 if (select count(*) from public.care_outcomes where task_id=t and outcome='refused')<>1 then raise exception 'Outcome was lost or duplicated'; end if;
 perform set_config('request.jwt.claim.sub',manager,true);
 perform public.save_demo_order_version(h,r,o,'Demo item','Synthetic instructions B','Revision fixture');
 if (select status from public.care_tasks where id=t_future) is distinct from 'review_required' then raise exception 'Pending task was not held for review'; end if;
 if (select version_id from public.care_tasks where id=t) is distinct from original_version then raise exception 'Historical task was changed'; end if;
 if public.schedule_demo_care_task(h,o,future,nurse,null) is distinct from t_future then raise exception 'Review created a duplicate task'; end if;
 if (select version_id from public.care_tasks where id=t_future) is not distinct from original_version then raise exception 'Reviewed task did not use revised order'; end if;
 perform set_config('request.jwt.claim.sub','50000000-0000-4000-8000-000000000003',true);
 if exists(select 1 from public.residents) or exists(select 1 from public.care_order_versions) or exists(select 1 from public.care_outcomes)
 then raise exception 'Cross-hospital records visible'; end if;
end $$;
do $$
declare h constant uuid:='50000000-0000-4000-9000-000000000001';
 w constant uuid:='50000000-0000-4010-9000-000000000001'; op uuid:=gen_random_uuid();
begin
 perform set_config('request.jwt.claim.sub','50000000-0000-4000-8000-000000000002',true);
 perform public.post_demo_handover(h,w,op,'Synthetic handover note');
 perform public.post_demo_handover(h,w,op,'Synthetic handover note');
 if (select count(*) from public.shift_handovers where id=op)<>1 then raise exception 'Handover retry duplicated'; end if;
 perform set_config('request.jwt.claim.sub','50000000-0000-4000-8000-000000000003',true);
 if exists(select 1 from public.shift_handovers) then raise exception 'Cross-hospital handover visible'; end if;
end $$;
select 'demo care and handover assertions passed' as result;
rollback;
