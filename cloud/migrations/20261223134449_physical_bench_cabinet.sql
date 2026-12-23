begin;

-- Opt-in bindings are provisioned for individually supervised bench tasks.
create table private.physical_bench_bindings (
  task_id uuid primary key references public.care_tasks(id),
  device_id uuid not null references public.cabinet_devices(id),
  nurse_id uuid not null references auth.users(id),
  cabinet integer not null check (cabinet between 1 and 16),
  enabled boolean not null default false
);
create table private.physical_bench_commands (
  id uuid primary key,
  task_id uuid not null references private.physical_bench_bindings(task_id),
  device_id uuid not null references public.cabinet_devices(id),
  operator_id uuid not null references auth.users(id),
  cabinet integer not null check (cabinet between 1 and 16),
  state text not null default 'queued'
    check (state in ('queued','claimed','released','unconfirmed','not_attempted','expired')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp() + interval '25 seconds',
  claimed_at timestamptz
);
create unique index physical_bench_active_device on private.physical_bench_commands(device_id)
  where state in ('queued','claimed');
revoke all on private.physical_bench_bindings,private.physical_bench_commands from public,anon,authenticated;

create function private.bench_task_allowed(t public.care_tasks, d public.cabinet_devices, nurse uuid)
returns boolean language sql stable set search_path='' as $$
  select t.hospital_id=d.hospital_id and t.department_id=d.department_id
    and d.active and d.mode='physical' and nurse in (t.primary_user,t.backup_user)
    and private.assigned_care_nurse(t.hospital_id,t.department_id,nurse)
    and exists(select 1 from public.hospitals h where h.id=t.hospital_id and h.active
      and h.code like 'MM-BENCH-%')
$$;
revoke all on function private.bench_task_allowed(public.care_tasks,public.cabinet_devices,uuid) from public,anon,authenticated;

create function private.nurse_physical_bench(tid uuid, operation_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  nurse uuid:=auth.uid();
  binding private.physical_bench_bindings;
  task public.care_tasks;
  device public.cabinet_devices;
  command private.physical_bench_commands;
begin
  select * into binding from private.physical_bench_bindings where task_id=tid and enabled and nurse_id=nurse;
  if not found then
    if operation_id is null then return null; end if;
    raise exception 'Bench cabinet unavailable' using errcode='42501';
  end if;
  select * into task from public.care_tasks where id=tid for share;
  select * into device from public.cabinet_devices where id=binding.device_id for update;
  if not coalesce(private.bench_task_allowed(task,device,nurse),false) then
    if operation_id is null then return null; end if;
    raise exception 'Bench cabinet unavailable' using errcode='42501';
  end if;
  update private.physical_bench_commands set state='expired'
    where device_id=device.id and state in ('queued','claimed') and expires_at<=clock_timestamp();
  select * into command from private.physical_bench_commands where task_id=tid and operator_id=nurse
    order by created_at desc limit 1;

  if operation_id is not null and command.id is distinct from operation_id then
    if task.status<>'pending' or task.scheduled_at>clock_timestamp()
      or exists(select 1 from private.physical_bench_commands where task_id=tid and claimed_at is not null)
      or exists(select 1 from private.physical_bench_commands where device_id=device.id and state in ('queued','claimed')) then
      raise sqlstate 'PT409' using message='Bench task unavailable or physical inspection required';
    end if;
    insert into private.physical_bench_commands(id,task_id,device_id,operator_id,cabinet)
      values(operation_id,tid,device.id,nurse,binding.cabinet) returning * into command;
    insert into public.cloud_audit(hospital_id,actor,action,target)
      values(task.hospital_id,nurse,'device.bench.request',command.id::text);
  end if;
  return jsonb_build_object('device',device.label,'state',command.state,'claimed',command.claimed_at is not null,
    'available',task.status='pending' and task.scheduled_at<=clock_timestamp());
end $$;

create function private.physical_bench_controller(did uuid, command_id uuid, observed text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  device public.cabinet_devices;
  command private.physical_bench_commands;
  binding private.physical_bench_bindings;
  task public.care_tasks;
  token text := (coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb)->>'x-managemed-device-token';
begin
  if token is null or token !~ '^[0-9a-f]{64}$' or not exists(
    select 1 from private.cabinet_credentials c where c.device_id=did and c.source='cabinet'
      and c.expires_at>now() and c.credential_hash=extensions.digest(token,'sha256')) then
    raise exception 'Bench controller unavailable' using errcode='42501';
  end if;
  select d.* into device from public.cabinet_devices d join public.hospitals h on h.id=d.hospital_id
    where d.id=did and d.mode='physical' and d.active and h.active and h.code like 'MM-BENCH-%' for update of d;
  if not found then raise exception 'Bench controller unavailable' using errcode='42501'; end if;

  update private.physical_bench_commands set state='expired'
    where device_id=did and state in ('queued','claimed') and expires_at<=clock_timestamp();
  if command_id is not null then
    if observed is null or observed not in ('released','unconfirmed','not_attempted') then
      raise exception 'Invalid bench receipt' using errcode='22023';
    end if;
    select * into command from private.physical_bench_commands where id=command_id and device_id=did;
    if not found then raise exception 'Bench command unavailable' using errcode='42501'; end if;
    if command.state=observed or command.state='expired' then return to_jsonb(command.state); end if;
    if command.state<>'claimed' then raise sqlstate 'PT409' using message='Command not awaiting a receipt'; end if;
    update private.physical_bench_commands set state=observed where id=command_id;
    insert into public.cloud_audit(hospital_id,actor,action,target)
      values(device.hospital_id,command.operator_id,'device.bench.'||observed,command_id::text);
    return to_jsonb(observed);
  end if;

  select * into command from private.physical_bench_commands where device_id=did and state='queued';
  if not found then return null; end if;
  select * into binding from private.physical_bench_bindings where task_id=command.task_id;
  select * into task from public.care_tasks where id=command.task_id;
  if not binding.enabled or binding.device_id<>did or binding.cabinet<>command.cabinet
    or binding.nurse_id<>command.operator_id or task.status<>'pending'
    or not coalesce(private.bench_task_allowed(task,device,command.operator_id),false) then
    update private.physical_bench_commands set state='not_attempted' where id=command.id;
    return null;
  end if;
  if command.expires_at<=clock_timestamp()+interval '8 seconds' then return null; end if;
  update private.physical_bench_commands set state='claimed',claimed_at=clock_timestamp() where id=command.id;
  return jsonb_build_object('id',command.id,'cabinet',command.cabinet,'remaining_ms',
    floor(extract(epoch from command.expires_at-clock_timestamp())*1000));
end $$;

revoke all on function private.nurse_physical_bench(uuid,uuid) from public,anon,authenticated;
revoke all on function private.physical_bench_controller(uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.nurse_physical_bench(uuid,uuid) to authenticated;
grant execute on function private.physical_bench_controller(uuid,uuid,text) to anon;

create function public.nurse_physical_bench(tid uuid,operation_id uuid default null)
returns jsonb language sql security invoker set search_path=''
return private.nurse_physical_bench(tid,operation_id);
create function public.physical_bench_controller(did uuid,command_id uuid default null,observed text default null)
returns jsonb language sql security invoker set search_path=''
return private.physical_bench_controller(did,command_id,observed);
revoke all on function public.nurse_physical_bench(uuid,uuid) from public,anon,authenticated;
revoke all on function public.physical_bench_controller(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.nurse_physical_bench(uuid,uuid) to authenticated;
grant execute on function public.physical_bench_controller(uuid,uuid,text) to anon;

commit;
