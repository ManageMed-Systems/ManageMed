begin;

create table public.departments (
 id uuid primary key default gen_random_uuid(),
 hospital_id uuid not null references public.hospitals,
 name text not null check (length(btrim(name)) between 2 and 100),
 unique(hospital_id,id),
 unique(hospital_id,name)
);

create table public.department_assignments (
 hospital_id uuid not null,
 department_id uuid not null,
 user_id uuid not null,
 primary key (hospital_id,department_id,user_id),
 foreign key (hospital_id,department_id) references public.departments(hospital_id,id),
 foreign key (hospital_id,user_id) references public.memberships(hospital_id,user_id)
);

create table public.inventory (
 id uuid primary key default gen_random_uuid(),
 hospital_id uuid not null,
 department_id uuid not null,
 code text not null check (length(btrim(code)) between 1 and 40),
 name text not null check (length(btrim(name)) between 2 and 150),
 unit text not null check (length(btrim(unit)) between 1 and 30),
 quantity integer not null default 0 check(quantity>=0),
 threshold integer not null check(threshold>=0),
 unique(hospital_id,id),
 unique(hospital_id,department_id,code),
 foreign key (hospital_id,department_id) references public.departments(hospital_id,id)
);

create table public.inventory_transactions (
 id uuid primary key,
 hospital_id uuid not null,
 inventory_id uuid not null,
 actor_id uuid not null references auth.users,
 delta integer not null check(delta<>0),
 balance integer not null check(balance>=0),
 reason text not null check(length(btrim(reason)) between 3 and 300),
 created_at timestamptz not null default now(),
 foreign key (hospital_id,inventory_id) references public.inventory(hospital_id,id)
);
create index inventory_transactions_hospital_time on public.inventory_transactions(hospital_id,created_at desc);

create table public.operational_alerts (
 id uuid primary key default gen_random_uuid(),
 hospital_id uuid not null,
 department_id uuid not null,
 reported_by uuid not null references auth.users,
 description text not null check(length(btrim(description)) between 5 and 500),
 severity text not null check(severity in ('normal','high')),
 status text not null default 'open' check(status in ('open','acknowledged','resolved')),
 created_at timestamptz not null default now(),
 foreign key (hospital_id,department_id) references public.departments(hospital_id,id)
);
create index operational_alerts_hospital_time on public.operational_alerts(hospital_id,created_at desc);

