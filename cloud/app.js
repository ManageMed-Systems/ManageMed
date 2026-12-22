import { supabaseUrl, supabasePublishableKey } from './config.js';

const view = document.querySelector('#view');
const status = document.querySelector('#status');
const connection = document.querySelector('#connection');
const signout = document.querySelector('#signout');
const pageUrl = new URL(location.pathname, location.origin).href;
const roles = { nurse:'Nurse', manager:'Manager', hospital_admin:'Hospital Admin' };
let client;
let generation = 0;
let recovery = false;

function showConnection() {
  connection.hidden = navigator.onLine;
}

function showLoadError(retry) {
  view.replaceChildren(node('h2','Workspace unavailable'),
    node('p',navigator.onLine ? 'ManageMed could not load your workspace. Try again.' : 'Reconnect to the internet, then reload your workspace.'),
    action('Try again',retry,true));
}

window.addEventListener('offline',showConnection);
window.addEventListener('online',showConnection);
showConnection();

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}
function report(message = '') { status.textContent = message; }
function unwrap({data,error}) {
  if (error) throw Error(error.message);
  return data;
}
function action(label, callback, secondary = false) {
  const button = node('button', label);
  button.type = 'button';
  if (secondary) button.className = 'secondary';
  button.addEventListener('click', () => busy(button, callback));
  return button;
}
async function busy(button, callback) {
  if (button.disabled) return;
  if (!navigator.onLine) {
    report('You are offline. Reconnect before submitting or refreshing.');
    return;
  }
  button.disabled = true;
  report();
  try { await callback(); }
  catch (error) { report(error.message); }
  finally { button.disabled = false; }
}
function form(title, fields, label, callback) {
  const box = node('form');
  box.append(node('h3',title));
  for (const [name, caption, type, choices] of fields) {
    const field = node('label', caption);
    const input = node(choices ? 'select' : 'input');
    input.name = name;
    input.required = true;
    if (choices) {
      for (const [value,text] of Object.entries(choices)) {
        const option = node('option',text);
        option.value = value;
        input.append(option);
      }
    } else {
      input.type = type;
      if (type === 'password') input.autocomplete = name === 'password' && label === 'Sign in' ? 'current-password' : 'new-password';
    }
    field.append(input);
    box.append(field);
  }
  const submit = node('button',label);
  box.append(submit);
  box.addEventListener('submit', event => {
    event.preventDefault();
    busy(submit, () => callback(Object.fromEntries(new FormData(box)),box));
  });
  return box;
}
function section(title, ...children) {
  const element = node('section');
  element.append(node('h3',title),...children);
  return element;
}
function authScreen() {
  const credentials = [['email','Work email','email'],['password','Password','password']];
  view.replaceChildren(node('h2','Welcome back'),
    form('Sign in',credentials,'Sign in',async fields => {
      unwrap(await client.auth.signInWithPassword(fields));
      await load();
    }),
    form('Create staging account',credentials,'Send verification email',async fields => {
      unwrap(await client.auth.signUp({...fields,options:{emailRedirectTo:pageUrl}}));
      report('Check your work email to complete verification.');
    }),
    form('Reset your password',[credentials[0]],'Send reset link',async ({email})=>{
      const {error} = await client.auth.resetPasswordForEmail(email,{redirectTo:pageUrl});
      if (error && error.status !== 400 && error.status !== 404) throw Error('Reset request failed. Try again later.');
      report('If the account is eligible, you’ll receive a reset link.');
    })
  );
}
function recoveryScreen() {
  view.replaceChildren(node('h2','Choose a new password'),form('Reset password',
    [['password','New password','password']],'Save password',async ({password})=>{
      unwrap(await client.auth.updateUser({password}));
      recovery=false;
      await load();
    }));
}
async function workspace(membership) {
  const attempt = ++generation;
  const { hospital_id, role, hospitals } = membership;
  const verified = unwrap(await client.from('memberships').select('role').eq('hospital_id',hospital_id).eq('user_id',membership.user_id).maybeSingle());
  if (attempt !== generation) return;
  if (verified?.role !== role) { await load();return; }
  view.replaceChildren(node('h2',hospitals.name),node('p',roles[role]),action('All workspaces',load,true));
  if (role !== 'hospital_admin') {
    await operations(membership, attempt);
    return;
  }
  const members = unwrap(await client.from('memberships').select('user_id,role,active').eq('hospital_id',hospital_id));
  if (attempt !== generation) return;
  const list = section('Hospital members');
  for (const member of members) {
    const row = node('p',roles[member.role]+' · '+member.user_id+' · '+(member.active?'Active':'Inactive'));
    if (member.active && member.user_id !== membership.user_id) row.append(action('Deactivate',async ()=>{
      unwrap(await client.rpc('deactivate_member',{target_hospital:hospital_id,target_user:member.user_id}));
      await workspace(membership);
    },true));
    list.append(row);
  }
  const invite = form('Invite a colleague',[['email','Work email','email'],['role','Assigned role','',roles]],'Generate invitation',async ({email,role},box)=>{
    const token=unwrap(await client.rpc('create_staff_invite',{target_hospital:hospital_id,target_email:email,assigned_role:role}));
    if (attempt !== generation) return;
    const code=node('input');
    code.value=token;
    code.readOnly=true;
    code.setAttribute('aria-label','Invitation code');
    box.querySelector('.invite-result')?.remove();
    const result=section('One-time invitation code',node('p','Share privately with the intended staff member. Expires after 48 hours.'),code);
    result.className='invite-result';
    box.append(result);
  });
  view.append(list,invite);
  await operations(membership, attempt, members);
}
async function operations(membership, attempt, members = []) {
  const {hospital_id:hid, role} = membership;
  const [departments, stock, transactions, alerts] = (await Promise.all([
    client.from('departments').select('id,name').eq('hospital_id',hid).order('name'),
    client.from('inventory').select('id,department_id,code,name,unit,quantity,threshold').eq('hospital_id',hid).order('name').limit(200),
    client.from('inventory_transactions').select('inventory_id,delta,balance,reason,created_at').eq('hospital_id',hid).order('created_at',{ascending:false}).limit(50),
    client.from('operational_alerts').select('id,department_id,description,severity,status').eq('hospital_id',hid).order('created_at',{ascending:false}).limit(50)
  ])).map(unwrap);
  if (attempt !== generation) return;
  const departmentOptions = Object.fromEntries(departments.map(row=>[row.id,row.name]));
  const itemOptions = Object.fromEntries(stock.map(row=>[row.id,row.code+' · '+row.name+' · '+departmentOptions[row.department_id]]));
  const sectionLink = action('Refresh data',()=>workspace(membership),true);
  view.append(sectionLink);
  if (role === 'hospital_admin') {
    view.append(form('Departments',[['name','Department name','text']],'Add department',async ({name})=>{
      unwrap(await client.rpc('add_department',{hid,department_name:name}));
      await workspace(membership);
    }));
    if (departments.length && members.some(x=>x.active)) {
      const activeMembers=Object.fromEntries(members.filter(x=>x.active).map(x=>[x.user_id,roles[x.role]+' · '+x.user_id]));
      view.append(form('Department access',[
        ['did','Department','',departmentOptions],['staff_id','Member','',activeMembers],
        ['assigned','Action','',{yes:'Grant access',no:'Revoke access'}]
      ],'Save assignment',async ({did,staff_id,assigned})=>{
        unwrap(await client.rpc('set_department_assignment',{hid,did,staff_id,assigned:assigned==='yes'}));
        await workspace(membership);
      }));
    }
  }
  const stockPanel=section('Medication inventory');
  if (!stock.length) stockPanel.append(node('p','No inventory in your assigned departments.'));
  else stockPanel.append(dataTable(['Medication','Department','Available','Threshold','Status'],stock.map(row=>[
    row.code+' · '+row.name, departmentOptions[row.department_id],row.quantity+' '+row.unit,
    row.threshold+' '+row.unit,row.quantity===0?'Out of stock':row.quantity<=row.threshold?'Low stock':'In stock'
  ])));
  view.append(stockPanel);
  const low=stock.filter(row=>row.quantity<=row.threshold);
  if (low.length && role!=='nurse') view.append(section('Stock warnings',...low.map(row=>
    node('p',row.name+' · '+departmentOptions[row.department_id]+' · '+row.quantity+' '+row.unit))));
  if (role==='manager' && departments.length) {
    view.append(form('Add inventory item',[
      ['did','Department','',departmentOptions],['item_code','Item code','text'],['item_name','Medication name','text'],
      ['item_unit','Stock unit','text'],['minimum_stock','Low-stock threshold','number']
    ],'Add item',async fields=>{
      unwrap(await client.rpc('add_stock_item',{hid,...fields,minimum_stock:Number(fields.minimum_stock)}));
      await workspace(membership);
    }));
    if (stock.length) {
      let operation;
      view.append(form('Record stock adjustment',[
        ['item_id','Medication','',itemOptions],['amount','Quantity change (positive or negative)','number'],['adjustment_reason','Reason','text']
      ],'Record adjustment',async fields=>{
        const signature=JSON.stringify(fields);
        if (operation?.signature!==signature) operation={signature,id:crypto.randomUUID()};
        unwrap(await client.rpc('adjust_stock',{hid,...fields,amount:Number(fields.amount),operation_id:operation.id}));
        await workspace(membership);
        report('Stock adjustment recorded.');
      }));
    }
  }
  const ledgerTitle=role==='nurse'?'My inventory activity':'Inventory transactions';
  view.append(section(ledgerTitle,transactions.length?dataTable(['Item','Change','Balance','Reason','Time'],transactions.map(row=>[
    itemOptions[row.inventory_id]??'Inventory item',row.delta,row.balance,row.reason,new Date(row.created_at).toLocaleString()
  ])):node('p','No transactions yet.')));
  if (departments.length) {
    view.append(form('Report an operational issue',[
      ['did','Department','',departmentOptions],['details','Description (use demo data)','text'],
      ['priority','Severity','',{normal:'Normal',high:'High'}]
    ],'Submit issue',async fields=>{
      unwrap(await client.rpc('report_issue',{hid,...fields}));
      await workspace(membership);
    }));
  }
  const queue=section(role==='nurse'?'My reports':'Alerts and exceptions');
  if (!alerts.length) queue.append(node('p','No reports yet.'));
  for (const row of alerts) {
    const card=node('div');
    card.className='alert-row';
    card.append(node('strong',row.description),node('p',departmentOptions[row.department_id]+' · '+row.severity+' · '+row.status));
    if (role==='manager' && row.status!=='resolved') {
      const transitions=row.status==='open'?['acknowledged','resolved']:['resolved'];
      for (const state of transitions) card.append(action(state==='resolved'?'Resolve':'Acknowledge',async ()=>{
        unwrap(await client.rpc('update_operational_alert',{hid,alert_id:row.id,new_status:state}));
        await workspace(membership);
      },true));
    }
    queue.append(card);
  }
  view.append(queue);
  await careWorkspace(membership, attempt, departmentOptions);
  if (attempt!==generation) return;
  await shiftHandover(membership, attempt, departmentOptions);
  if (attempt!==generation) return;
  await cabinetWorkspace(membership, attempt, departmentOptions);
  if (attempt!==generation) return;
  if (role === 'hospital_admin') {
    const audit = unwrap(await client.from('cloud_audit').select('action,target,actor,created_at')
      .eq('hospital_id',hid).order('created_at',{ascending:false}).limit(50));
    if (attempt !== generation) return;
    view.append(section('Audit log',audit.length ? dataTable(['Action','Target','Actor','Time'],audit.map(event=>[
      event.action,event.target,event.actor,new Date(event.created_at).toLocaleString()
    ])) : node('p','No hospital audit events yet.')));
  }
}

