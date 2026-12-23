import { createMedicationCamera } from './camera.js';
import { supabaseUrl, supabasePublishableKey } from './config.js';

const view = document.querySelector('#view');
const status = document.querySelector('#status');
const connection = document.querySelector('#connection');
const signout = document.querySelector('#signout');
const pageUrl = new URL(location.pathname, location.origin).href;
const roles = { nurse:'护士', manager:'经理', hospital_admin:'医院管理员' };
let client;
let generation = 0;
let recovery = false;

function showConnection() {
  connection.hidden = navigator.onLine;
}

function showLoadError(retry) {
  view.replaceChildren(node('h2','无法加载工作台'),
    node('p',navigator.onLine ? '工作台加载失败，请重试。' : '请恢复网络后重新加载。'),
    action('重试',retry,true));
}

window.addEventListener('offline',showConnection);
window.addEventListener('online',showConnection);
showConnection();

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}
function report(message = '') {
  (formDialog.open ? dialogStatus : status).textContent = message;
}
function unwrap({data,error}) {
  if (error) throw Error(error.message);
  return data;
}
function action(label, callback, secondary = false) {
  const button = node('button', label);
  button.type = 'button';
  button.className = secondary ? 'btn-outline' : 'btn-blue';
  button.addEventListener('click', () => busy(button, callback));
  return button;
}
async function busy(button, callback) {
  if (button.disabled) return;
  if (!navigator.onLine) {
    report('当前离线，请恢复网络后提交或刷新。');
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
  box.className='form-fields';
  if (!activeContext) box.append(node('h3',title));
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
      if (type === 'password') input.autocomplete = name === 'password' && label === '登录' ? 'current-password' : 'new-password';
    }
    field.append(input);
    box.append(field);
  }
  const submit = node('button',label);
  submit.className='btn-blue';
  box.append(submit);
  box.addEventListener('submit', event => {
    event.preventDefault();
    busy(submit, () => callback(Object.fromEntries(new FormData(box)),box));
  });
  if (!activeContext) return box;
  const trigger=action(title,()=>{
    closeForm();
    camera.dismiss();
    formTitle.textContent=title;
    formContent.replaceChildren(box);
    formDialog.showModal();
  },true);
  trigger.dataset.dialog=title;
  return trigger;
}
function section(title, ...children) {
  const element = node('section');
  element.className='card';
  const heading=node('h3',title);
  heading.className='card-title';
  const head=node('div');
  head.className='card-head';
  head.append(heading);
  element.append(head,...children);
  return element;
}
function authScreen() {
  clearWorkspace();
  const path=location.hash.split('?')[0];
  const credentials = [['email','工作邮箱','email'],['password','密码','password']];
  const back=routeLink('返回登录','#/login');
  if (path==='#/register') {
    view.replaceChildren(node('h2','注册测试账号'),section('邮箱验证',form('账号信息',credentials,'发送验证邮件',async fields=>{
      unwrap(await client.auth.signUp({...fields,options:{emailRedirectTo:pageUrl}}));
      report('请查看邮箱并完成验证。');
    })),back);
    return;
  }
  if (path==='#/reset') {
    view.replaceChildren(node('h2','重设密码'),section('密码重设',form('账号邮箱',[credentials[0]],'发送重设链接',async ({email})=>{
      const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo:pageUrl});
      if (error && error.status!==400 && error.status!==404) throw Error('暂时无法发送，请稍后再试。');
      report('符合条件的账号会收到重设链接。');
    })),back);
    return;
  }
  const links=node('div');
  links.className='page-tools';
  links.append(routeLink('注册','#/register'),routeLink('忘记密码','#/reset'),routeLink('项目首页','../index.html'));
  view.replaceChildren(node('h2','登录 ManageMed 工作台'),
    section('使用工作邮箱',form('账户信息',credentials,'登录',async fields=>{
      unwrap(await client.auth.signInWithPassword(fields));
      await load();
    })),links);
}
function recoveryScreen() {
  clearWorkspace();
  view.replaceChildren(node('h2','设置新密码'),form('重设密码',
    [['password','新密码','password']],'保存密码',async ({password})=>{
      unwrap(await client.auth.updateUser({password}));
      recovery=false;
      await load();
    }));
}
const navigation=document.querySelector('#navigation');
const orgTitle=document.querySelector('#organisation');
const workspaceActions=document.querySelector('#workspace-actions');
const search=document.querySelector('#workspace-search');
const formDialog=document.querySelector('#form-dialog');
const formContent=document.querySelector('#form-content');
const formTitle=document.querySelector('#form-title');
const dialogStatus=formDialog.querySelector('[role=status]');
const themeButton=document.querySelector('#theme-toggle');
function setTheme(theme) {
  document.documentElement.dataset.theme=theme;
  themeButton.setAttribute('aria-pressed',String(theme==='dark'));
}
try { setTheme(localStorage.getItem('managemed-theme')==='dark'?'dark':'light'); } catch {}
themeButton.onclick=()=>{
  const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';
  setTheme(theme);
  try { localStorage.setItem('managemed-theme',theme); } catch {}
};
const camera=createMedicationCamera(document.querySelector('#camera-dialog'));
const uidPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const commonPages={overview:['工作台',0],tasks:['我的任务',1],residents:['我的住户',2],calendar:['日历与排班',1],
  medication:['配药与发药',3],alerts:['异常上报',4],handover:['班次交接',4],history:['历史记录',1],inventory:['药品库存',3],devices:['药柜状态',3]};
const hospitalPages={overview:['医院工作台',0],staff:['护士管理',2],residents:['科室与住户',2],tasks:['医嘱与任务',1],
  calendar:['日历与排班',1],inventory:['库存管理',3],devices:['智能药柜',3],alerts:['异常审核',4],
  handover:['班次交接',4],settings:['设置与审计',0]};
let activeContext;
let previewUrl;
let overviewRefresh;

function closeForm() {
  if (formDialog.open) formDialog.close();
  formContent.replaceChildren();
  dialogStatus.textContent='';
}
formDialog.querySelector('[data-close-form]').addEventListener('click',closeForm);
formDialog.addEventListener('cancel',event=>{event.preventDefault();closeForm();});

function releasePage() {
  clearInterval(overviewRefresh);
  closeForm();
  camera.dismiss();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl=undefined;
  document.querySelector('#account-menu').open=false;
}
window.addEventListener('pagehide',releasePage);

function clearWorkspace() {
  releasePage();
  activeContext=undefined;
  navigation.hidden=true;
  navigation.replaceChildren();
  orgTitle.textContent='ManageMed';
  workspaceActions.hidden=true;
  document.querySelector('.shell').style.marginLeft='0';
  view.className='auth-view';
}

