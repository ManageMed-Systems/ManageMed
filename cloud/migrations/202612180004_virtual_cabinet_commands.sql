begin;

create table public.cabinet_commands (
 id uuid primary key,
 hospital_id uuid not null,
 device_id uuid not null,
 compartment text not null check(compartment ~ '^[A-Za-z0-9_-]{1,40}$'),
 desired_state text not null check(desired_state in ('open','closed')),
 reason text not null check(length(btrim(reason)) between 3 and 300),
 requested_by uuid not null references auth.users,
 state text not null default 'queued' check(state in ('queued','claimed','confirmed','failed','expired')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '30 seconds'),
 claimed_at timestamptz,
 completed_at timestamptz,
 feedback jsonb,
 foreign key (hospital_id,device_id) references public.cabinet_devices(hospital_id,id)
);
create index cabinet_commands_device_time on public.cabinet_commands(device_id,created_at desc);
create unique index cabinet_commands_active_device on public.cabinet_commands(device_id)
 where state in ('queued','claimed');

alter table public.cabinet_commands enable row level security;
revoke all on public.cabinet_commands from public,anon,authenticated;
grant select on public.cabinet_commands to authenticated;
create policy cabinet_commands_read on public.cabinet_commands for select to authenticated
 using(private.member_role(hospital_id) in ('manager','hospital_admin'));

create function private.lock_virtual_cabinet(did uuid) returns public.cabinet_devices
language plpgsql security definer set search_path='' as $$
declare result public.cabinet_devices;
begin
 select d.* into result from public.cabinet_devices d join public.hospitals h on h.id=d.hospital_id
 where d.id=did and d.active and h.active and d.mode='virtual' for update of d;
 if not found then raise exception 'Virtual device unavailable' using errcode='42501'; end if;
 return result;
end $$;
revoke all on function private.lock_virtual_cabinet(uuid) from public,anon,authenticated;

create function private.authorize_virtual_controller(did uuid) returns public.cabinet_devices
language plpgsql security definer set search_path='' as $$
declare
 token text := (coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb)->>'x-managemed-device-token';
 device public.cabinet_devices;
begin
 if token is null or token !~ '^[0-9a-f]{64}$' then raise exception 'Invalid device credential' using errcode='42501'; end if;
 device:=private.lock_virtual_cabinet(did);
 if not exists(select 1 from private.cabinet_credentials c where c.device_id=device.id and c.source='cabinet'
  and c.expires_at>now() and c.credential_hash=extensions.digest(token,'sha256'))
 then raise exception 'Invalid device credential' using errcode='42501'; end if;
 return device;
end $$;
revoke all on function private.authorize_virtual_controller(uuid) from public,anon,authenticated;