async function cabinetWorkspace(membership, attempt, departmentOptions) {
  const {hospital_id:hid, role}=membership;
  const devices=unwrap(await client.from('cabinet_devices')
    .select('id,department_id,label,mode,last_heartbeat_at,firmware').eq('hospital_id',hid).order('label'));
  if (attempt!==generation) return;
  const panel=section('Cabinet devices',devices.length?dataTable(['Cabinet','Department','Mode','Last heartbeat','Firmware'],devices.map(device=>[
    device.label,departmentOptions[device.department_id]??'Department',device.mode,
    device.last_heartbeat_at?new Date(device.last_heartbeat_at).toLocaleString():'No heartbeat received',device.firmware??'—'
  ])):node('p','No cabinets in this workspace.'));
  view.append(panel);
  if (role==='hospital_admin' && Object.keys(departmentOptions).length) {
    view.append(form('Register a cabinet',[
      ['did','Department','',departmentOptions],['device_label','Cabinet name','text'],
      ['device_mode','Mode','',{virtual:'Virtual',physical:'Physical telemetry'}]
    ],'Register cabinet',async fields=>{
      unwrap(await client.rpc('register_cabinet',{hid,...fields}));
      await workspace(membership);
    }));
    if (devices.length) {
      const options=Object.fromEntries(devices.map(device=>[device.id,device.label+' · '+device.id]));
      view.append(form('Device credentials',[
        ['did','Cabinet','',options],['credential_source','Source','',{cabinet:'Cabinet telemetry',vision:'YOLO worker'}],
        ['operation','Action','',{rotate:'Issue or replace token',revoke:'Revoke token'}]
      ],'Apply credential change',async ({operation,...fields},box)=>{
        box.querySelector('.device-token')?.remove();
        if (!window.confirm(operation==='rotate'?'Issue a token and invalidate any existing token for this source?':'Revoke the existing token for this source?')) return;
        const result=unwrap(await client.rpc(operation==='rotate'?'rotate_cabinet_credential':'revoke_cabinet_credential',{hid,...fields}));
        if (attempt!==generation) return;
        if (operation==='revoke') {
          report('Credential revoked.');
          return;
        }
        const token=node('input');
        token.readOnly=true;
        token.value=result;
        token.setAttribute('aria-label','Device token');
        const resultPanel=section('Copy this one-time token',node('p','Device ID: '+fields.did),
          node('p','Store the token securely on the selected cabinet or YOLO worker.'),token);
        resultPanel.className='device-token';
        box.append(resultPanel);
      }));
    }
  }
  if (role==='nurse') return;
  await cabinetCommands(membership, attempt, devices);
  if (attempt!==generation) return;
  const events=unwrap(await client.from('cabinet_events')
    .select('device_id,event_type,occurred_at,payload').eq('hospital_id',hid)
    .order('received_at',{ascending:false}).limit(30));
  if (attempt!==generation) return;
  const labels=Object.fromEntries(devices.map(device=>[device.id,device.label]));
  view.append(section('Latest cabinet events',events.length?dataTable(['Cabinet','Event','Observed','Details'],events.map(event=>{
    const payload=event.payload;
    const details={
      heartbeat:()=>payload.firmware,
      door_state:()=>payload.compartment_id+' · '+payload.sensor_state.replaceAll('_',' '),
      vision_result:()=>payload.detected_count+' detected · '+payload.model_version+' · awaiting review'
    };
    return [labels[event.device_id]??event.device_id,event.event_type.replaceAll('_',' '),
      new Date(event.occurred_at).toLocaleString(),details[event.event_type]?.()??'—'];
  })):node('p','No telemetry received.')));
}