function routeLink(label,href,primary=false) {
  const a=node('a',label);
  a.href=href;
  a.className='route-link '+(primary?'btn-blue':'btn-outline');
  return a;
}
function roleRoot(membership) {
  return '#/'+(membership.role==='nurse'?'nurse':'hospital')+'/'+membership.hospital_id;
}
function showWorkspace(membership, page, pages) {
  const root=roleRoot(membership);
  orgTitle.textContent=membership.hospitals.name;
  workspaceActions.hidden=navigation.hidden=signout.hidden=false;
  document.querySelector('.shell').style.removeProperty('margin-left');
  view.className='workspace-panel';
  navigation.replaceChildren();
  const icons=document.querySelector('#rail-icons').content.querySelectorAll('svg');
  for (const [key,[caption,icon]] of Object.entries(pages)) {
    const item=node('div');
    item.className='side-item';
    const link=node('a');
    link.href=root+'/'+key;
    link.className='side-btn'+(key===page?' active':'');
    link.setAttribute('aria-label',caption);
    if (key===page) link.setAttribute('aria-current','page');
    const glyph=icons[icon].cloneNode(true);
    glyph.setAttribute('aria-hidden','true');
    link.append(glyph);
    const tooltip=node('span',caption);
    tooltip.className='side-tooltip';
    tooltip.setAttribute('aria-hidden','true');
    item.append(link,tooltip);
    navigation.append(item);
  }
  document.querySelector('#quick-report').onclick=()=>{
    if (page!=='alerts') location.hash=root+'/alerts?report=1';
    else {
      const trigger=view.querySelector('[data-dialog="上报异常"]');
      if (trigger) trigger.click();
      else report('暂无可用于提交异常的科室。');
    }
  };
  document.querySelector('#reports-link').onclick=()=>{location.hash=root+'/alerts';};
  search.value=new URLSearchParams(location.hash.split('?')[1]).get('q')??'';
  search.onkeydown=event=>{
    if(event.key!=='Enter') return;
    const url=new URLSearchParams();
    if(search.value.trim()) url.set('q',search.value.trim());
    const target=['staff','residents','tasks','medication','history','inventory'].includes(page)?page:'tasks';
    location.hash=root+'/'+target+(url.size?'?'+url:'');
  };
  const heading=node('div');
  heading.className='greeting-row';
  const headingText=node('div');
  const demo=membership.hospitals.code==='MM-NURSE-DEMO'?' · 演示数据':'';
  const sub=node('p',new Date().toLocaleDateString('zh-CN',{dateStyle:'long'})+' · '+roles[membership.role]+demo);
  sub.className='date-sub';
  headingText.append(sub,node('h1',pages[page][0]));
  heading.append(headingText);
  if (page==='overview') {
    const tools=node('div');
    tools.className='page-tools heading-tools';
    tools.append(routeLink('查看完整日历',root+'/calendar',true),action('刷新',()=>workspace(membership),true));
    heading.append(tools);
  }
  else heading.append(action('刷新',()=>workspace(membership),true));
  view.replaceChildren(heading);
}

async function workspace(membership, page=activeContext?.page??'overview', detail=activeContext?.detail) {
  releasePage();
  const attempt=++generation;
  const pages=membership.role==='nurse'?commonPages:hospitalPages;
  activeContext={membership,page,detail};
  if (!Object.hasOwn(pages,page)) {showForbidden();return;}
  view.replaceChildren(node('p','正在加载工作区…'));
  try {
    const verified=unwrap(await client.from('memberships').select('role').eq('hospital_id',membership.hospital_id)
      .eq('user_id',membership.user_id).eq('active',true).maybeSingle());
    if (attempt!==generation) return;
    if (verified?.role!==membership.role) {showForbidden();return;}
    showWorkspace(membership,page,pages);
    const hospitalId=membership.hospital_id;
    const depts=unwrap(await client.from('departments').select('id,name').eq('hospital_id',hospitalId).order('name'));
    if (attempt!==generation) return;
    const options=Object.fromEntries(depts.map(row=>[row.id,row.name]));
    const query=new URLSearchParams(location.hash.split('?')[1]);
    if (page==='staff') await staffWorkspace(membership,attempt,options,detail,query);
    else if (page==='devices') await cabinetWorkspace(membership,attempt,options);
    else if (page==='handover') await shiftHandover(membership,attempt,options);
    else if (page==='settings') await settingsWorkspace(membership,attempt);
    else if (page==='overview') {
      await overviewWorkspace(membership,attempt,options);
      if (attempt!==generation) return;
      const refetch=async()=>{
        if (document.hidden || !navigator.onLine || generation!==attempt || view.contains(document.activeElement)) return;
        try { await overviewWorkspace(membership,attempt,options); }
        catch { if(attempt===generation) report('暂时无法更新概览，可使用刷新重试。'); }
      };
      overviewRefresh=setInterval(()=>void refetch(),60000);
    }
    else if (page==='inventory'||page==='alerts') await operations(membership,attempt,page,options,query);
    else {
      if (page==='residents' && membership.role==='hospital_admin') await departmentWorkspace(membership,attempt,options);
      if (attempt!==generation) return;
      await careWorkspace(membership,attempt,options,page,detail,query);
    }
  } catch(error) {
    if (attempt===generation) {
      showLoadError(()=>workspace(membership,page,detail));
      report(error.message);
    }
  }
}

function showForbidden() {
  clearWorkspace();
  view.replaceChildren(section('无法访问此页面',node('p','请选择你有权限访问的工作区。'),routeLink('返回工作区', '#/workspaces')));
}

function paginate(headers, rows) {
  const panel=node('div');
  const size=12;
  let page=0;
  function draw() {
    const pages=Math.max(1,Math.ceil(rows.length/size));
    const controls=node('div');
    controls.className='page-tools';
    const prev=action('上一页',()=>{page--;draw();},true);
    const next=action('下一页',()=>{page++;draw();},true);
    prev.disabled=page===0;
    next.disabled=page+1>=pages;
    controls.append(prev,node('span',(page+1)+' / '+pages),next);
    panel.replaceChildren(dataTable(headers,rows.slice(page*size,(page+1)*size)));
    if(pages>1) panel.append(controls);
  }
  draw();
  return panel;
}

