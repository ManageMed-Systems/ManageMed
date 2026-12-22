begin;

create table public.cabinet_devices (
 id uuid primary key default gen_random_uuid(),
 hospital_id uuid not null references public.hospitals,
 department_id uuid not null,
 label text not null check(length(btrim(label)) between 2 and 100),
 mode text not null check(mode in ('virtual','physical')),
 active boolean not null default true,
 last_heartbeat_at timestamptz,
 firmware text,
 unique(hospital_id,id),
 unique(hospital_id,label),
 foreign key(hospital_id,department_id) references public.departments(hospital_id,id)
);

create table private.cabinet_credentials (
 device_id uuid not null references public.cabinet_devices,
 source text not null check(source in ('cabinet','vision')),
 credential_hash bytea not null,
 expires_at timestamptz not null,
 primary key(device_id,source)
);

create table public.cabinet_events (
 device_id uuid not null,
 hospital_id uuid not null,
 event_id uuid not null,
 source text not null check(source in ('cabinet','vision')),
 event_type text not null check(event_type in ('heartbeat','door_state','vision_result')),
 occurred_at timestamptz not null,
 received_at timestamptz not null default now(),
 payload jsonb not null,
 primary key(device_id,event_id),
 foreign key(hospital_id,device_id) references public.cabinet_devices(hospital_id,id)
);
create index cabinet_events_hospital_time on public.cabinet_events(hospital_id,received_at desc);

alter table public.cabinet_devices enable row level security;
alter table public.cabinet_events enable row level security;
alter table private.cabinet_credentials enable row level security;
revoke all on public.cabinet_devices,public.cabinet_events from public,anon,authenticated;
grant select on public.cabinet_devices,public.cabinet_events to authenticated;

create policy cabinet_devices_read on public.cabinet_devices for select to authenticated
 using(private.can_view_department(hospital_id,department_id));
create policy cabinet_events_read on public.cabinet_events for select to authenticated
 using(private.member_role(hospital_id) in ('manager','hospital_admin'));

create function public.register_cabinet(hid uuid,did uuid,device_label text,device_mode text)
returns uuid language plpgsql security definer set search_path='' as $$
declare new_id uuid;
begin
 if private.member_role(hid) is distinct from 'hospital_admin' then
  raise exception 'Hospital administrator required' using errcode='42501';
 end if;
 insert into public.cabinet_devices(hospital_id,department_id,label,mode)
 values(hid,did,btrim(device_label),device_mode) returning id into new_id;
 insert into public.cloud_audit(hospital_id,actor,action,target)
 values(hid,auth.uid(),'device.register',new_id::text);
 return new_id;
end $$;

create function public.rotate_cabinet_credential(hid uuid,did uuid,credential_source text)
returns text language plpgsql security definer set search_path='' as $$
declare token text;
begin
 if private.member_role(hid) is distinct from 'hospital_admin' then
  raise exception 'Hospital administrator required' using errcode='42501';
 end if;
 perform 1 from public.cabinet_devices where id=did and hospital_id=hid and active for update;
 if not found then raise exception 'Device unavailable' using errcode='42501'; end if;
 token:=encode(extensions.gen_random_bytes(32),'hex');
 insert into private.cabinet_credentials(device_id,source,credential_hash,expires_at)
 values(did,credential_source,extensions.digest(token,'sha256'),now()+interval '90 days')
 on conflict(device_id,source) do update set credential_hash=excluded.credential_hash,expires_at=excluded.expires_at;
 insert into public.cloud_audit(hospital_id,actor,action,target)
 values(hid,auth.uid(),'device.credential.rotate',did::text||':'||credential_source);
 return token;
end $$;