async function cabinetCommands(membership, attempt, devices) {
  const hid=membership.hospital_id;
  const commands=unwrap(await client.from('cabinet_commands')
    .select('id,device_id,compartment,desired_state,state,expires_at').eq('hospital_id',hid)
    .order('created_at',{ascending:false}).limit(25));
  if (attempt!==generation) return;
  const names=Object.fromEntries(devices.map(device=>[device.id,device.label]));
  const displayState=command=>['queued','claimed'].includes(command.state) && Date.now()>=Date.parse(command.expires_at)
    ?'Expired':({queued:'Queued',claimed:'Awaiting sensor feedback',confirmed:'Confirmed',failed:'Failed',expired:'Expired'})[command.state];
  const history=section('Cabinet commands',commands.length?dataTable(['Device','Compartment','Requested state','Result'],
    commands.map(command=>[names[command.device_id]??command.device_id,command.compartment,command.desired_state,displayState(command)]))
    :node('p','No commands recorded.'));
  view.append(history);
  if (membership.role!=='hospital_admin') return;
  const options=Object.fromEntries(devices.filter(device=>device.mode==='virtual').map(device=>[device.id,device.label]));
  if (!Object.keys(options).length) return;
  let operation;
  view.append(form('Request virtual cabinet open or close',[
    ['did','Virtual cabinet','',options],['slot','Compartment ID','text'],
    ['target_state','Requested state','',{open:'Open',closed:'Close'}],['request_reason','Simulation reason','text']
  ],'Queue simulation command',async fields=>{
    if (!window.confirm('Queue this open or close request for the virtual cabinet?')) return;
    const signature=JSON.stringify(fields);
    if (operation?.signature!==signature) operation={signature,id:crypto.randomUUID()};
    unwrap(await client.rpc('request_cabinet_command_v1',{hid,operation_id:operation.id,...fields}));
    await workspace(membership);
    report('Command queued. Refresh after the virtual controller responds.');
  }));
}

