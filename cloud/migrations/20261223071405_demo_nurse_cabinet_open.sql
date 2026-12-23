begin;

-- Only the isolated nurse preview tenant receives server-simulated door state.
create function private.open_demo_nurse_cabinet(hid uuid, did uuid, operation_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  nurse uuid := auth.uid();
  device public.cabinet_devices;
  prior public.cabinet_commands;
  opened_at timestamptz;
begin
  if nurse is null or private.member_role(hid) is distinct from 'nurse'
    or not exists (select 1 from public.hospitals h where h.id=hid and h.code='MM-NURSE-DEMO')
    or operation_id is null then
    raise exception 'Demo nurse cabinet unavailable' using errcode='42501';
  end if;

  device:=private.lock_virtual_cabinet(did);
  if device.hospital_id is distinct from hid
    or not private.assigned_care_nurse(hid,device.department_id,nurse) then
    raise exception 'Demo nurse cabinet unavailable' using errcode='42501';
  end if;

  select * into prior from public.cabinet_commands where id=operation_id;
  if found then
    if prior.hospital_id=hid and prior.device_id=did and prior.requested_by=nurse
      and prior.feedback @> '{"simulated":true}'::jsonb then return prior.id; end if;
    raise sqlstate 'PT409' using message='Operation ID already used';
  end if;

  opened_at:=clock_timestamp();
  update public.cabinet_commands set state='expired',completed_at=opened_at
  where device_id=did and state in ('queued','claimed') and expires_at<=opened_at;
  if exists(select 1 from public.cabinet_commands where device_id=did and state in ('queued','claimed')) then
    raise sqlstate 'PT409' using message='Device has an unresolved command';
  end if;

  insert into public.cabinet_commands
    (id,hospital_id,device_id,compartment,desired_state,reason,requested_by,state,created_at,claimed_at,completed_at,feedback)
  values
    (operation_id,hid,did,'DEMO','open','Nurse workspace simulation',nurse,'confirmed',opened_at,opened_at,opened_at,
      '{"simulated":true,"door_closed":false,"lock_closed":false}'::jsonb);
  insert into public.cloud_audit(hospital_id,actor,action,target)
    values(hid,nurse,'device.command.demo_open',operation_id::text);
  return operation_id;
end $$;

revoke all on function private.open_demo_nurse_cabinet(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.open_demo_nurse_cabinet(uuid,uuid,uuid) to authenticated;

-- The compiled SQL body resolves the private function without exposing its schema.
create function public.open_demo_nurse_cabinet(hid uuid,did uuid,operation_id uuid)
returns uuid language sql security invoker set search_path=''
return private.open_demo_nurse_cabinet(hid,did,operation_id);

revoke all on function public.open_demo_nurse_cabinet(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.open_demo_nurse_cabinet(uuid,uuid,uuid) to authenticated;

create policy cabinet_commands_demo_nurse_read on public.cabinet_commands for select to authenticated
using (
  requested_by=(select auth.uid())
  and private.member_role(hospital_id)='nurse'
  and feedback @> '{"simulated":true}'::jsonb
  and exists(select 1 from public.cabinet_devices d where d.id=device_id and d.hospital_id=cabinet_commands.hospital_id)
);

commit;
