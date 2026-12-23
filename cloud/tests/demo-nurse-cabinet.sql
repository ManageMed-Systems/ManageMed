-- Rollback-only check for the deployed demo tenant, seeded by cloud/demo/nurse.sql.
begin;

select set_config('request.jwt.claim.sub',
  (select id::text from auth.users where email='nurse-preview@managemed.example'),true);
set local role authenticated;

do $$
declare
  hospital uuid := 'a3dd1000-0000-4000-8000-000000000001';
  cabinet uuid := 'a3dd1000-0000-4000-8000-000000001001';
  operation uuid := gen_random_uuid();
  outcome_count integer;
  transaction_count integer;
begin
  select count(*) into outcome_count from public.care_outcomes;
  select count(*) into transaction_count from public.inventory_transactions;

  if public.open_demo_nurse_cabinet(hospital,cabinet,operation) is distinct from operation
    or public.open_demo_nurse_cabinet(hospital,cabinet,operation) is distinct from operation then
    raise exception 'Simulation request or retry failed';
  end if;
  if (select count(*) from public.cabinet_commands where id=operation and state='confirmed'
      and feedback @> '{"simulated":true}'::jsonb)<>1 then
    raise exception 'Confirmed simulated command was not visible';
  end if;

  begin
    perform public.open_demo_nurse_cabinet(gen_random_uuid(),cabinet,gen_random_uuid());
    raise exception 'A different hospital was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.request_cabinet_command_v1(hospital,cabinet,gen_random_uuid(),'DEMO','open','Unexpected admin action');
    raise exception 'Nurse acquired administrator device permission';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from public.care_outcomes)<>outcome_count
    or (select count(*) from public.inventory_transactions)<>transaction_count then
    raise exception 'Simulation changed medication or inventory';
  end if;
end $$;

select 'demo nurse cabinet assertions passed' as result;
rollback;