async function shiftHandover(membership, attempt, departmentOptions) {
  const {hospital_id:hid,role}=membership;
  const entries=unwrap(await client.from('shift_handovers').select('department_id,note,created_at')
    .eq('hospital_id',hid).order('created_at',{ascending:false}).limit(50));
  if (attempt!==generation) return;
  const panel=section('Shift handover',entries.length?dataTable(['Department','Handover note','Recorded'],entries.map(row=>[
    departmentOptions[row.department_id]??'Department',row.note,new Date(row.created_at).toLocaleString()
  ])):node('p','No handover notes yet.'));
  if (role!=='hospital_admin' && Object.keys(departmentOptions).length) {
    let operation;
    panel.append(form('Add a synthetic handover note',[
      ['did','Department','',departmentOptions],['details','Notes for the next shift','text']
    ],'Post handover',async fields=>{
      const signature=JSON.stringify(fields);
      if (operation?.signature!==signature) operation={signature,id:crypto.randomUUID()};
      unwrap(await client.rpc('post_demo_handover',{hid,operation_id:operation.id,...fields}));
      await workspace(membership);
    }));
  }
  view.append(panel);
}

async function careWorkspace(membership, attempt, departmentOptions) {
  const {hospital_id:hid,role}=membership;
  const [residents, orders, versions, tasks, outcomes, staff]=(await Promise.all([
    client.from('residents').select('id,display_name,room_label,department_id').eq('hospital_id',hid).order('display_name'),
    client.from('care_orders').select('id,resident_id,department_id').eq('hospital_id',hid),
    client.from('care_order_versions').select('id,order_id,version,medication_label,order_text,reason').eq('hospital_id',hid).order('version',{ascending:false}),
    client.from('care_tasks').select('id,order_id,version_id,scheduled_at,status').eq('hospital_id',hid).order('scheduled_at').limit(200),
    client.from('care_outcomes').select('task_id,outcome,notes,recorded_at').eq('hospital_id',hid).order('recorded_at',{ascending:false}).limit(200),
    role==='manager'?client.rpc('list_demo_care_staff',{hid}):Promise.resolve({data:[],error:null})
  ])).map(unwrap);
  if (attempt!==generation) return;

  const residentById=new Map(residents.map(row=>[row.id,row]));
  const orderById=new Map(orders.map(row=>[row.id,row]));
  const versionById=new Map(versions.map(row=>[row.id,row]));
  const outcomeByTask=new Map(outcomes.map(row=>[row.task_id,row]));
  const residentLabel=id=>{
    const row=residentById.get(id);
    return row ? row.display_name+' · '+row.room_label : 'Resident';
  };
  const taskLabel=task=>{
    const order=orderById.get(task.order_id);
    const version=versionById.get(task.version_id);
    return residentLabel(order?.resident_id)+' · '+(version?.medication_label??'Medication')+' · '+new Date(task.scheduled_at).toLocaleString();
  };
  const stateLabels={pending:'Pending',review_required:'Review required',recorded:'Recorded'};
  const outcomesLabels={administered:'Administered',refused:'Refused',missed:'Missed',held:'Held'};
  const care=section('Medication workflow · staging',node('p','Use synthetic residents and orders. Task outcomes are recorded independently of stock adjustments.'));
  const queue=tasks.length?dataTable(['Task','Recorded order','Status','Outcome'],tasks.map(task=>{
    const version=versionById.get(task.version_id);
    const outcome=outcomeByTask.get(task.id);
    return [taskLabel(task),version?'v'+version.version+' · '+version.order_text:'—',
      stateLabels[task.status],outcome?outcomesLabels[outcome.outcome]+' · '+outcome.notes:'—'];
  })):node('p','No assigned medication tasks.');
  care.append(queue);
  view.insertBefore(care,view.querySelector('.table-scroll')?.closest('section')??null);

  const refresh=()=>workspace(membership);
  const eligible=tasks.filter(t=>t.status==='pending' && Date.parse(t.scheduled_at)<=Date.now());
  if (role==='nurse' && eligible.length) {
    let operation;
    care.append(form('Record a task outcome',[
      ['tid','Assigned task','',Object.fromEntries(eligible.map(t=>[t.id,taskLabel(t)]))],
      ['result','Observed outcome','',outcomesLabels],['details','Observation or reason','text']
    ],'Record outcome',async fields=>{
      if (!window.confirm('Save this synthetic medication task outcome?')) return;
      const signature=JSON.stringify(fields);
      if (operation?.signature!==signature) operation={signature,id:crypto.randomUUID()};
      unwrap(await client.rpc('record_demo_care_outcome',{hid,op:operation.id,...fields}));
      await refresh();
    }));
  }
  if (role!=='manager') return;
  if (!Object.keys(departmentOptions).length) {
    care.append(node('p','A hospital administrator must add a department before managers can record demo residents.'));
    return;
  }
  care.append(form('Add a demo resident',[
    ['did','Department','',departmentOptions],['resident_name','Synthetic resident name','text'],['room','Room','text']
  ],'Add resident',async fields=>{
    unwrap(await client.rpc('add_demo_resident',{hid,...fields}));
    await refresh();
  }));
  if (!residents.length) return;
  const residentsOptions=Object.fromEntries(residents.map(r=>[r.id,residentLabel(r.id)]));
  const orderOptions=Object.fromEntries(orders.map(order=>{
    const version=versions.find(v=>v.order_id===order.id);
    return [order.id,residentLabel(order.resident_id)+' · '+(version?.medication_label??'Order')+' · v'+(version?.version??'—')];
  }));
  const orderFields=[['medication','Medication label','text'],['instructions','Existing demo order instructions','text'],['change_reason','Reason','text']];
  care.append(form('Create a demo order',[['rid','Resident','',residentsOptions],...orderFields],'Create order',async fields=>{
    unwrap(await client.rpc('save_demo_order_version',{hid,existing_order:null,...fields}));
    await refresh();
  }));
  if (!orders.length) return;
  care.append(form('Add an order version',[['existing_order','Order','',orderOptions],...orderFields],'Save new version',async fields=>{
    unwrap(await client.rpc('save_demo_order_version',{hid,rid:orderById.get(fields.existing_order).resident_id,...fields}));
    await refresh();
  }));
  care.append(section('Order version history',dataTable(['Resident','Medication','Version','Recorded instruction','Reason'],versions.map(version=>[
    residentLabel(orderById.get(version.order_id)?.resident_id),version.medication_label,version.version,version.order_text,version.reason
  ]))));
  if (!staff.length) {
    care.append(node('p','Assign a nurse to a department before scheduling tasks.'));
    return;
  }
  const staffOptions=Object.fromEntries(staff.map(row=>[row.user_id,row.user_id]));
  care.append(form('Schedule or review a demo task',[
    ['oid','Order','',orderOptions],['when_at','Scheduled time (your browser time zone)','datetime-local'],
    ['primary_staff','Primary nurse ID','',staffOptions],['backup_staff','Backup nurse ID','',{none:'No backup',...staffOptions}]
  ],'Save task',async fields=>{
    unwrap(await client.rpc('schedule_demo_care_task',{hid,...fields,when_at:new Date(fields.when_at).toISOString(),
      backup_staff:fields.backup_staff==='none'?null:fields.backup_staff}));
    await refresh();
  }));
}

