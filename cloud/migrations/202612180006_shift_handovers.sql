begin;
create table public.shift_handovers (
 id uuid primary key,
 hospital_id uuid not null,
 department_id uuid not null,
 author_id uuid not null references auth.users,
 note text not null check(length(btrim(note)) between 5 and 1000),
 created_at timestamptz not null default now(),
 foreign key(hospital_id,department_id) references public.departments(hospital_id,id)
);
create index shift_handovers_scope_time on public.shift_handovers(hospital_id,department_id,created_at desc);
alter table public.shift_handovers enable row level security;
revoke all on public.shift_handovers from public,anon,authenticated;
grant select on public.shift_handovers to authenticated;
create policy shift_handover_read on public.shift_handovers for select to authenticated
 using(private.can_view_department(hospital_id,department_id));
create function public.post_demo_handover(hid uuid,did uuid,operation_id uuid,details text) returns uuid
language plpgsql security definer set search_path='' as $$
declare previous public.shift_handovers;
begin
 if private.member_role(hid) not in ('nurse','manager') or private.member_role(hid) is null
  or not private.can_view_department(hid,did)
 then raise exception 'Department unavailable' using errcode='42501'; end if;
 insert into public.shift_handovers(id,hospital_id,department_id,author_id,note)
 values(operation_id,hid,did,auth.uid(),btrim(details)) on conflict(id) do nothing;
 if found then
  insert into public.cloud_audit(hospital_id,actor,action,target)
  values(hid,auth.uid(),'handover.demo_post',operation_id::text);
  return operation_id;
 end if;
 select * into previous from public.shift_handovers where id=operation_id;
 if previous.hospital_id=hid and previous.department_id=did and previous.author_id=auth.uid()
  and previous.note=btrim(details) then return operation_id; end if;
 raise sqlstate 'PT409' using message='Operation ID already used';
end $$;
revoke all on function public.post_demo_handover(uuid,uuid,uuid,text) from public,anon;
grant execute on function public.post_demo_handover(uuid,uuid,uuid,text) to authenticated;
commit;
