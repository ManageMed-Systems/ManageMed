begin;
create schema if not exists private;
create extension if not exists pgcrypto with schema extensions;

create table public.hospitals (
 id uuid primary key default gen_random_uuid(),
 name text not null check (length(btrim(name)) between 2 and 150),
 code text not null unique,
 active boolean not null default true
);
create table public.memberships (
 hospital_id uuid not null references public.hospitals,
 user_id uuid not null references auth.users,
 role text not null check (role in ('nurse','manager','hospital_admin')),
 active boolean not null default true,
 primary key (hospital_id,user_id)
);
create table private.platform_admins (user_id uuid primary key references auth.users);
create table public.hospital_applications (
 id uuid primary key default gen_random_uuid(),
 applicant uuid not null references auth.users,
 name text not null check (length(btrim(name)) between 2 and 150),
 contact_email text not null,
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 submitted_at timestamptz not null default now(),
 hospital_id uuid references public.hospitals
);
create unique index one_pending_application on public.hospital_applications(applicant) where status='pending';
create table private.invitations (
 token_hash bytea primary key,
 hospital_id uuid not null references public.hospitals,
 email text not null,
 role text not null check (role in ('nurse','manager','hospital_admin')),
 expires_at timestamptz not null default now()+interval '48 hours',
 accepted_at timestamptz
);
create table public.cloud_audit (
 id bigint generated always as identity primary key,
 hospital_id uuid references public.hospitals,
 actor uuid not null references auth.users,
 action text not null,
 target text not null,
 created_at timestamptz not null default now()
);

create function private.platform_admin() returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from private.platform_admins where user_id=auth.uid()) $$;
create function private.member_role(target uuid) returns text language sql stable security definer set search_path=''
as $$
 select m.role from public.memberships m join public.hospitals h on h.id=m.hospital_id
 where m.user_id=auth.uid() and m.hospital_id=target and m.active and h.active
$$;
create function private.verified_email() returns text language sql stable security definer set search_path=''
as $$ select lower(email) from auth.users where id=auth.uid() and email_confirmed_at is not null $$;

alter table public.hospitals enable row level security;
alter table public.memberships enable row level security;
alter table public.hospital_applications enable row level security;
alter table public.cloud_audit enable row level security;
alter table private.invitations enable row level security;
alter table private.platform_admins enable row level security;

revoke all on public.hospitals,public.memberships,public.hospital_applications,public.cloud_audit from public,anon,authenticated;
grant select on public.hospitals,public.memberships,public.hospital_applications,public.cloud_audit to authenticated;
create policy hospital_read on public.hospitals for select to authenticated using (private.member_role(id) is not null);
create policy membership_read on public.memberships for select to authenticated
 using (private.member_role(hospital_id) is not null and (user_id=auth.uid() or private.member_role(hospital_id)='hospital_admin'));
create policy application_read on public.hospital_applications for select to authenticated
 using (applicant=auth.uid() or private.platform_admin());
create policy audit_read on public.cloud_audit for select to authenticated
 using (private.member_role(hospital_id)='hospital_admin' or (hospital_id is null and private.platform_admin()));

create function public.is_platform_admin() returns boolean language sql stable security definer set search_path=''
as $$ select private.platform_admin() $$;

create function public.apply_for_hospital(organization_name text) returns uuid language plpgsql security definer set search_path=''
as $$
declare verified_address text := private.verified_email(); result uuid;
begin
 if verified_address is null then raise exception 'Verified email required' using errcode='42501'; end if;
 insert into public.hospital_applications(applicant,name,contact_email)
 values(auth.uid(),btrim(organization_name),verified_address) returning id into result;
 insert into public.cloud_audit(actor,action,target) values(auth.uid(),'application.submit',result::text);
 return result;
end $$;