function dataTable(headers, rows) {
  const container=node('div');
  container.className='table-scroll';
  const table=node('table');
  const header=table.createTHead().insertRow();
  for (const label of headers) {
    const cell=node('th',label);
    cell.scope='col';
    header.append(cell);
  }
  const body=table.createTBody();
  for (const values of rows) {
    const row=body.insertRow();
    for (const value of values) row.insertCell().textContent=value;
  }
  container.append(table);
  return container;
}

async function load() {
  const attempt = ++generation;
  view.replaceChildren(node('p','Loading workspace…'));
  if (!navigator.onLine) { showLoadError(load); return; }
  try { await loadWorkspaces(attempt); }
  catch {
    if (attempt === generation) showLoadError(load);
  }
}

async function loadWorkspaces(attempt) {
  const {data,error}=await client.auth.getUser();
  if (attempt!==generation) return;
  const user=data?.user;
  if (error && error.name !== 'AuthSessionMissingError') throw Error(error.message);
  signout.hidden=!user;
  if (!user) { authScreen(); return; }
  if (recovery) { recoveryScreen(); return; }
  const responses=await Promise.all([
    client.from('memberships').select('hospital_id,user_id,role,hospitals(name,code)').eq('user_id',user.id).eq('active',true),
    client.from('hospital_applications').select('id,name,contact_email,status,applicant').order('submitted_at',{ascending:false}),
    client.rpc('is_platform_admin')
  ]);
  if (attempt!==generation) return;
  const [memberships,applications,isAdmin]=responses.map(unwrap);
  view.replaceChildren(node('h2','Choose a workspace'));
  for (const membership of memberships) {
    view.append(section(membership.hospitals.name,node('p',membership.hospitals.code+' · '+roles[membership.role]),
      action('Open workspace',()=>workspace(membership))));
  }
  if (!memberships.length) view.append(node('p','No active hospital memberships.'));
  view.append(form('Register a hospital',[['organization_name','Official hospital name','text']],'Submit registration',async fields=>{
    unwrap(await client.rpc('apply_for_hospital',fields));
    await load();
    report('Registration submitted for platform review.');
  }),form('Join your hospital',[['invite_token','One-time invitation code','text']],'Accept invitation',async fields=>{
    unwrap(await client.rpc('accept_staff_invite',{invite_token:fields.invite_token.trim()}));
    await load();
  }));
  for (const request of applications) {
    const card=section(request.name,node('p',request.contact_email+' · '+request.status));
    if (isAdmin && request.status==='pending') {
      for (const approve of [true,false]) card.append(action(approve?'Approve organization':'Reject request',async ()=>{
        unwrap(await client.rpc('review_hospital',{application_id:request.id,approve}));
        await load();
      },!approve));
    }
    view.append(card);
  }
}
if (!supabaseUrl || !supabasePublishableKey) {
  view.replaceChildren(node('h2','Connect the staging project'),node('p','Set the project URL and publishable key in config.js to enable cloud sign-in.'));
} else {
  await start();
}

async function start() {
  if (!navigator.onLine) { showLoadError(start); return; }
  try {
    const {createClient}=await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm');
    client=createClient(supabaseUrl,supabasePublishableKey);
    client.auth.onAuthStateChange(event=>{
      if (event==='PASSWORD_RECOVERY') {
        recovery=true;
        setTimeout(()=>load().catch(error=>report(error.message)),0);
      }
      if (event==='SIGNED_OUT') {
        recovery=false;
        ++generation;
        signout.hidden=true;
        authScreen();
      }
    });
    signout.onclick=()=>busy(signout,async ()=>{unwrap(await client.auth.signOut());await load();});
    await load();
  } catch { showLoadError(start); }
}
