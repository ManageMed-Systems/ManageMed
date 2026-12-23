-- Staging-only synthetic fixture. Provision the dedicated Auth account first.
-- Reapplying adds missing fixture rows without resetting existing demo activity.
begin;

do $$
declare
  nurse uuid;
  demo_hospital constant uuid := 'a3dd1000-0000-4000-8000-000000000001';
  ward_a constant uuid := 'a3dd1000-0000-4000-8000-000000000002';
  ward_b constant uuid := 'a3dd1000-0000-4000-8000-000000000003';
  prefix constant text := 'a3dd1000-0000-4000-8000-';
  anchor constant timestamptz := date_trunc('minute', now());
begin
  select id into strict nurse from auth.users
    where email = 'nurse-preview@managemed.example' and email_confirmed_at is not null;

  if exists (select 1 from public.memberships where user_id = nurse and (hospital_id <> demo_hospital or role <> 'nurse'))
    or exists (select 1 from private.platform_admins where user_id = nurse) then
    raise exception 'Demo account already has unrelated privileges';
  end if;

  insert into public.hospitals (id, name, code)
  values (demo_hospital, '海棠护理中心', 'MM-NURSE-DEMO')
  on conflict (id) do nothing;

  if not exists (select 1 from public.hospitals where id = demo_hospital and code = 'MM-NURSE-DEMO') then
    raise exception 'Demo hospital identity mismatch';
  end if;

  insert into public.memberships (hospital_id, user_id, role)
  values (demo_hospital, nurse, 'nurse')
  on conflict (hospital_id, user_id) do nothing;

  insert into public.departments (id, hospital_id, name)
  values (ward_a, demo_hospital, '护理一区'), (ward_b, demo_hospital, '康复二区')
  on conflict (id) do nothing;

  insert into public.department_assignments (hospital_id, department_id, user_id)
  values (demo_hospital, ward_a, nurse), (demo_hospital, ward_b, nurse)
  on conflict do nothing;

  insert into public.residents (id, hospital_id, department_id, display_name, room_label)
  select (prefix || lpad((100+n)::text,12,'0'))::uuid, demo_hospital,
    case when n <= 4 then ward_a else ward_b end, display_name, room
  from (values (1,'郑文岚','A-101'),(2,'顾明远','A-102'),(3,'沈嘉禾','A-103'),
    (4,'何秋实','A-105'),(5,'陆晓晴','B-201'),(6,'蒋云帆','B-202')) as seed(n,display_name,room)
  on conflict (id) do nothing;

  insert into public.care_orders (id, hospital_id, department_id, resident_id)
  select (prefix || lpad((200+n)::text,12,'0'))::uuid, demo_hospital, department_id, id
  from public.residents
  join generate_series(1,6) n on id = (prefix || lpad((100+n)::text,12,'0'))::uuid
  where hospital_id = demo_hospital
  on conflict (id) do nothing;

  insert into public.care_order_versions
    (id, hospital_id, department_id, order_id, version, medication_label, order_text, reason, created_by, created_at)
  select (prefix || lpad((300+n)::text,12,'0'))::uuid, demo_hospital,
    case when n <= 4 then ward_a else ward_b end,
    (prefix || lpad((200+n)::text,12,'0'))::uuid, 1, medication,
    instructions, '演示基础版本', nurse, anchor - interval '7 days'
  from (values
    (1,'维生素 D 滴剂','早班演示观察任务。按培训流程确认住户、药品标签和医嘱版本。'),
    (2,'钙剂','白班演示任务。记录住户接受或拒服结果。'),
    (3,'润滑滴眼液','演示包装核对任务。包装标签模糊时先登记异常。'),
    (4,'口服补液盐','晚班演示任务。班次交接时补充观察备注。'),
    (5,'维生素 B 片','康复区示例任务。按班次核对药品与住户。'),
    (6,'氯化钠冲洗液','康复区培训任务。确认演示包装完整并记录处理状态。')
  ) as seed(n,medication,instructions)
  on conflict (id) do nothing;

  insert into public.care_order_versions
    (id, hospital_id, department_id, order_id, version, medication_label, order_text, reason, created_by, created_at)
  values ( (prefix||'000000000309')::uuid, demo_hospital, ward_a, (prefix||'000000000203')::uuid,
    2,'润滑滴眼液','新版本演示。改用完整标签的训练包装，复核后再处理。','演示包装版本变更',nurse,anchor-interval '2 hours')
  on conflict (id) do nothing;

  insert into public.care_tasks
    (id, hospital_id, department_id, order_id, version_id, scheduled_at, primary_user, created_at, status)
  select (prefix || lpad((400+task)::text,12,'0'))::uuid, demo_hospital,
    case when resident <= 4 then ward_a else ward_b end,
    (prefix || lpad((200+resident)::text,12,'0'))::uuid,
    (prefix || lpad((300+resident)::text,12,'0'))::uuid,
    anchor + offset_hours * interval '1 hour', nurse, anchor - interval '6 days', status
  from (values
    (1,1,-29,'recorded'),(2,2,-27,'recorded'),(3,3,-23,'recorded'),(4,5,-20,'recorded'),
    (5,1,-0.4,'recorded'),(6,2,-0.3,'pending'),(7,3,-0.2,'review_required'),(8,5,-0.1,'recorded'),
    (9,4,0.4,'pending'),(10,6,0.7,'pending'),(11,1,18,'pending'),(12,5,22,'pending'),
    (13,2,45,'pending'),(14,4,48,'pending'),(15,5,70,'pending'),(16,6,95,'pending'),
    (17,1,118,'pending'),(18,4,141,'pending')
  ) as seed(task,resident,offset_hours,status)
  on conflict (id) do nothing;

  insert into public.care_outcomes (task_id, hospital_id, department_id, operation_id, outcome, notes, recorded_by, recorded_at)
  select t.id, demo_hospital, t.department_id, (prefix || lpad((500+task)::text,12,'0'))::uuid,
    outcome, notes, nurse, t.scheduled_at + interval '3 minutes'
  from (values
    (1,'administered','已完成身份与标签核对，演示记录已签收。'),
    (2,'refused','住户暂不接受，已记录原因并在交接中提醒。'),
    (3,'held','包装标签磨损，示例任务暂缓，等待复核。'),
    (4,'missed','住户外出，班次结束前未完成演示任务。'),
    (5,'administered','本班已完成演示核对，记录编号已归档。'),
    (8,'administered','康复区本班记录完成，交接时确认后续事项。')
  ) as seed(task,outcome,notes)
  join public.care_tasks t on t.id = (prefix || lpad((400+task)::text,12,'0'))::uuid
  where t.hospital_id = demo_hospital and t.status = 'recorded'
  on conflict (task_id) do nothing;

  insert into public.inventory (id, hospital_id, department_id, code, name, unit, quantity, threshold)
  select (prefix || lpad((600+n)::text,12,'0'))::uuid, demo_hospital,
    case when n <= 4 then ward_a else ward_b end, code, name, unit, qty, threshold
  from (values
    (1,'MED-A01','维生素 D 滴剂','瓶',14,4),(2,'MED-A02','钙剂','盒',3,5),
    (3,'MED-A03','润滑滴眼液','盒',0,3),(4,'MED-A04','口服补液盐','袋',28,10),
    (5,'MED-B01','维生素 B 片','盒',12,4),(6,'MED-B02','氯化钠冲洗液','瓶',5,6)
  ) as seed(n,code,name,unit,qty,threshold)
  on conflict (id) do nothing;

  insert into public.inventory_transactions (id, hospital_id, inventory_id, actor_id, delta, balance, reason, created_at)
  select (prefix || lpad((700+n)::text,12,'0'))::uuid, demo_hospital,
    (prefix || lpad((600+item)::text,12,'0'))::uuid, nurse, delta, balance, reason, anchor - age
  from (values
    (1,1,6,14,'早班验收入库',interval '4 hours'),(2,2,-1,3,'本班领用登记',interval '2 hours'),
    (3,3,-2,0,'盘点移出标签受损的训练包装',interval '90 minutes'),
    (4,6,-1,5,'康复区领用登记',interval '45 minutes')
  ) as seed(n,item,delta,balance,reason,age)
  on conflict (id) do nothing;

  insert into public.operational_alerts (id, hospital_id, department_id, reported_by, description, severity, status, created_at)
  select (prefix || lpad((800+n)::text,12,'0'))::uuid, demo_hospital, ward, nurse,
    description, severity, status, anchor-age
  from (values
    (1,ward_a,'护理一区 A-103 的演示包装标签磨损，等待核对新版医嘱。','high','open',interval '20 minutes'),
    (2,ward_b,'康复二区冲洗液库存低于预警阈值，补货申请已确认。','normal','acknowledged',interval '50 minutes'),
    (3,ward_a,'虚拟药柜 A2 的连接检查已完成，记录留档。','normal','resolved',interval '1 day')
  ) as seed(n,ward,description,severity,status,age)
  on conflict (id) do nothing;

  insert into public.shift_handovers (id, hospital_id, department_id, author_id, note, created_at)
  select (prefix || lpad((900+n)::text,12,'0'))::uuid, demo_hospital, ward, nurse, note, anchor-age
  from (values
    (1,ward_a,'日班交接：优先查看 A-103 的医嘱复核事项。A-102 的拒服记录已归档。',interval '20 minutes'),
    (2,ward_b,'康复区交接：B-201 的任务已记录，冲洗液补货待下一班跟进。',interval '2 hours'),
    (3,ward_a,'夜班交接：A1 虚拟药柜盘点已完成，受损标签样品已移出。',interval '16 hours')
  ) as seed(n,ward,note,age)
  on conflict (id) do nothing;

  insert into public.cabinet_devices (id, hospital_id, department_id, label, mode, last_heartbeat_at, firmware)
  values
    ((prefix||'000000001001')::uuid,demo_hospital,ward_a,'护理一区 A1 · 虚拟药柜','virtual',anchor-interval '2 minutes','sim-1.4.2'),
    ((prefix||'000000001002')::uuid,demo_hospital,ward_a,'护理一区 A2 · 虚拟药柜','virtual',anchor-interval '75 minutes','sim-1.4.1'),
    ((prefix||'000000001003')::uuid,demo_hospital,ward_b,'康复二区 B1 · 虚拟药柜','virtual',anchor-interval '5 minutes','sim-1.4.2')
  on conflict (id) do nothing;
end $$;

commit;