create function private.can_view_department(hid uuid,did uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(private.member_role(hid) in ('manager','hospital_admin')
 or (private.member_role(hid)='nurse' and exists (
  select 1 from public.department_assignments where hospital_id=hid and department_id=did and user_id=auth.uid()
 )),false)
$$;

alter table public.departments enable row level security;
alter table public.department_assignments enable row level security;
alter table public.inventory enable row level security;
alter table public.inventory_transactions enable row level security;
alter table public.operational_alerts enable row level security;
revoke all on public.departments,public.department_assignments,public.inventory,public.inventory_transactions,public.operational_alerts from public,anon,authenticated;
grant select on public.departments,public.department_assignments,public.inventory,public.inventory_transactions,public.operational_alerts to authenticated;
create policy department_read on public.departments for select to authenticated using (private.can_view_department(hospital_id,id));
create policy assignment_read on public.department_assignments for select to authenticated using (
 private.member_role(hospital_id)='hospital_admin' or (user_id=auth.uid() and private.member_role(hospital_id) is not null));
create policy inventory_read on public.inventory for select to authenticated using (private.can_view_department(hospital_id,department_id));
create policy transaction_read on public.inventory_transactions for select to authenticated using (
 private.member_role(hospital_id) in ('manager','hospital_admin')
 or (actor_id=auth.uid() and exists(select 1 from public.inventory i where i.id=inventory_id and i.hospital_id=inventory_transactions.hospital_id)));
create policy alert_read on public.operational_alerts for select to authenticated using (
 private.member_role(hospital_id) in ('manager','hospital_admin')
 or (reported_by=auth.uid() and private.can_view_department(hospital_id,department_id)));

create function public.add_department(hid uuid, department_name text) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 if private.member_role(hid) is distinct from 'hospital_admin' then raise exception 'Hospital administrator required' using errcode='42501'; end if;
 insert into public.departments(hospital_id,name) values(hid,btrim(department_name)) returning id into result;
 insert into public.cloud_audit(hospital_id,actor,action,target) values(hid,auth.uid(),'department.create',result::text);
 return result;
end $$;

create function public.set_department_assignment(hid uuid,did uuid, staff_id uuid, assigned boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if private.member_role(hid) is distinct from 'hospital_admin' then raise exception 'Hospital administrator required' using errcode='42501'; end if;
 if assigned is null then raise exception 'Assignment action required'; end if;
 if assigned then
  insert into public.department_assignments values(hid,did,staff_id) on conflict do nothing;
 else
  delete from public.department_assignments where hospital_id=hid and department_id=did and user_id=staff_id;
 end if;
 if found then insert into public.cloud_audit(hospital_id,actor,action,target)
 values(hid,auth.uid(),case when assigned then 'department.assign' else 'department.unassign' end,did::text||':'||staff_id::text); end if;
end $$;

create function public.add_stock_item(hid uuid,did uuid,item_code text,item_name text,item_unit text,minimum_stock integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 if private.member_role(hid) is distinct from 'manager' then raise exception 'Manager required' using errcode='42501'; end if;
 insert into public.inventory(hospital_id,department_id,code,name,unit,threshold)
 values(hid,did,upper(btrim(item_code)),btrim(item_name),btrim(item_unit),minimum_stock) returning id into result;
 insert into public.cloud_audit(hospital_id,actor,action,target) values(hid,auth.uid(),'inventory.create',result::text);
 return result;
end $$;

create function public.adjust_stock(hid uuid,item_id uuid,operation_id uuid,amount integer,adjustment_reason text) returns integer
language plpgsql security definer set search_path='' as $$
declare current_stock integer; next_stock bigint; previous public.inventory_transactions;
begin
 if private.member_role(hid) is distinct from 'manager' then raise exception 'Manager required' using errcode='42501'; end if;
 if amount is null or amount=0 or operation_id is null or adjustment_reason is null or length(btrim(adjustment_reason)) not between 3 and 300 then
  raise exception 'Provide a nonzero quantity and a reason (3–300 characters)';
 end if;
 select quantity into current_stock from public.inventory where hospital_id=hid and id=item_id for update;
 if not found then raise exception 'Inventory item unavailable'; end if;
 select * into previous from public.inventory_transactions where id=operation_id;
 if found then
  if previous.hospital_id=hid and previous.inventory_id=item_id and previous.actor_id=auth.uid()
   and previous.delta=amount and previous.reason=btrim(adjustment_reason) then return previous.balance; end if;
  raise exception 'Operation ID already used';
 end if;
 next_stock:=current_stock::bigint+amount;
 if next_stock<0 or next_stock>2147483647 then raise exception 'Adjustment exceeds stock limits'; end if;
 insert into public.inventory_transactions(id,hospital_id,inventory_id,actor_id,delta,balance,reason)
 values(operation_id,hid,item_id,auth.uid(),amount,next_stock::integer,btrim(adjustment_reason));
 update public.inventory set quantity=next_stock::integer where hospital_id=hid and id=item_id;
 insert into public.cloud_audit(hospital_id,actor,action,target) values(hid,auth.uid(),'inventory.adjust',operation_id::text);
 return next_stock::integer;
end $$;

create function public.report_issue(hid uuid,did uuid,details text,priority text) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 if not private.can_view_department(hid,did) then raise exception 'Department unavailable' using errcode='42501'; end if;
 insert into public.operational_alerts(hospital_id,department_id,reported_by,description,severity)
 values(hid,did,auth.uid(),btrim(details),priority) returning id into result;
 insert into public.cloud_audit(hospital_id,actor,action,target) values(hid,auth.uid(),'alert.report',result::text);
 return result;
end $$;

create function public.update_operational_alert(hid uuid,alert_id uuid,new_status text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if private.member_role(hid) is distinct from 'manager' then raise exception 'Manager required' using errcode='42501'; end if;
 if new_status is null or new_status not in ('acknowledged','resolved') then raise exception 'Invalid alert status'; end if;
 update public.operational_alerts set status=new_status where hospital_id=hid and id=alert_id
 and (status='open' or (status='acknowledged' and new_status='resolved'));
 if not found then raise exception 'Alert unavailable for transition'; end if;
 insert into public.cloud_audit(hospital_id,actor,action,target) values(hid,auth.uid(),'alert.'||new_status,alert_id::text);
end $$;

revoke all on function public.add_department(uuid,text),public.set_department_assignment(uuid,uuid,uuid,boolean),public.add_stock_item(uuid,uuid,text,text,text,integer),public.adjust_stock(uuid,uuid,uuid,integer,text),public.report_issue(uuid,uuid,text,text),public.update_operational_alert(uuid,uuid,text) from public,anon;
grant execute on function public.add_department(uuid,text),public.set_department_assignment(uuid,uuid,uuid,boolean),public.add_stock_item(uuid,uuid,text,text,text,integer),public.adjust_stock(uuid,uuid,uuid,integer,text),public.report_issue(uuid,uuid,text,text),public.update_operational_alert(uuid,uuid,text) to authenticated;
commit;
