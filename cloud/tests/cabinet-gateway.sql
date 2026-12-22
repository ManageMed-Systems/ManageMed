begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('30000000-0000-4000-8000-000000000001','device-admin@managemed.example',now()),
 ('30000000-0000-4000-8000-000000000002','device-other@managemed.example',now());
insert into public.hospitals(id,name,code) values
 ('30000000-0000-4000-9000-000000000001','Cabinet test A','CAB-TEST-A'),
 ('30000000-0000-4000-9000-000000000002','Cabinet test B','CAB-TEST-B');
insert into public.departments(id,hospital_id,name) values
 ('30000000-0000-4010-9000-000000000001','30000000-0000-4000-9000-000000000001','Ward A');
insert into public.memberships(hospital_id,user_id,role) values
 ('30000000-0000-4000-9000-000000000001','30000000-0000-4000-8000-000000000001','hospital_admin'),
 ('30000000-0000-4000-9000-000000000002','30000000-0000-4000-8000-000000000002','hospital_admin');
set local role authenticated;
do $$
declare h constant uuid:='30000000-0000-4000-9000-000000000001'; d uuid;
begin
 perform set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000001',true);
 d:=public.register_cabinet(h,'30000000-0000-4010-9000-000000000001','Virtual cabinet','virtual');
 perform set_config('test.device_id',d::text,true);
 perform set_config('test.cabinet_token',public.rotate_cabinet_credential(h,d,'cabinet'),true);
 perform set_config('test.vision_token',public.rotate_cabinet_credential(h,d,'vision'),true);
end $$;
set local role anon;
do $$
declare
 d constant uuid:=current_setting('test.device_id')::uuid;
 heartbeat constant uuid:=gen_random_uuid();
 sent constant timestamptz:=now();
 body constant jsonb:='{"firmware":"sim-1"}';
 reading constant jsonb:='{"capture_id":"30000000-0000-4000-8000-000000000003","model_version":"yolo-demo","detected_count":3,"confidence":0.92}';
 result jsonb;
begin
 perform set_config('request.headers',jsonb_build_object('x-managemed-device-token',current_setting('test.cabinet_token'))::text,true);
 result:=public.ingest_cabinet_event_v1(d,heartbeat,'cabinet','heartbeat',sent,body);
 if result->>'duplicate'<>'false' then raise exception 'First heartbeat rejected'; end if;
 result:=public.ingest_cabinet_event_v1(d,heartbeat,'cabinet','heartbeat',sent,body);
 if result->>'duplicate'<>'true' then raise exception 'Heartbeat retry not deduplicated'; end if;
 begin
  perform public.ingest_cabinet_event_v1(d,heartbeat,'cabinet','heartbeat',sent,'{"firmware":"sim-2"}');
  raise exception 'Conflicting event accepted';
 exception when sqlstate 'PT409' then null; end;
 perform public.ingest_cabinet_event_v1(d,gen_random_uuid(),'cabinet','heartbeat',sent-interval '1 second','{"firmware":"old"}');
 perform public.ingest_cabinet_event_v1(d,gen_random_uuid(),'cabinet','door_state',sent,'{"compartment_id":"A01","lock_closed":true,"door_closed":false}');
 begin
  perform public.ingest_cabinet_event_v1(d,gen_random_uuid(),'vision','vision_result',sent,reading);
  raise exception 'Cabinet credential accepted for vision';
 exception when insufficient_privilege then null; end;
 perform set_config('request.headers',jsonb_build_object('x-managemed-device-token',current_setting('test.vision_token'))::text,true);
 result:=public.ingest_cabinet_event_v1(d,gen_random_uuid(),'vision','vision_result',sent,reading);
 if result->>'requires_review'<>'true' then raise exception 'Vision review was not required'; end if;
end $$;
set local role authenticated;
do $$
declare d constant uuid:=current_setting('test.device_id')::uuid;
begin
 perform set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000001',true);
 if (select firmware from public.cabinet_devices where id=d) is distinct from 'sim-1' then raise exception 'Older heartbeat replaced firmware'; end if;
 if (select count(*) from public.cabinet_events where device_id=d)<>4 then raise exception 'Wrong event count'; end if;
 if not exists(select 1 from public.cabinet_events where device_id=d and payload->>'sensor_state'='sensor_disagreement') then raise exception 'Missing sensor disagreement'; end if;
 perform public.revoke_cabinet_credential('30000000-0000-4000-9000-000000000001',d,'cabinet');
 perform set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000002',true);
 if exists(select 1 from public.cabinet_devices where id=d) or exists(select 1 from public.cabinet_events where device_id=d) then raise exception 'Cross-hospital device data visible'; end if;
end $$;
set local role anon;
do $$
begin
 perform set_config('request.headers',jsonb_build_object('x-managemed-device-token',current_setting('test.cabinet_token'))::text,true);
 begin
  perform public.ingest_cabinet_event_v1(current_setting('test.device_id')::uuid,gen_random_uuid(),'cabinet','heartbeat',now(),'{"firmware":"sim-1"}');
  raise exception 'Revoked credential accepted';
 exception when insufficient_privilege then null; end;
end $$;
select 'cabinet gateway assertions passed' as result;
rollback;