function queryMatches(query,...values) {
  const needle=(query??'').trim().toLowerCase();
  return !needle || values.some(value=>String(value??'').toLowerCase().includes(needle));
}
function localDate(date) {
  return new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
}
function dateTime(date) {
  return new Date(date).toLocaleString('zh-CN',{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'});
}
function weekCard(root,tasks) {
  const grid=node('div');
  grid.className='week-grid';
  const monday=new Date();
  monday.setDate(monday.getDate()-(monday.getDay()+6)%7);
  for(let offset=0;offset<7;offset++){
    const date=new Date(monday);
    date.setDate(date.getDate()+offset);
    const key=localDate(date);
    const count=tasks.filter(task=>localDate(new Date(task.scheduled_at))===key).length;
    const link=node('a');
    link.href=root+'/calendar?date='+key;
    link.append(node('strong',date.toLocaleDateString('zh-CN',{weekday:'short',day:'numeric'})),node('span',count+' 项'));
    grid.append(link);
  }
  return section('本周日历',grid);
}
async function overviewWorkspace(membership,attempt,options) {
  const hid=membership.hospital_id;
  const root=roleRoot(membership);
  const results=await Promise.all([
    client.from('care_tasks').select('id,scheduled_at,status,department_id').eq('hospital_id',hid).order('scheduled_at'),
    client.from('operational_alerts').select('description,status,severity',{count:'exact'}).eq('hospital_id',hid).neq('status','resolved').order('created_at',{ascending:false}).limit(8),
    client.from('shift_handovers').select('note').eq('hospital_id',hid).order('created_at',{ascending:false}).limit(1)
  ]);
  const [tasks,alerts,handover]=results.map(unwrap);
  if(attempt!==generation)return;
  const today=tasks.filter(t=>localDate(new Date(t.scheduled_at))===localDate(new Date()));
  const recorded=today.filter(t=>t.status==='recorded').length;
  const stats=node('div');
  stats.className='quick-grid';
  const attention=results[1].count??alerts.length;
  const counts=[['今日任务',today.length,'/calendar?date='+localDate(new Date())],
    ['已完成',recorded,'/tasks?status=recorded&date='+localDate(new Date())],
    ['待处理',today.length-recorded,'/tasks?status=pending&date='+localDate(new Date())],
    ['需要关注',attention,'/alerts']];
  const nurseActions=[['待发药清单',today.length-recorded,'/tasks?status=pending',1,'q-blue'],
    ['医嘱变更报核',today.filter(task=>task.status==='review_required').length,'/tasks?status=review_required',4,'q-amber'],
    ['药品低库存上报',null,'/alerts?report=1&kind=stock',3,'q-teal'],
    ['住户拒服登记',null,'/medication',4,'q-red']];
  const icons=document.querySelector('#rail-icons').content.querySelectorAll('svg');
  for(const [caption,value,path,icon,color] of membership.role==='nurse'?nurseActions:counts){
    const a=node('a');
    a.href=root+path;
    a.className='quick-card route-link';
    const number=node('strong',value);
    number.className='stat-value';
    if (icon!==undefined) {
      const mark=node('span');
      mark.className='q-icon '+color;
      mark.setAttribute('aria-hidden','true');
      mark.append(icons[icon].cloneNode(true));
      a.append(mark);
    }
    a.append(node('span',caption));
    if(value!==null) a.append(number);
    stats.append(a);
  }
  const middle=node('div');
  middle.className='mid-grid';
  const next=tasks.filter(t=>t.status!=='recorded').slice(0,3);
  const queue=section('下一批任务',...(next.length?next.map(t=>routeLink(dateTime(t.scheduled_at)+' · '+(options[t.department_id]??'任务'),root+'/tasks/'+t.id)):[node('p','暂无待处理任务。')]));
  if(membership.role==='nurse'){
    queue.prepend(node('p','今日 '+today.length+' 项 · 已记录 '+recorded+' 项'));
    queue.append(routeLink('查看发药记录',root+'/history'));
  }
  const warnings=section('提醒与设备异常',...(alerts.length?alerts.slice(0,3).map(a=>node('p',a.description)):[node('p','暂无需要关注的异常。')]),routeLink('查看异常',root+'/alerts'));
  const change=section('班次交接',node('p',handover[0]?.note??'暂无交接备注。'),routeLink('查看交接',root+'/handover'));
  middle.append(queue,warnings,change);
  const content=node('div');
  content.className='workspace-panel';
  content.dataset.overview='';
  content.append(stats,middle,weekCard(root,tasks));
  const previous=view.querySelector('[data-overview]');
  if (previous) previous.replaceWith(content);
  else view.append(content);
}

async function operations(membership, attempt, page, departmentOptions, query) {
  const {hospital_id:hid, role}=membership;
  if (page==='inventory') {
    const [stock,transactions]=(await Promise.all([
      client.from('inventory').select('id,department_id,code,name,unit,quantity,threshold').eq('hospital_id',hid).order('name').limit(200),
      client.from('inventory_transactions').select('inventory_id,delta,balance,reason,created_at').eq('hospital_id',hid).order('created_at',{ascending:false}).limit(50)
    ])).map(unwrap);
    if(attempt!==generation)return;
    const itemOptions=Object.fromEntries(stock.map(row=>[row.id,row.code+' · '+row.name+' · '+departmentOptions[row.department_id]]));
  const filteredStock=stock.filter(row=>queryMatches(query.get('q'),row.code,row.name,departmentOptions[row.department_id]));
  const stockPanel=section('药品库存');
  if (!filteredStock.length) stockPanel.append(node('p','暂无符合条件的库存记录。'));
  else stockPanel.append(paginate(['药品','科室','可用量','低库存阈值','状态'],filteredStock.map(row=>[
    row.code+' · '+row.name, departmentOptions[row.department_id],row.quantity+' '+row.unit,
    row.threshold+' '+row.unit,row.quantity===0?'缺货':row.quantity<=row.threshold?'低库存':'有库存'
  ])));
  view.append(stockPanel);
  const low=stock.filter(row=>row.quantity<=row.threshold);
  if (low.length && role!=='nurse') view.append(section('库存提醒',...low.map(row=>
    node('p',row.name+' · '+departmentOptions[row.department_id]+' · '+row.quantity+' '+row.unit))));
  if (role==='manager' && Object.keys(departmentOptions).length) {
    view.append(form('新增库存',[
      ['did','科室','',departmentOptions],['item_code','编号','text'],['item_name','药品名称','text'],
      ['item_unit','库存单位','text'],['minimum_stock','低库存阈值','number']
    ],'保存库存',async fields=>{
      unwrap(await client.rpc('add_stock_item',{hid,...fields,minimum_stock:Number(fields.minimum_stock)}));
      await workspace(membership);
    }));
    if (stock.length) {
      let operation;
      view.append(form('库存调整',[
        ['item_id','药品','',itemOptions],['amount','数量变化（可正可负）','number'],['adjustment_reason','原因','text']
      ],'保存调整',async fields=>{
        const signature=JSON.stringify(fields);
        if (operation?.signature!==signature) operation={signature,id:crypto.randomUUID()};
        unwrap(await client.rpc('adjust_stock',{hid,...fields,amount:Number(fields.amount),operation_id:operation.id}));
        await workspace(membership);
        report('库存调整已记录。');
      }));
    }
  }
  const ledgerTitle=role==='nurse'?'我的库存操作':'库存流水';
  view.append(section(ledgerTitle,transactions.length?paginate(['项目','变化','余额','原因','时间'],transactions.map(row=>[
    itemOptions[row.inventory_id]??'库存项目',row.delta,row.balance,row.reason,new Date(row.created_at).toLocaleString()
  ])):node('p','暂无流水。')));

    return;
  }
  const alerts=unwrap(await client.from('operational_alerts').select('id,department_id,description,severity,status')
    .eq('hospital_id',hid).order('created_at',{ascending:false}).limit(50));
  if(attempt!==generation)return;
  if (Object.keys(departmentOptions).length) {
    view.append(form('上报异常',[
      ['did','科室','',departmentOptions],['kind','类型','',{equipment:'设备异常',stock:'库存异常',care:'护理流程异常',other:'其他'}],
      ['details','描述（使用虚拟数据）','text'],
      ['priority','严重程度','',{normal:'普通',high:'紧急'}]
    ],'提交异常',async ({did,kind,details,priority})=>{
      const labels={equipment:'设备异常',stock:'库存异常',care:'护理流程异常',other:'其他'};
      unwrap(await client.rpc('report_issue',{hid,did,details:labels[kind]+' · '+details,priority}));
      if (query.has('report')) history.replaceState(null,'',roleRoot(membership)+'/alerts');
      await workspace(membership);
      report('异常已提交。');
    }));
  }
  const queue=section(role==='nurse'?'我的报告':'异常与告警');
  if (!alerts.length) queue.append(node('p','暂无报告。'));
  for (const row of alerts) {
    const card=node('div');
    card.className='alert-row';
    card.append(node('strong',row.description),node('p',departmentOptions[row.department_id]+' · '+(row.severity==='high'?'紧急':'普通')+' · '+alertStatus(row.status)));
    if (role==='manager' && row.status!=='resolved') {
      const transitions=row.status==='open'?['acknowledged','resolved']:['resolved'];
      for (const state of transitions) card.append(action(state==='resolved'?'解决':'确认收到',async ()=>{
        unwrap(await client.rpc('update_operational_alert',{hid,alert_id:row.id,new_status:state}));
        await workspace(membership);
      },true));
    }
    queue.append(card);
  }
  view.append(queue);
  if (query.has('report')) {
    const trigger=view.querySelector('[data-dialog="上报异常"]');
    if (trigger) {
      trigger.click();
      const kind=formContent.querySelector('[name="kind"]');
      const details=formContent.querySelector('[name="details"]');
      if (kind && ['equipment','stock','care','other'].includes(query.get('kind'))) kind.value=query.get('kind');
      const taskId=query.get('task');
      if (details && uidPattern.test(taskId??'')) details.value='任务 '+taskId+' · ';
    } else report('暂无可用于提交异常的科室。');
  }
}

async function cabinetWorkspace(membership, attempt, departmentOptions) {
  const {hospital_id:hid, role}=membership;
  const devices=unwrap(await client.from('cabinet_devices')
    .select('id,department_id,label,mode,last_heartbeat_at,firmware,active').eq('hospital_id',hid).order('label'));
  if (attempt!==generation) return;
  const demo = role==='nurse' && membership.hospitals.code==='MM-NURSE-DEMO';
  const receipts=demo?unwrap(await client.from('cabinet_commands').select('device_id')
    .eq('hospital_id',hid).eq('requested_by',membership.user_id).eq('state','confirmed')):[];
  if (attempt!==generation) return;
  const opened=new Set(receipts.map(receipt=>receipt.device_id));
  const headers=['药柜','科室','模式','最后心跳','固件'];
  if (demo) headers.push('操作');
  const panel=section('智能药柜',devices.length?dataTable(headers,devices.map(device=>{
    const row=[device.label,departmentOptions[device.department_id]??'科室',
      device.mode==='virtual'?'虚拟':'实体遥测',
      device.last_heartbeat_at?new Date(device.last_heartbeat_at).toLocaleString():'尚无心跳',device.firmware??'—'];
    if (demo) row.push(device.mode==='virtual'&&device.active
      ? demoCabinetControl(hid,device,opened.has(device.id),attempt)
      : '不可开柜');
    return row;
  })):node('p','暂无药柜。'));
  if (demo) panel.append(node('p','演示模式。开柜操作只更新虚拟柜记录。'));
  view.append(panel);
  if (role==='hospital_admin' && Object.keys(departmentOptions).length) {
    view.append(form('登记药柜',[
      ['did','科室','',departmentOptions],['device_label','药柜名称','text'],
      ['device_mode','模式','',{virtual:'虚拟',physical:'实体遥测'}]
    ],'保存药柜',async fields=>{
      unwrap(await client.rpc('register_cabinet',{hid,...fields}));
      await workspace(membership);
    }));
    if (devices.length) {
      const options=Object.fromEntries(devices.map(device=>[device.id,device.label+' · '+device.id]));
      view.append(form('设备凭证',[
        ['did','药柜','',options],['credential_source','来源','',{cabinet:'药柜遥测',vision:'YOLO 服务'}],
        ['operation','操作','',{rotate:'签发或更换令牌',revoke:'撤销令牌'}]
      ],'应用凭证变更',async ({operation,...fields},box)=>{
        box.querySelector('.device-token')?.remove();
        if (!window.confirm(operation==='rotate'?'签发新令牌并使旧令牌失效？':'确认撤销此令牌？')) return;
        const result=unwrap(await client.rpc(operation==='rotate'?'rotate_cabinet_credential':'revoke_cabinet_credential',{hid,...fields}));
        if (attempt!==generation) return;
        if (operation==='revoke') {
          report('凭证已撤销。');
          return;
        }
        const token=node('input');
        token.readOnly=true;
        token.value=result;
        token.setAttribute('aria-label','设备令牌');
        const resultPanel=section('复制一次性显示的令牌',node('p','Device ID: '+fields.did),
          node('p','将令牌妥善保存到指定药柜或 YOLO 服务。'),token);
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
  view.append(section('最近药柜事件',events.length?dataTable(['药柜','事件','观测时间','详情'],events.map(event=>{
    const payload=event.payload;
    const details={
      heartbeat:()=>payload.firmware,
      door_state:()=>payload.compartment_id+' · '+payload.sensor_state.replaceAll('_',' '),
      vision_result:()=>'历史识别事件 · 待复核'
    };
    return [labels[event.device_id]??event.device_id,event.event_type.replaceAll('_',' '),
      new Date(event.occurred_at).toLocaleString(),details[event.event_type]?.()??'—'];
  })):node('p','暂无遥测。')));
}

function demoCabinetControl(hospitalId, device, hasOpened, attempt) {
  const controls=node('div');
  controls.className='page-tools';
  const result=node('span',hasOpened?'已有模拟开柜记录':'');
  result.setAttribute('role','status');
  let operationId;
  const open=action('打开药柜',async()=>{
    if (!window.confirm('确认模拟打开 '+device.label+'？')) return;
    operationId??=crypto.randomUUID();
    unwrap(await client.rpc('open_demo_nurse_cabinet',{
      hid:hospitalId,did:device.id,operation_id:operationId
    }));
    operationId=undefined;
    if (attempt===generation) result.textContent='虚拟柜已开启';
  });
  open.setAttribute('aria-label','打开药柜 · '+device.label);
  controls.append(open,result);
  return controls;
}

async function cabinetCommands(membership, attempt, devices) {
  const hid=membership.hospital_id;
  const commands=unwrap(await client.from('cabinet_commands')
    .select('id,device_id,compartment,desired_state,state,expires_at').eq('hospital_id',hid)
    .order('created_at',{ascending:false}).limit(25));
  if (attempt!==generation) return;
  const names=Object.fromEntries(devices.map(device=>[device.id,device.label]));
  const displayState=command=>['queued','claimed'].includes(command.state) && Date.now()>=Date.parse(command.expires_at)
    ?'已过期':({queued:'排队中',claimed:'等待传感器反馈',confirmed:'已确认',failed:'失败',expired:'已过期'})[command.state];
  const history=section('开关指令',commands.length?dataTable(['设备','格口','请求状态','结果'],
    commands.map(command=>[names[command.device_id]??command.device_id,command.compartment,command.desired_state,displayState(command)]))
    :node('p','暂无指令记录。'));
  view.append(history);
  if (membership.role!=='hospital_admin') return;
  const options=Object.fromEntries(devices.filter(device=>device.mode==='virtual').map(device=>[device.id,device.label]));
  if (!Object.keys(options).length) return;
  let operation;
  view.append(form('请求虚拟药柜开关',[
    ['did','虚拟药柜','',options],['slot','格口编号','text'],
    ['target_state','请求状态','',{open:'开',closed:'关'}],['request_reason','模拟原因','text']
  ],'提交模拟指令',async fields=>{
    if (!window.confirm('确认提交这条虚拟药柜开关请求？')) return;
    const signature=JSON.stringify(fields);
    if (operation?.signature!==signature) operation={signature,id:crypto.randomUUID()};
    unwrap(await client.rpc('request_cabinet_command_v1',{hid,operation_id:operation.id,...fields}));
    await workspace(membership);
    report('指令已进入队列。虚拟控制器响应后可刷新查看。');
  }));
}

async function shiftHandover(membership, attempt, departmentOptions) {
  const {hospital_id:hid,role}=membership;
  const entries=unwrap(await client.from('shift_handovers').select('department_id,note,created_at')
    .eq('hospital_id',hid).order('created_at',{ascending:false}).limit(50));
  if (attempt!==generation) return;
  const panel=section('班次交接',entries.length?dataTable(['科室','交接备注','记录时间'],entries.map(row=>[
    departmentOptions[row.department_id]??'科室',row.note,new Date(row.created_at).toLocaleString()
  ])):node('p','暂无交接记录。'));
  if (role!=='hospital_admin' && Object.keys(departmentOptions).length) {
    let operation;
    panel.append(form('新增交接备注',[
      ['did','科室','',departmentOptions],['details','给下一班的备注','text']
    ],'提交交接',async fields=>{
      const signature=JSON.stringify(fields);
      if (operation?.signature!==signature) operation={signature,id:crypto.randomUUID()};
      unwrap(await client.rpc('post_demo_handover',{hid,operation_id:operation.id,...fields}));
      await workspace(membership);
    }));
  }
  view.append(panel);
}

async function staffWorkspace(membership,attempt,departments,detail,query) {
  const {hospital_id:hid,role}=membership;
  const root=roleRoot(membership);
  const admin=role==='hospital_admin';
  const records=admin
    ?unwrap(await client.from('memberships').select('user_id,role,active').eq('hospital_id',hid))
    :unwrap(await client.rpc('list_demo_care_staff',{hid}));
  if(attempt!==generation)return;
  const assignments=admin ? unwrap(await client.from('department_assignments').select('department_id,user_id').eq('hospital_id',hid)) : records;
  if(attempt!==generation)return;
  const members=admin ? records : [...new Set(records.map(row=>row.user_id))].map(user_id=>({user_id,role:'nurse',active:true}));
  const departmentNames=userId=>assignments.filter(a=>a.user_id===userId).map(a=>departments[a.department_id]).filter(Boolean).join('、')||'未分配';
  const label=userId=>'成员 '+userId.slice(0,8);
  if(detail){
    const member=members.find(m=>m.user_id===detail);
    if(!member){view.append(section('找不到该成员',routeLink('返回成员目录',root+'/staff')));return;}
    const [tasks, handovers, reports]=(await Promise.all([
      client.from('care_tasks').select('id,scheduled_at,status').eq('hospital_id',hid)
        .or('primary_user.eq.'+detail+',backup_user.eq.'+detail).order('scheduled_at',{ascending:false}).limit(60),
      client.from('shift_handovers').select('note,created_at,department_id').eq('hospital_id',hid)
        .eq('author_id',detail).order('created_at',{ascending:false}).limit(20),
      client.from('operational_alerts').select('description,status,department_id').eq('hospital_id',hid)
        .eq('reported_by',detail).order('created_at',{ascending:false}).limit(20)
    ])).map(unwrap);
    if(attempt!==generation)return;
    view.append(section(label(detail),node('p',roles[member.role]+' · '+departmentNames(detail)),node('p',member.user_id),routeLink('返回成员目录',root+'/staff')));
    view.append(section('已分派任务',tasks.length?paginate(['安排时间','状态','详情'],tasks.map(task=>[
      dateTime(task.scheduled_at),taskStatus(task),routeLink('打开任务',root+'/tasks/'+task.id)
    ])):node('p','暂无任务。')));
    view.append(section('交接记录',handovers.length?paginate(['时间','科室','备注'],handovers.map(row=>[
      dateTime(row.created_at),departments[row.department_id]??'—',row.note
    ])):node('p','暂无交接记录。')));
    view.append(section('上报异常',reports.length?paginate(['科室','描述','状态'],reports.map(row=>[
      departments[row.department_id]??'—',row.description,alertStatus(row.status)
    ])):node('p','暂无上报异常。')));
    if(admin&&member.active&&detail!==membership.user_id) {
      view.append(section('成员操作',action('停用成员',async()=>{
        if(!window.confirm('停用此成员在当前医院的权限？'))return;
        unwrap(await client.rpc('deactivate_member',{target_hospital:hid,target_user:detail}));
        await workspace(membership);
      },true)));
    }
    return;
  }
  const selected=query.get('status')??'';
  const filters=node('div');
  filters.className='seg-group';
  for(const [key,caption] of [['','全部'],['active','已启用'],['inactive','已停用']]){
    if(!admin)break;
    const params=new URLSearchParams(query);
    if(key)params.set('status',key);else params.delete('status');
    const link=routeLink(caption,root+'/staff'+(params.size?'?'+params:''));
    link.className='seg-btn route-link'+(selected===key?' active':'');
    if(selected===key)link.setAttribute('aria-current','page');
    filters.append(link);
  }
  const rows=members.filter(m=>(!selected||m.active===(selected==='active'))&&queryMatches(query.get('q'),label(m.user_id),m.user_id,roles[m.role],departmentNames(m.user_id))).map(m=>[
    routeLink(label(m.user_id),root+'/staff/'+m.user_id),departmentNames(m.user_id),roles[m.role],m.active?'已启用':'已停用'
  ]);
  const roster=section(admin?'医院成员':'已分配科室的护士',filters,rows.length?paginate(['成员','科室','角色','状态'],rows):node('p','没有符合条件的成员。'));
  if(admin){
    const tools=node('div');
    tools.className='page-tools';
    roster.querySelector('.card-head').append(tools);
    tools.append(form('邀请员工',[['email','工作邮箱','email'],['role','角色','',roles]],'生成邀请',async ({email,role},box)=>{
      const token=unwrap(await client.rpc('create_staff_invite',{target_hospital:hid,target_email:email,assigned_role:role}));
      if(attempt!==generation || !box.isConnected)return;
      const field=node('input');
      field.readOnly=true;
      field.value=token;
      field.setAttribute('aria-label','一次性邀请码');
      box.querySelector('.invite-result')?.remove();
      const result=section('一次性邀请码',node('p','请私下分享给指定邮箱的员工。邀请码 48 小时内有效。'),field);
      result.classList.add('invite-result');
      box.append(result);
    }));
    if(Object.keys(departments).length&&members.some(m=>m.active)){
      const activeMembers=Object.fromEntries(members.filter(m=>m.active).map(m=>[m.user_id,label(m.user_id)+' · '+roles[m.role]]));
      tools.append(form('分配科室',[
        ['did','科室','',departments],['staff_id','成员','',activeMembers],['assigned','操作','',{yes:'授予访问',no:'撤销访问'}]
      ],'保存分配',async({did,staff_id,assigned})=>{
        unwrap(await client.rpc('set_department_assignment',{hid,did,staff_id,assigned:assigned==='yes'}));
        await workspace(membership);
      }));
    }
  }
  view.append(roster);
}
async function departmentWorkspace(membership,attempt,departments) {
  if(attempt!==generation)return;
  const hid=membership.hospital_id;
  const rows=Object.values(departments).map(name=>[name]);
  view.append(section('科室',form('新增科室',[['name','科室名称','text']],'保存科室',async({name})=>{
    unwrap(await client.rpc('add_department',{hid,department_name:name}));await workspace(membership);
  }),rows.length?paginate(['科室'],rows):node('p','暂无科室。')));
}
async function settingsWorkspace(membership,attempt) {
  const root=roleRoot(membership);
  view.append(section('机构设置',node('p',membership.hospitals.name+' · '+membership.hospitals.code),routeLink('切换机构','#/workspaces')));
  if(membership.role!=='hospital_admin')return;
  const audit=unwrap(await client.from('cloud_audit').select('action,target,actor,created_at')
    .eq('hospital_id',membership.hospital_id).order('created_at',{ascending:false}).limit(50));
  if(attempt!==generation)return;
  view.append(section('审计记录',audit.length?paginate(['操作','对象','操作者','时间'],audit.map(event=>[
    event.action,event.target,event.actor,dateTime(event.created_at)
  ])):node('p','暂无审计事件。')),routeLink('管理科室',root+'/residents'));
}
function alertStatus(status) {
  return {open:'待处理',acknowledged:'已确认',resolved:'已解决'}[status]??status;
}
function taskStatus(task) {
  return {pending:Date.parse(task.scheduled_at)<Date.now()?'待处理 · 已到期':'待处理',review_required:'待复核',recorded:'已记录'}[task.status]??task.status;
}
async function attachPhysicalBench(panel, task, attempt) {
  const args={tid:task.id};
  const fetchStatus=()=>client.rpc('nurse_physical_bench',args).then(unwrap);
  let bench;
  try { bench=await fetchStatus(); } catch { return; }
  if(!bench || attempt!==generation) return;

  const row=node('div');
  row.className='page-tools';
  const statusLine=node('span');
  statusLine.setAttribute('role','status');
  const labels={queued:'已提交，等待设备领取',claimed:'设备正在执行，等待锁传感器',
    released:'锁传感器确认已释放，请现场检查柜门',
    unconfirmed:'无法确认锁已释放，请现场检查',
    not_attempted:'设备未执行开锁，请现场检查',
    expired:'请求超时，请现场检查'};
  let operationId;
  let refreshTimer;

  const open=action('打开药柜',async()=>{
    if(!window.confirm('确认打开空柜联调设备 '+bench.device+'？')) return;
    operationId??=crypto.randomUUID();
    statusLine.textContent='正在提交开锁请求…';
    try {
      bench=unwrap(await client.rpc('nurse_physical_bench',{...args,operation_id:operationId}));
      operationId=undefined;
    } catch(error) {
      if(attempt===generation) statusLine.textContent='开锁请求未确认，可刷新后检查状态。';
      throw error;
    }
    if(attempt===generation) setTimeout(render,0);
  });
  function render() {
    if(attempt!==generation) return;
    clearTimeout(refreshTimer);
    const pending=['queued','claimed'].includes(bench.state);
    open.disabled=!bench.available||bench.claimed||pending;
    statusLine.textContent=labels[bench.state]??'等待操作';
    if(pending) refreshTimer=setTimeout(verify,2000);
  }
  async function verify() {
    if(attempt!==generation) return;
    try {
      const next=await fetchStatus();
      if(attempt!==generation) return;
      if(!next) { open.disabled=true;statusLine.textContent='设备授权已取消';return; }
      bench=next;
      render();
    } catch {
      if(attempt===generation) statusLine.textContent='暂时无法读取设备回执，请点击刷新确认。';
    }
  }
  row.append(open,statusLine);
  panel.append(section('实体药柜联调',node('p',bench.device+' · 空柜测试'),row));
  render();
}

function showTaskDetail(membership,attempt,task,context) {
  const {version,resident,outcome}=context;
  const root=roleRoot(membership);
  const headline=resident+' · '+(version?.medication_label??'用药任务');
  const panel=section(headline,node('p',dateTime(task.scheduled_at)+' · '+taskStatus(task)),
    node('p',version?'医嘱 v'+version.version+' · '+version.order_text:'医嘱详情不可用'),
    routeLink('返回任务清单',root+'/tasks'));
  const outcomes={administered:'已给药',refused:'拒服',missed:'漏服',held:'暂缓'};
  if(outcome) panel.append(node('p',outcomes[outcome.outcome]+' · '+outcome.notes));
  if(membership.role==='manager' && task.status==='review_required' && task.primary_user) {
    const latest=context.latest;
    panel.append(node('p',latest?'待复核医嘱 v'+latest.version+' · '+latest.order_text:'无法读取最新医嘱。'));
    if(latest) panel.append(action('确认更新为最新医嘱',async()=>{
      if(!window.confirm('将原定时间和护士分配重新绑定到最新医嘱？'))return;
      unwrap(await client.rpc('schedule_demo_care_task',{
        hid:membership.hospital_id,oid:task.order_id,when_at:task.scheduled_at,
        primary_staff:task.primary_user,backup_staff:task.backup_user
      }));
      await workspace(membership);
    }));
  }
  if(membership.role==='nurse' && task.status!=='recorded'){
    panel.append(routeLink('标记任务异常',root+'/alerts?report=1&kind=care&task='+task.id));
    const shot=node('div');
    shot.className='modal-actions';
    const capture=action('拍摄核验',()=>camera.open(headline,blob=>{
      if(attempt!==generation)return;
      if(previewUrl)URL.revokeObjectURL(previewUrl);
      previewUrl=URL.createObjectURL(blob);
      const image=node('img');
      image.className='accepted-photo';
      image.alt='已确认的临时照片预览';
      image.src=previewUrl;
      shot.replaceChildren(image,node('p','照片仅供预览，不保存到云端。'),action('丢弃照片',()=>{
        URL.revokeObjectURL(previewUrl);previewUrl=undefined;shot.replaceChildren();
      },true));
    }));
    panel.append(capture,shot);
    if(task.status==='pending'&&Date.parse(task.scheduled_at)<=Date.now()){
      let operation;
      panel.append(form('登记给药结果',[
        ['result','观察结果','',outcomes],['details','核对说明或原因','text']
      ],'确认登记',async fields=>{
        if(!window.confirm('确认记录这项演示任务的结果？'))return;
        const signature=JSON.stringify(fields);
        if(operation?.signature!==signature)operation={signature,id:crypto.randomUUID()};
        unwrap(await client.rpc('record_demo_care_outcome',{hid:membership.hospital_id,tid:task.id,op:operation.id,...fields}));
        await workspace(membership);
      }));
    }
  }
  view.append(panel);
  if(membership.role==='nurse' && membership.hospitals.code.startsWith('MM-BENCH-')) {
    void attachPhysicalBench(panel,task,attempt);
  }
}

async function careWorkspace(membership, attempt, departmentOptions,page,detail,query) {
  const {hospital_id:hid,role}=membership;
  const [residents, orders, versions, tasks, outcomes, staff]=(await Promise.all([
    client.from('residents').select('id,display_name,room_label,department_id').eq('hospital_id',hid).order('display_name'),
    client.from('care_orders').select('id,resident_id,department_id').eq('hospital_id',hid),
    client.from('care_order_versions').select('id,order_id,version,medication_label,order_text,reason').eq('hospital_id',hid).order('version',{ascending:false}),
    client.from('care_tasks').select('id,order_id,version_id,scheduled_at,status,primary_user,backup_user,department_id').eq('hospital_id',hid).order('scheduled_at',{ascending:false}).limit(200),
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
    return row ? row.display_name+' · '+row.room_label : '住户';
  };
  const taskLabel=task=>{
    const order=orderById.get(task.order_id);
    const version=versionById.get(task.version_id);
    return residentLabel(order?.resident_id)+' · '+(version?.medication_label??'药品')+' · '+new Date(task.scheduled_at).toLocaleString();
  };

  const root=roleRoot(membership);
  const refresh=()=>workspace(membership);
  if(page==='residents') {
    const visible=residents.filter(r=>queryMatches(query.get('q'),r.display_name,r.room_label,departmentOptions[r.department_id]));
    const care=section('住户档案',visible.length?paginate(['住户','房间','科室'],visible.map(r=>[
      r.display_name,r.room_label,departmentOptions[r.department_id]??'科室'
    ])):node('p','暂无住户。'));
    if(role==='manager' && Object.keys(departmentOptions).length) {
  care.append(form('新增演示住户',[
    ['did','科室','',departmentOptions],['resident_name','虚拟住户名称','text'],['room','房间','text']
  ],'保存住户',async fields=>{
    unwrap(await client.rpc('add_demo_resident',{hid,...fields}));
    await refresh();
  }));

    }
    view.append(care);
    return;
  }
  if(detail) {
    const task=tasks.find(t=>t.id===detail)??unwrap(await client.from('care_tasks')
      .select('id,order_id,version_id,scheduled_at,status,primary_user,backup_user,department_id').eq('hospital_id',hid).eq('id',detail).maybeSingle());
    if(attempt!==generation)return;
    if(!task) {view.append(section('任务不存在或无权访问',routeLink('返回任务清单',root+'/tasks')));return;}
    showTaskDetail(membership,attempt,task,{version:versionById.get(task.version_id),
      resident:residentLabel(orderById.get(task.order_id)?.resident_id),outcome:outcomeByTask.get(task.id),
      latest:versions.find(version=>version.order_id===task.order_id)});
    return;
  }
  const allowedStatus={pending:'待处理',recorded:'已记录',review_required:'待复核',overdue:'已到期'};
  const params=new URLSearchParams(query);
  const selected=page==='history'?'recorded':page==='medication'?'pending':query.get('status')??'';
  const tabs=node('div');
  tabs.className='seg-group';
  for(const [value,label] of Object.entries({'':'全部',...allowedStatus})){
    if(page==='medication'||page==='history')break;
    const tabParams=new URLSearchParams(params);
    if(value)tabParams.set('status',value);else tabParams.delete('status');
    const a=routeLink(label,root+'/'+page+(tabParams.size?'?'+tabParams:''));
    a.className='seg-btn route-link'+(value===selected?' active':'');
    if (value===selected) a.setAttribute('aria-current','page');
    tabs.append(a);
  }
  const filterBar=node('div');
  filterBar.className='page-tools';
  for (const [name,label,choices] of [
    ['date','日期',null],['department','科室',departmentOptions],
    ...(role==='manager'&&staff.length?[['nurse','护士',Object.fromEntries(staff.map(a=>[a.user_id,'成员 '+a.user_id.slice(0,8)]))]]:[])
  ]) {
    const field=node('label',label+' ');
    const input=node(choices?'select':'input');
    if(choices){
      for(const [key,caption] of Object.entries({'':'全部',...choices})){
        const option=node('option',caption);option.value=key;input.append(option);
      }
    }else input.type='date';
    input.value=params.get(name)??'';
    input.onchange=()=>{
      if(input.value)params.set(name,input.value);else params.delete(name);
      location.hash=root+'/'+page+(params.size?'?'+params:'');
    };
    field.append(input);filterBar.append(field);
  }
  if(page==='calendar')view.append(weekCard(root,tasks));
  const listed=tasks.filter(t=>{
    const matchStatus=selected==='overdue'?t.status==='pending' && Date.parse(t.scheduled_at)<Date.now():
      !selected || (selected==='pending'?t.status!=='recorded':t.status===selected);
    return matchStatus&&(!params.get('date')||localDate(new Date(t.scheduled_at))===params.get('date'))
      &&(!params.get('department')||t.department_id===params.get('department'))
      &&(!params.get('nurse')||[t.primary_user,t.backup_user].includes(params.get('nurse')))
      &&queryMatches(params.get('q'),taskLabel(t),departmentOptions[t.department_id]);
  });
  const care=section(page==='history'?'已记录任务':'用药任务',filterBar);
  if(tabs.childElementCount)care.append(tabs);
  if(!listed.length) care.append(node('p','暂无符合条件的任务。'));
  else if(role==='nurse'){
    const list=node('div');
    let current=0;
    const draw=()=>{
      list.replaceChildren();
      for(const t of listed.slice(current*10,current*10+10)){
        const row=node('div');row.className='task-item';
        const desc=node('div');desc.className='task-left';
        const heading=node('div',taskLabel(t));heading.className='task-title';
        const meta=node('div',taskStatus(t));meta.className='task-meta';
        desc.append(heading,meta);
        row.append(desc,routeLink('查看任务',root+'/tasks/'+t.id,true));
        list.append(row);
      }
      if(listed.length>10){
        const p=node('div');p.className='page-tools';
        const previous=action('上一页',()=>{current--;draw();},true), next=action('下一页',()=>{current++;draw();},true);
        previous.disabled=current===0;next.disabled=(current+1)*10>=listed.length;
        p.append(previous,node('span',(current+1)+' / '+Math.ceil(listed.length/10)),next);
        list.append(p);
      }
    };
    draw();care.append(list);
  }else care.append(paginate(['任务','医嘱','状态','详情'],listed.map(t=>[
    taskLabel(t),versionById.get(t.version_id)?.order_text??'—',taskStatus(t),routeLink('查看任务',root+'/tasks/'+t.id)
  ])));
  view.append(care);
  if (role!=='manager'||page!=='tasks') return;
  if (!Object.keys(departmentOptions).length) {
    care.append(node('p','请先由医院管理员创建科室。'));
    return;
  }
  if (!residents.length) return;
  const residentsOptions=Object.fromEntries(residents.map(r=>[r.id,residentLabel(r.id)]));
  const orderOptions=Object.fromEntries(orders.map(order=>{
    const version=versions.find(v=>v.order_id===order.id);
    return [order.id,residentLabel(order.resident_id)+' · '+(version?.medication_label??'医嘱')+' · v'+(version?.version??'—')];
  }));
  const orderFields=[['medication','药品名称','text'],['instructions','演示医嘱说明','text'],['change_reason','原因','text']];
  care.append(form('新增演示医嘱',[['rid','住户','',residentsOptions],...orderFields],'保存医嘱',async fields=>{
    unwrap(await client.rpc('save_demo_order_version',{hid,existing_order:null,...fields}));
    await refresh();
  }));
  if (!orders.length) return;
  care.append(form('新增医嘱版本',[['existing_order','医嘱','',orderOptions],...orderFields],'保存版本',async fields=>{
    unwrap(await client.rpc('save_demo_order_version',{hid,rid:orderById.get(fields.existing_order).resident_id,...fields}));
    await refresh();
  }));
  care.append(section('医嘱版本历史',paginate(['住户','药品','版本','医嘱说明','原因'],versions.map(version=>[
    residentLabel(orderById.get(version.order_id)?.resident_id),version.medication_label,version.version,version.order_text,version.reason
  ]))));
  if (!staff.length) {
    care.append(node('p','请先为科室分配护士。'));
    return;
  }
  const staffOptions=Object.fromEntries(staff.map(row=>[row.user_id,row.user_id]));
  care.append(form('安排或复核任务',[
    ['oid','医嘱','',orderOptions],['when_at','时间（浏览器时区）','datetime-local'],
    ['primary_staff','主班护士','',staffOptions],['backup_staff','备用护士','',{none:'无备用',...staffOptions}]
  ],'保存任务',async fields=>{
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
    for (const value of values) {
      const cell=row.insertCell();
      if (value instanceof Node) cell.append(value);
      else cell.textContent=value;
    }
  }
  container.append(table);
  return container;
}

async function load() {
  clearWorkspace();
  report();
  const attempt = ++generation;
  view.replaceChildren(node('p','正在加载工作区…'));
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

  if (!user) { authScreen(); return; }
  if (recovery) { recoveryScreen(); return; }
  const responses=await Promise.all([
    client.from('memberships').select('hospital_id,user_id,role,hospitals(name,code)').eq('user_id',user.id).eq('active',true),
    client.from('hospital_applications').select('id,name,contact_email,status,applicant').order('submitted_at',{ascending:false}),
    client.rpc('is_platform_admin')
  ]);
  if (attempt!==generation) return;
  const [memberships,applications,isAdmin]=responses.map(unwrap);
  const parts=location.hash.split('?')[0].replace(/^#\//,'').split('/');
  if (parts[0]==='nurse'||parts[0]==='hospital') {
    const [,hospitalId,page='overview',detail]=parts;
    const membership=memberships.find(m=>m.hospital_id===hospitalId&&(parts[0]==='nurse')===(m.role==='nurse'));
    if (!membership || (detail && (!uidPattern.test(detail)||!['tasks','staff'].includes(page))) || parts.length>4) {showForbidden();return;}
    await workspace(membership,page,detail);
    return;
  }
  if (parts[0]==='approvals'&&!isAdmin) {showForbidden();return;}
  view.replaceChildren(node('h2',parts[0]==='approvals'?'机构审批':parts[0]==='onboarding'?'注册或加入机构':'选择工作区'));
  const links=node('div');links.className='page-tools';
  links.append(routeLink('工作区','#/workspaces'),routeLink('注册或加入机构','#/onboarding'));
  if (isAdmin) links.append(routeLink('机构审批','#/approvals'));
  links.append(action('退出登录',async ()=>{unwrap(await client.auth.signOut());await load();},true));
  view.append(links);
  if (parts[0]==='onboarding') {
  view.append(section('机构申请与员工邀请',form('注册医院',[['organization_name','医院名称','text']],'提交申请',async fields=>{
    unwrap(await client.rpc('apply_for_hospital',fields));
    await load();
    report('申请已提交审批。');
  }),form('加入医院',[['invite_token','一次性邀请码','text']],'接受邀请',async fields=>{
    unwrap(await client.rpc('accept_staff_invite',{invite_token:fields.invite_token.trim()}));
    await load();
  })));

    return;
  }
  if (parts[0]==='approvals') {
    if (!applications.length) view.append(node('p','暂无机构申请。'));
  for (const request of applications) {
    const card=section(request.name,node('p',request.contact_email+' · '+request.status));
    if (isAdmin && request.status==='pending') {
      for (const approve of [true,false]) card.append(action(approve?'批准机构':'拒绝申请',async ()=>{
        unwrap(await client.rpc('review_hospital',{application_id:request.id,approve}));
        await load();
      },!approve));
    }
    view.append(card);
  }

    return;
  }
  for (const membership of memberships) {
    view.append(section(membership.hospitals.name,node('p',membership.hospitals.code+' · '+roles[membership.role]),
      routeLink('打开工作区',roleRoot(membership)+'/overview',true)));
  }
  if (!memberships.length) view.append(section('尚未加入医院',node('p','提交机构申请，或使用收到的一次性邀请码。'),routeLink('注册或加入机构','#/onboarding')));
}
window.addEventListener('hashchange',()=>{ if (client) void load(); });

if (!supabaseUrl || !supabasePublishableKey) {
  view.replaceChildren(node('h2','连接测试项目'),node('p','请在配置文件中设置 Supabase 测试项目。'));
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
        releasePage();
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