create function public.review_hospital(application_id uuid, approve boolean) returns uuid language plpgsql security definer set search_path=''
as $$
declare req public.hospital_applications; hospital uuid;
begin
 if not private.platform_admin() then raise exception 'Platform administrator required' using errcode='42501'; end if;
 if approve is null then raise exception 'Decision required'; end if;
 select * into req from public.hospital_applications where id=application_id and status='pending' for update;
 if not found then raise exception 'Pending application unavailable'; end if;
 if approve then
   if not exists(select 1 from auth.users where id=req.applicant and lower(email)=req.contact_email and email_confirmed_at is not null) then
     raise exception 'Applicant must verify their current contact email';
   end if;
   insert into public.hospitals(name,code) values(req.name,'MM-'||upper(replace(gen_random_uuid()::text,'-',''))) returning id into hospital;
   insert into public.memberships(hospital_id,user_id,role) values(hospital,req.applicant,'hospital_admin');
 end if;
 update public.hospital_applications set status=case when approve then 'approved' else 'rejected' end,hospital_id=hospital where id=application_id;
 insert into public.cloud_audit(actor,action,target) values(auth.uid(),case when approve then 'application.approve' else 'application.reject' end,application_id::text);
 return hospital;
end $$;

create function public.create_staff_invite(target_hospital uuid, target_email text, assigned_role text)
returns text language plpgsql security definer set search_path=''
as $$
declare token text;
begin
 if private.member_role(target_hospital) is distinct from 'hospital_admin' then raise exception 'Hospital administrator required' using errcode='42501'; end if;
 if target_email is null or length(target_email)>254 or target_email !~ '^[^[:space:]@]+@[^[:space:]@]+$' then raise exception 'Enter a work email'; end if;
 token := encode(extensions.gen_random_bytes(32),'hex');
 insert into private.invitations(token_hash,hospital_id,email,role)
 values(extensions.digest(token,'sha256'),target_hospital,lower(btrim(target_email)),assigned_role);
 insert into public.cloud_audit(hospital_id,actor,action,target) values(target_hospital,auth.uid(),'invitation.create',lower(btrim(target_email)));
 return token;
end $$;

create function public.accept_staff_invite(invite_token text) returns uuid language plpgsql security definer set search_path=''
as $$
declare inv private.invitations; verified_address text := private.verified_email();
begin
 if verified_address is null or invite_token is null or invite_token !~ '^[0-9a-f]{64}$' then raise exception 'Invitation unavailable' using errcode='42501'; end if;
 select * into inv from private.invitations where token_hash=extensions.digest(invite_token,'sha256')
 and invitations.email=verified_address and accepted_at is null and expires_at>now()
 and exists(select 1 from public.hospitals h where h.id=invitations.hospital_id and h.active) for update;
 if not found then raise exception 'Invitation unavailable' using errcode='42501'; end if;
 insert into public.memberships(hospital_id,user_id,role) values(inv.hospital_id,auth.uid(),inv.role)
 on conflict (hospital_id,user_id) do nothing;
 if not found then raise exception 'An existing membership must be managed by the hospital administrator'; end if;
 update private.invitations set accepted_at=now() where token_hash=inv.token_hash;
 insert into public.cloud_audit(hospital_id,actor,action,target) values(inv.hospital_id,auth.uid(),'invitation.accept',auth.uid()::text);
 return inv.hospital_id;
end $$;

create function public.deactivate_member(target_hospital uuid,target_user uuid) returns void language plpgsql security definer set search_path=''
as $$
begin
 if private.member_role(target_hospital) is distinct from 'hospital_admin' or auth.uid()=target_user then
  raise exception 'Not authorized' using errcode='42501';
 end if;
 update public.memberships set active=false where hospital_id=target_hospital and user_id=target_user and active;
 if found then insert into public.cloud_audit(hospital_id,actor,action,target) values(target_hospital,auth.uid(),'membership.deactivate',target_user::text); end if;
end $$;

revoke all on function public.is_platform_admin(),public.apply_for_hospital(text),public.review_hospital(uuid,boolean),public.create_staff_invite(uuid,text,text),public.accept_staff_invite(text),public.deactivate_member(uuid,uuid) from public,anon;
grant execute on function public.is_platform_admin(),public.apply_for_hospital(text),public.review_hospital(uuid,boolean),public.create_staff_invite(uuid,text,text),public.accept_staff_invite(text),public.deactivate_member(uuid,uuid) to authenticated;
commit;