create function public.revoke_cabinet_credential(hid uuid,did uuid,credential_source text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if private.member_role(hid) is distinct from 'hospital_admin' then
  raise exception 'Hospital administrator required' using errcode='42501';
 end if;
 perform 1 from public.cabinet_devices where id=did and hospital_id=hid for update;
 if not found then raise exception 'Device unavailable' using errcode='42501'; end if;
 delete from private.cabinet_credentials where device_id=did and source=credential_source;
 if found then
  insert into public.cloud_audit(hospital_id,actor,action,target)
  values(hid,auth.uid(),'device.credential.revoke',did::text||':'||credential_source);
 end if;
end $$;

create function public.ingest_cabinet_event_v1(
 device_id uuid,event_id uuid,source text,event_type text,occurred_at timestamptz,payload jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 token text := (coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb)->>'x-managemed-device-token';
 cabinet public.cabinet_devices;
 prior public.cabinet_events;
 normalized jsonb;
 review_needed boolean:=false;
 slot text;
begin
 if token is null or token !~ '^[0-9a-f]{64}$' then
  raise exception 'Invalid device credential' using errcode='42501';
 end if;
 select d.* into cabinet from public.cabinet_devices d join public.hospitals h on h.id=d.hospital_id
 where d.id=ingest_cabinet_event_v1.device_id and d.active and h.active for update of d;
 if not found or not exists (
  select 1 from private.cabinet_credentials c
  where c.device_id=cabinet.id and c.source=ingest_cabinet_event_v1.source
  and c.expires_at>now() and c.credential_hash=extensions.digest(token,'sha256')
 ) then raise exception 'Invalid device credential' using errcode='42501'; end if;
 if event_id is null or occurred_at is null or not isfinite(occurred_at) or occurred_at>now()+interval '5 minutes'
  or payload is null or jsonb_typeof(payload)<>'object' or octet_length(payload::text)>4096
 then raise exception 'Invalid event envelope' using errcode='22023'; end if;

 if source='cabinet' and event_type='heartbeat' then
  if jsonb_typeof(payload->'firmware') is distinct from 'string'
   or (payload->>'firmware') !~ '^[A-Za-z0-9_.+-]{1,64}$'
  then raise exception 'Invalid firmware version' using errcode='22023'; end if;
  normalized:=jsonb_build_object('firmware',payload->>'firmware');
 elsif source='cabinet' and event_type='door_state' then
  slot:=payload->>'compartment_id';
  if slot is null or slot !~ '^[A-Za-z0-9_-]{1,40}$'
   or jsonb_typeof(payload->'lock_closed') is distinct from 'boolean'
   or jsonb_typeof(payload->'door_closed') is distinct from 'boolean'
  then raise exception 'Invalid door event' using errcode='22023'; end if;
  normalized:=jsonb_build_object('compartment_id',slot,'lock_closed',payload->'lock_closed','door_closed',payload->'door_closed',
   'sensor_state',case when payload->'lock_closed'<>payload->'door_closed' then 'sensor_disagreement'
    when payload->'door_closed'='true'::jsonb then 'closed' else 'open' end);
 elsif source='vision' and event_type='vision_result' then
  if (payload->>'capture_id') is null or (payload->>'capture_id') !~ '^[0-9a-fA-F-]{36}$'
   or (payload->>'model_version') is null or (payload->>'model_version') !~ '^[A-Za-z0-9_.+-]{1,80}$'
   or jsonb_typeof(payload->'detected_count') is distinct from 'number'
   or (payload->>'detected_count') !~ '^[0-9]{1,4}$'
   or jsonb_typeof(payload->'confidence') is distinct from 'number'
  then raise exception 'Invalid vision result' using errcode='22023'; end if;
  if (payload->>'confidence')::numeric not between 0 and 1 then
   raise exception 'Confidence must be between zero and one' using errcode='22023';
  end if;
  normalized:=jsonb_build_object('capture_id',(payload->>'capture_id')::uuid,'model_version',payload->>'model_version',
   'detected_count',payload->'detected_count','confidence',payload->'confidence','review_state','pending');
  review_needed:=true;
 else
  raise exception 'Event type not permitted for this source' using errcode='22023';
 end if;
 select e.* into prior from public.cabinet_events e where e.device_id=cabinet.id and e.event_id=ingest_cabinet_event_v1.event_id;
 if found then
  if prior.source<>source or prior.event_type<>event_type or prior.occurred_at<>occurred_at or prior.payload<>normalized then
   raise sqlstate 'PT409' using message='Event ID already used for a different event';
  end if;
  return jsonb_build_object('accepted',true,'duplicate',true,'event_id',event_id,'requires_review',review_needed);
 end if;
 insert into public.cabinet_events(device_id,hospital_id,event_id,source,event_type,occurred_at,payload)
 values(cabinet.id,cabinet.hospital_id,event_id,source,event_type,occurred_at,normalized);
 if event_type='heartbeat' and (cabinet.last_heartbeat_at is null or occurred_at>cabinet.last_heartbeat_at) then
  update public.cabinet_devices set last_heartbeat_at=occurred_at,firmware=normalized->>'firmware' where id=cabinet.id;
 end if;
 return jsonb_build_object('accepted',true,'duplicate',false,'event_id',event_id,'requires_review',review_needed);
end $$;

revoke all on function public.register_cabinet(uuid,uuid,text,text),public.rotate_cabinet_credential(uuid,uuid,text),public.revoke_cabinet_credential(uuid,uuid,text) from public,anon;
grant execute on function public.register_cabinet(uuid,uuid,text,text),public.rotate_cabinet_credential(uuid,uuid,text),public.revoke_cabinet_credential(uuid,uuid,text) to authenticated;
revoke all on function public.ingest_cabinet_event_v1(uuid,uuid,text,text,timestamptz,jsonb) from public,authenticated;
grant execute on function public.ingest_cabinet_event_v1(uuid,uuid,text,text,timestamptz,jsonb) to anon;

commit;
