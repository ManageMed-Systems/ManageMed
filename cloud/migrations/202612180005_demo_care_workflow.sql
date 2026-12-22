begin;

create table public.residents (
 id uuid primary key default gen_random_uuid(),
 hospital_id uuid not null,
 department_id uuid not null,
 display_name text not null check(length(btrim(display_name)) between 2 and 120),
 room_label text not null check(length(btrim(room_label)) between 1 and 40),
 unique(hospital_id,id),
 unique(hospital_id,department_id,id),
 foreign key(hospital_id,department_id) references public.departments(hospital_id,id)
);

create table public.care_orders (
 id uuid primary key default gen_random_uuid(),
 hospital_id uuid not null,
 department_id uuid not null,
 resident_id uuid not null,
 unique(hospital_id,department_id,id),
 foreign key(hospital_id,department_id,resident_id) references public.residents(hospital_id,department_id,id)
);

create table public.care_order_versions (
 id uuid primary key default gen_random_uuid(),
 hospital_id uuid not null,
 department_id uuid not null,
 order_id uuid not null,
 version integer not null check(version>0),
 medication_label text not null check(length(btrim(medication_label)) between 2 and 150),
 order_text text not null check(length(btrim(order_text)) between 2 and 300),
 reason text not null check(length(btrim(reason)) between 3 and 300),
 created_by uuid not null references auth.users,
 created_at timestamptz not null default now(),
 unique(hospital_id,department_id,order_id,id),
 unique(order_id,version),
 foreign key(hospital_id,department_id,order_id) references public.care_orders(hospital_id,department_id,id)
);

create table public.care_tasks (
 id uuid primary key default gen_random_uuid(),
 hospital_id uuid not null,
 department_id uuid not null,
 order_id uuid not null,
 version_id uuid not null,
 scheduled_at timestamptz not null,
 primary_user uuid not null,
 backup_user uuid,
 created_at timestamptz not null default now(),
 status text not null default 'pending' check(status in ('pending','review_required','recorded')),
 unique(hospital_id,department_id,id),
 unique(order_id,scheduled_at),
 check(backup_user is distinct from primary_user),
 foreign key(hospital_id,department_id,order_id,version_id) references public.care_order_versions(hospital_id,department_id,order_id,id),
 foreign key(hospital_id,primary_user) references public.memberships(hospital_id,user_id),
 foreign key(hospital_id,backup_user) references public.memberships(hospital_id,user_id)
);
create index care_tasks_scope_time on public.care_tasks(hospital_id,department_id,scheduled_at);

create table public.care_outcomes (
 task_id uuid primary key,
 hospital_id uuid not null,
 department_id uuid not null,
 operation_id uuid not null unique,
 outcome text not null check(outcome in ('administered','refused','missed','held')),
 notes text not null check(length(btrim(notes)) between 3 and 300),
 recorded_by uuid not null references auth.users,
 recorded_at timestamptz not null default now(),
 foreign key(hospital_id,department_id,task_id) references public.care_tasks(hospital_id,department_id,id)
);

alter table public.residents enable row level security;
alter table public.care_orders enable row level security;
alter table public.care_order_versions enable row level security;
alter table public.care_tasks enable row level security;
alter table public.care_outcomes enable row level security;
revoke all on public.residents,public.care_orders,public.care_order_versions,public.care_tasks,public.care_outcomes from public,anon,authenticated;
grant select on public.residents,public.care_orders,public.care_order_versions,public.care_tasks,public.care_outcomes to authenticated;
create policy residents_read on public.residents for select to authenticated using(private.can_view_department(hospital_id,department_id));
create policy care_orders_read on public.care_orders for select to authenticated using(private.can_view_department(hospital_id,department_id));
create policy versions_read on public.care_order_versions for select to authenticated using(private.can_view_department(hospital_id,department_id));
create policy tasks_read on public.care_tasks for select to authenticated using(
 private.can_view_department(hospital_id,department_id)
 and (private.member_role(hospital_id) in ('manager','hospital_admin') or auth.uid() in (primary_user,backup_user)));
create policy outcomes_read on public.care_outcomes for select to authenticated using(
 exists(select 1 from public.care_tasks t where t.id=task_id and t.hospital_id=care_outcomes.hospital_id));

create function public.add_demo_resident(hid uuid,did uuid,resident_name text,room text) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid;
begin
 if private.member_role(hid) is distinct from 'manager' then raise exception 'Manager required' using errcode='42501'; end if;
 insert into public.residents(hospital_id,department_id,display_name,room_label) values(hid,did,btrim(resident_name),btrim(room)) returning id into rid;
 insert into public.cloud_audit(hospital_id,actor,action,target) values(hid,auth.uid(),'resident.demo_create',rid::text);
 return rid;
end $$;

