begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('20000000-0000-4000-8000-000000000001','stock-manager@managemed.example',now()),
 ('20000000-0000-4000-8000-000000000002','stock-nurse@managemed.example',now());
insert into public.hospitals(id,name,code) values
 ('20000000-0000-4000-9000-000000000001','Stock test A','STOCK-TEST-A'),
 ('20000000-0000-4000-9000-000000000002','Stock test B','STOCK-TEST-B');
insert into public.departments(id,hospital_id,name) values
 ('20000000-0000-4010-9000-000000000001','20000000-0000-4000-9000-000000000001','Ward A'),
 ('20000000-0000-4010-9000-000000000002','20000000-0000-4000-9000-000000000002','Ward B');
insert into public.memberships(hospital_id,user_id,role) values
 ('20000000-0000-4000-9000-000000000001','20000000-0000-4000-8000-000000000001','manager'),
 ('20000000-0000-4000-9000-000000000001','20000000-0000-4000-8000-000000000002','nurse');
insert into public.department_assignments values
 ('20000000-0000-4000-9000-000000000001','20000000-0000-4010-9000-000000000001','20000000-0000-4000-8000-000000000002');
set local role authenticated;
do $$
declare a constant uuid:='20000000-0000-4000-9000-000000000001';
 b constant uuid:='20000000-0000-4000-9000-000000000002';
 ward constant uuid:='20000000-0000-4010-9000-000000000001';
 op constant uuid:='20000000-0000-4020-9000-000000000001';
 item uuid; alert uuid;
begin
 perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
 if exists(select 1 from public.departments where hospital_id=b) then raise exception 'Cross-tenant read'; end if;
 item:=public.add_stock_item(a,ward,'DEMO','Demo item','units',4);
 if public.adjust_stock(a,item,op,6,'Opening test stock')<>6 then raise exception 'Wrong stock balance'; end if;
 perform public.adjust_stock(a,item,op,6,'Opening test stock');
 if (select count(*) from public.inventory_transactions where inventory_id=item)<>1 or
    (select quantity from public.inventory where id=item)<>6 then raise exception 'Duplicate adjustment'; end if;
 begin
   perform public.adjust_stock(a,item,gen_random_uuid(),-7,'Test underflow');
   raise exception 'Negative stock allowed';
 exception when raise_exception then
   if sqlerrm<>'Adjustment exceeds stock limits' then raise; end if;
 end;
 perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',true);
 if not exists(select 1 from public.inventory where id=item) then raise exception 'Assigned nurse cannot see inventory'; end if;
 begin
   perform public.adjust_stock(a,item,gen_random_uuid(),1,'Test nurse adjustment');
   raise exception 'Nurse adjusted stock';
 exception when insufficient_privilege then null;
 end;
 alert:=public.report_issue(a,ward,'Synthetic stock issue','normal');
 perform set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',true);
 perform public.update_operational_alert(a,alert,'acknowledged');
 perform public.update_operational_alert(a,alert,'resolved');
 if not exists(select 1 from public.operational_alerts where id=alert and status='resolved') then raise exception 'Alert not resolved'; end if;
end $$;
select 'inventory assertions passed' as result;
rollback;