create function public.request_cabinet_command_v1(hid uuid,did uuid,operation_id uuid,slot text,target_state text,request_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare device public.cabinet_devices; prior public.cabinet_commands;
begin
 if private.member_role(hid) is distinct from 'hospital_admin' then
  raise exception 'Hospital administrator required' using errcode='42501';
 end if;
 device:=private.lock_virtual_cabinet(did);
 if device.hospital_id is distinct from hid then raise exception 'Virtual device unavailable' using errcode='42501'; end if;
 if slot is null or slot !~ '^[A-Za-z0-9_-]{1,40}$' or target_state is null or target_state not in ('open','closed')
 or request_reason is null or length(btrim(request_reason)) not between 3 and 300 or operation_id is null
 then raise exception 'Invalid cabinet request' using errcode='22023'; end if;
 select * into prior from public.cabinet_commands where id=operation_id;
 if found then
  if prior.device_id=did and prior.requested_by=auth.uid() and prior.compartment=slot
   and prior.desired_state=target_state and prior.reason=btrim(request_reason) then return prior.id; end if;
  raise sqlstate 'PT409' using message='Operation ID already used';
 end if;
 if device.last_heartbeat_at is null or device.last_heartbeat_at<clock_timestamp()-interval '60 seconds' then
  raise sqlstate 'PT409' using message='Virtual device has no recent heartbeat';
 end if;
 update public.cabinet_commands set state='expired',completed_at=clock_timestamp()
 where device_id=did and state in ('queued','claimed') and expires_at<=clock_timestamp();
 if exists(select 1 from public.cabinet_commands where device_id=did and state in ('queued','claimed')) then
  raise sqlstate 'PT409' using message='Device has an unresolved command';
 end if;
 insert into public.cabinet_commands(id,hospital_id,device_id,compartment,desired_state,reason,requested_by,created_at,expires_at)
 values(operation_id,hid,did,slot,target_state,btrim(request_reason),auth.uid(),clock_timestamp(),clock_timestamp()+interval '30 seconds');
 insert into public.cloud_audit(hospital_id,actor,action,target)
 values(hid,auth.uid(),'device.command.request',operation_id::text);
 return operation_id;
end $$;

create function public.claim_cabinet_command_v1(did uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare device public.cabinet_devices; command public.cabinet_commands;
begin
 device:=private.authorize_virtual_controller(did);
 update public.cabinet_commands set state='expired',completed_at=clock_timestamp()
 where device_id=device.id and state in ('queued','claimed') and expires_at<=clock_timestamp();
 update public.cabinet_commands set state='claimed',claimed_at=clock_timestamp()
 where device_id=device.id and state='queued' and expires_at>clock_timestamp() returning * into command;
 if not found then return null; end if;
 return jsonb_build_object('id',command.id,'compartment',command.compartment,'desired_state',command.desired_state,'expires_at',command.expires_at);
end $$;

create function public.finish_cabinet_command_v1(did uuid,command_id uuid,outcome text,lock_closed boolean,door_closed boolean)
returns text language plpgsql security definer set search_path='' as $$
declare device public.cabinet_devices; command public.cabinet_commands; next_state text; receipt jsonb;
begin
 device:=private.authorize_virtual_controller(did);
 if outcome is null or outcome not in ('observed','failed') or (outcome='observed' and (lock_closed is null or door_closed is null)) then
  raise exception 'Invalid command feedback' using errcode='22023';
 end if;
 select * into command from public.cabinet_commands where id=command_id and device_id=device.id;
 if not found then raise exception 'Command unavailable' using errcode='42501'; end if;
 receipt:=jsonb_build_object('outcome',outcome,'lock_closed',lock_closed,'door_closed',door_closed);
 if command.state in ('confirmed','failed') and command.feedback=receipt then return command.state; end if;
 if command.state='expired' then return 'expired'; end if;
 if command.state<>'claimed' then raise sqlstate 'PT409' using message='Command is not awaiting feedback'; end if;
 if command.expires_at<=clock_timestamp() then
  next_state:='expired';
 elsif outcome='observed' and lock_closed=(command.desired_state='closed') and door_closed=lock_closed then
  next_state:='confirmed';
 else
  next_state:='failed';
 end if;
 update public.cabinet_commands set state=next_state,completed_at=clock_timestamp(),feedback=receipt where id=command.id;
 insert into public.cloud_audit(hospital_id,actor,action,target)
 values(command.hospital_id,command.requested_by,'device.command.'||next_state,command.id::text);
 return next_state;
end $$;

revoke all on function public.request_cabinet_command_v1(uuid,uuid,uuid,text,text,text) from public,anon;
grant execute on function public.request_cabinet_command_v1(uuid,uuid,uuid,text,text,text) to authenticated;
revoke all on function public.claim_cabinet_command_v1(uuid),public.finish_cabinet_command_v1(uuid,uuid,text,boolean,boolean) from public,authenticated;
grant execute on function public.claim_cabinet_command_v1(uuid),public.finish_cabinet_command_v1(uuid,uuid,text,boolean,boolean) to anon;

commit;