create function public.save_demo_order_version(hid uuid,rid uuid,existing_order uuid,medication text,instructions text,change_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare person public.residents; oid uuid; vid uuid; next_version integer;
begin
 if private.member_role(hid) is distinct from 'manager' then raise exception 'Manager required' using errcode='42501'; end if;
 select r.* into person from public.residents r where r.id=rid and r.hospital_id=hid;
 if not found then raise exception 'Resident unavailable' using errcode='42501'; end if;
 if existing_order is null then
  insert into public.care_orders(hospital_id,department_id,resident_id) values(hid,person.department_id,rid) returning id into oid;
 else
  select id into oid from public.care_orders where id=existing_order and hospital_id=hid and resident_id=rid for update;
  if not found then raise exception 'Order unavailable' using errcode='42501'; end if;
 end if;
 select coalesce(max(version),0)+1 into next_version from public.care_order_versions where order_id=oid;
 insert into public.care_order_versions(hospital_id,department_id,order_id,version,medication_label,order_text,reason,created_by)
 values(hid,person.department_id,oid,next_version,btrim(medication),btrim(instructions),btrim(change_reason),auth.uid()) returning id into vid;
 update public.care_tasks set status='review_required' where order_id=oid and status='pending';
 insert into public.cloud_audit(hospital_id,actor,action,target) values(hid,auth.uid(),'order.demo_version',vid::text);
 return oid;
end $$;

create function private.assigned_care_nurse(hid uuid,did uuid,staff uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.memberships m join public.department_assignments a using(hospital_id,user_id)
 where m.hospital_id=hid and a.department_id=did and m.user_id=staff and m.active and m.role='nurse')
$$;
revoke all on function private.assigned_care_nurse(uuid,uuid,uuid) from public,anon,authenticated;

create function public.schedule_demo_care_task(hid uuid,oid uuid,when_at timestamptz,primary_staff uuid,backup_staff uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare ord public.care_orders; prior public.care_tasks; vid uuid; tid uuid;
begin
 if private.member_role(hid) is distinct from 'manager' then raise exception 'Manager required' using errcode='42501'; end if;
 if when_at is null or not isfinite(when_at) then raise exception 'Provide a valid scheduled time' using errcode='22023'; end if;
 select * into ord from public.care_orders where id=oid and hospital_id=hid for update;
 if not found then raise exception 'Order unavailable' using errcode='42501'; end if;
 if not private.assigned_care_nurse(hid,ord.department_id,primary_staff)
  or (backup_staff is not null and not private.assigned_care_nurse(hid,ord.department_id,backup_staff))
  or primary_staff is not distinct from backup_staff then
  raise exception 'Assign distinct active nurses from this department' using errcode='22023';
 end if;
 select id into strict vid from public.care_order_versions where order_id=oid order by version desc limit 1;
 select * into prior from public.care_tasks where order_id=oid and scheduled_at=when_at for update;
 if found then
  if prior.status='review_required' then
   update public.care_tasks set version_id=vid,primary_user=primary_staff,backup_user=backup_staff,status='pending' where id=prior.id;
   tid:=prior.id;
  elsif prior.version_id=vid and prior.primary_user=primary_staff and prior.backup_user is not distinct from backup_staff then
   return prior.id;
  else
   raise sqlstate 'PT409' using message='A task already exists at this time';
  end if;
 else
  insert into public.care_tasks(hospital_id,department_id,order_id,version_id,scheduled_at,primary_user,backup_user)
  values(hid,ord.department_id,oid,vid,when_at,primary_staff,backup_staff) returning id into tid;
 end if;
 insert into public.cloud_audit(hospital_id,actor,action,target) values(hid,auth.uid(),'care_task.demo_schedule',tid::text);
 return tid;
end $$;

create function public.record_demo_care_outcome(hid uuid,tid uuid,op uuid,result text,details text)
returns uuid language plpgsql security definer set search_path='' as $$
declare task public.care_tasks; prior public.care_outcomes;
begin
 if private.member_role(hid) is distinct from 'nurse' then raise exception 'Nurse required' using errcode='42501'; end if;
 select * into task from public.care_tasks where id=tid and hospital_id=hid for update;
 if not found or (auth.uid() is distinct from task.primary_user and auth.uid() is distinct from task.backup_user)
 or not private.assigned_care_nurse(hid,task.department_id,auth.uid()) then
  raise exception 'Task unavailable' using errcode='42501';
 end if;
 select * into prior from public.care_outcomes where task_id=tid;
 if found then
  if prior.operation_id=op and prior.recorded_by=auth.uid() and prior.outcome=result and prior.notes=btrim(details) then return tid; end if;
  raise sqlstate 'PT409' using message='Outcome already recorded';
 end if;
 if task.status<>'pending' or task.scheduled_at>clock_timestamp() then
  raise sqlstate 'PT409' using message='Task is not ready to record';
 end if;
 insert into public.care_outcomes(task_id,hospital_id,department_id,operation_id,outcome,notes,recorded_by)
 values(tid,hid,task.department_id,op,result,btrim(details),auth.uid());
 update public.care_tasks set status='recorded' where id=tid;
 insert into public.cloud_audit(hospital_id,actor,action,target) values(hid,auth.uid(),'care_task.demo_outcome',tid::text);
 return tid;
end $$;

revoke all on function public.add_demo_resident(uuid,uuid,text,text),public.save_demo_order_version(uuid,uuid,uuid,text,text,text),public.schedule_demo_care_task(uuid,uuid,timestamptz,uuid,uuid),public.record_demo_care_outcome(uuid,uuid,uuid,text,text) from public,anon;
grant execute on function public.add_demo_resident(uuid,uuid,text,text),public.save_demo_order_version(uuid,uuid,uuid,text,text,text),public.schedule_demo_care_task(uuid,uuid,timestamptz,uuid,uuid),public.record_demo_care_outcome(uuid,uuid,uuid,text,text) to authenticated;

create function public.list_demo_care_staff(hid uuid) returns table(department_id uuid,user_id uuid)
language sql stable security definer set search_path='' as $$
 select a.department_id,a.user_id from public.department_assignments a
 join public.memberships m using(hospital_id,user_id)
 where a.hospital_id=hid and private.member_role(hid)='manager' and m.active and m.role='nurse'
$$;
revoke all on function public.list_demo_care_staff(uuid) from public,anon;
grant execute on function public.list_demo_care_staff(uuid) to authenticated;

commit;
