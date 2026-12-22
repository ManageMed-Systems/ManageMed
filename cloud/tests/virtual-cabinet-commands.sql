begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('40000000-0000-4000-8000-000000000001','command-admin@managemed.example',now()),
 ('40000000-0000-4000-8000-000000000002','command-nurse@managemed.example',now());
insert into public.hospitals(id,name,code) values
 ('40000000-0000-4000-9000-000000000001','Command test','CMD-TEST-A');
insert into public.departments(id,hospital_id,name) values
 ('40000000-0000-4010-9000-000000000001','40000000-0000-4000-9000-000000000001','Test ward');
insert into public.memberships(hospital_id,user_id,role) values
 ('40000000-0000-4000-9000-000000000001','40000000-0000-4000-8000-000000000001','hospital_admin'),
 ('40000000-0000-4000-9000-000000000001','40000000-0000-4000-8000-000000000002','nurse');
set local role authenticated;
do $$
declare
 h constant uuid:='40000000-0000-4000-9000-000000000001';
 ward constant uuid:='40000000-0000-4010-9000-000000000001';
 d uuid; physical uuid; op uuid:=gen_random_uuid();
begin
 perform set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000001',true);
 d:=public.register_cabinet(h,ward,'Test virtual','virtual');
 physical:=public.register_cabinet(h,ward,'Test physical','physical');
 perform set_config('test.did',d::text,true);
 perform set_config('test.op',op::text,true);
 perform set_config('test.cabinet_token',public.rotate_cabinet_credential(h,d,'cabinet'),true);
 perform set_config('test.vision_token',public.rotate_cabinet_credential(h,d,'vision'),true);
 begin
  perform public.request_cabinet_command_v1(h,physical,gen_random_uuid(),'A01','open','Test physical guard');
  raise exception 'Physical command accepted';
 exception when insufficient_privilege then null; end;
 begin
  perform public.request_cabinet_command_v1(h,d,gen_random_uuid(),'A01','open','Test offline guard');
  raise exception 'Offline command accepted';
 exception when sqlstate 'PT409' then null; end;
 perform set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000002',true);
 begin
  perform public.request_cabinet_command_v1(h,d,gen_random_uuid(),'A01','open','Test permission');
  raise exception 'Nurse queued command';
 exception when insufficient_privilege then null; end;
end $$;
set local role anon;
do $$
begin
 perform set_config('request.headers',jsonb_build_object('x-managemed-device-token',current_setting('test.cabinet_token'))::text,true);
 perform public.ingest_cabinet_event_v1(current_setting('test.did')::uuid,gen_random_uuid(),'cabinet','heartbeat',now(),'{"firmware":"sim-1"}');
end $$;
set local role authenticated;
do $$
declare h constant uuid:='40000000-0000-4000-9000-000000000001';
 d constant uuid:=current_setting('test.did')::uuid;
 op constant uuid:=current_setting('test.op')::uuid;
begin
 perform set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000001',true);
 perform public.request_cabinet_command_v1(h,d,op,'A01','open','Synthetic open');
 perform public.request_cabinet_command_v1(h,d,op,'A01','open','Synthetic open');
 if (select count(*) from public.cabinet_commands where device_id=d)<>1 then raise exception 'Duplicate command'; end if;
end $$;
set local role anon;
do $$
declare d constant uuid:=current_setting('test.did')::uuid; op constant uuid:=current_setting('test.op')::uuid;
 result text;
begin
 perform set_config('request.headers',jsonb_build_object('x-managemed-device-token',current_setting('test.vision_token'))::text,true);
 begin
  perform public.claim_cabinet_command_v1(d);
  raise exception 'Vision token claimed a command';
 exception when insufficient_privilege then null; end;
 perform set_config('request.headers',jsonb_build_object('x-managemed-device-token',current_setting('test.cabinet_token'))::text,true);
 if (public.claim_cabinet_command_v1(d)->>'id') is distinct from op::text then raise exception 'Wrong claim'; end if;
 if public.claim_cabinet_command_v1(d) is not null then raise exception 'Repeat claim'; end if;
 result:=public.finish_cabinet_command_v1(d,op,'observed',false,false);
 if result<>'confirmed' then raise exception 'Matching sensors did not confirm'; end if;
 if public.finish_cabinet_command_v1(d,op,'observed',false,false)<>'confirmed' then raise exception 'Repeat receipt failed'; end if;
end $$;
set local role authenticated;
do $$
declare h constant uuid:='40000000-0000-4000-9000-000000000001';
 d constant uuid:=current_setting('test.did')::uuid;
 op uuid:=gen_random_uuid();
begin
 perform public.request_cabinet_command_v1(h,d,op,'A01','closed','Synthetic close');
 perform set_config('test.close_op',op::text,true);
end $$;
set local role anon;
do $$
declare d constant uuid:=current_setting('test.did')::uuid; op constant uuid:=current_setting('test.close_op')::uuid;
begin
 perform public.claim_cabinet_command_v1(d);
 if public.finish_cabinet_command_v1(d,op,'observed',true,false)<>'failed' then raise exception 'Disagreeing sensors confirmed'; end if;
end $$;
set local role authenticated;
do $$
declare h constant uuid:='40000000-0000-4000-9000-000000000001';
 d constant uuid:=current_setting('test.did')::uuid;
 op uuid:=gen_random_uuid();
begin
 perform public.request_cabinet_command_v1(h,d,op,'A01','open','Synthetic expiry');
 perform set_config('test.expiry_op',op::text,true);
end $$;
set local role anon;
do $$ begin perform public.claim_cabinet_command_v1(current_setting('test.did')::uuid); end $$;
reset role;
update public.cabinet_commands set expires_at=clock_timestamp()-interval '1 second' where id=current_setting('test.expiry_op')::uuid;
set local role anon;
do $$
begin
 if public.finish_cabinet_command_v1(current_setting('test.did')::uuid,current_setting('test.expiry_op')::uuid,'observed',false,false)<>'expired'
 then raise exception 'Late receipt confirmed an expired command'; end if;
end $$;
select 'virtual command assertions passed' as result;
rollback;
