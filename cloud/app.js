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
  const indicator=document.querySelector('#sidebar-connection');
  indicator.textContent=navigator.onLine?'● 网络可用':'● 当前离线';
  indicator.toggleAttribute('data-offline',!navigator.onLine);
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
  (formDialog.open ? dialogStatus : document.querySelector('#drawer-status') ?? status).textContent = message;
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
function form(title, fields, label, callback, {inline=false}={}) {
  const box = node('form');
  box.className='form-fields';
  if (!activeContext) box.append(node('h3',title));
  for (const [name, caption, type, choices] of fields) {
    const field = node('label', caption);
    const input = node(choices ? 'select' : type==='textarea'?'textarea':'input');
    input.name = name;
    input.required = true;
    if (choices) {
      if (inline) { const prompt=node('option','请选择'); prompt.value=''; prompt.disabled=true; prompt.selected=true; input.append(prompt); }
      for (const [value,text] of Object.entries(choices)) {
        const option = node('option',text);
        option.value = value;
        input.append(option);
      }
    } else {
      if (type==='textarea') { input.rows=3;input.minLength=3;input.maxLength=300; }
      else input.type = type;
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
  if (!activeContext || inline) return box;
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
const sidebar=document.querySelector('#sidebar');
const navToggle=document.querySelector('#nav-toggle');
const navBackdrop=document.querySelector('#nav-backdrop');
const refreshButton=document.querySelector('#workspace-refresh');
let taskDrawer;
let drawerReturn;
let detailOrigin;
let restoreTaskFocus;
function setMenu(open, restore=false) {
  sidebar.classList.toggle('mobile-open',open);
  document.body.classList.toggle('menu-open',open);
  navBackdrop.hidden=!open;
  navToggle.setAttribute('aria-expanded',String(open));
  if(open) navigation.querySelector('a[aria-current], a')?.focus();
  if(restore) navToggle.focus();
}
navToggle.onclick=()=>setMenu(!sidebar.classList.contains('mobile-open'));
navBackdrop.onclick=()=>setMenu(false,true);
const compactNav=matchMedia('(max-width:950px)');
compactNav.addEventListener('change',()=>setMenu(false));
document.addEventListener('keydown',event=>{
  if (document.querySelector('dialog[open]')) return;
  if(event.key==='Escape'){
    if(sidebar.classList.contains('mobile-open')) setMenu(false,true);
    else if(taskDrawer?.isConnected) drawerReturn.click();
  }
  if(event.key==='Tab'&&taskDrawer?.isConnected&&matchMedia('(max-width:690px)').matches){
    const items=[...taskDrawer.querySelectorAll('a[href],button,input,select,textarea')].filter(element=>!element.disabled&&element.getClientRects().length);
    const first=items[0], last=items.at(-1);
    if(first&&(!taskDrawer.contains(document.activeElement)||document.activeElement===(event.shiftKey?first:last))){
      event.preventDefault();
      (event.shiftKey?last:first).focus();
    }
  }
});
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
const commonPages={overview:['工作台',0],tasks:['给药任务',1],calendar:['日历与排班',5],residents:['我的住户',2],
  inventory:['药品库存',3],devices:['药柜状态',6],alerts:['异常上报',7],handover:['班次交接',8],history:['历史记录',9],
  medication:['给药任务',1]};
const hospitalPages={overview:['工作台',0],staff:['护士管理',2],tasks:['医嘱与任务',1],residents:['科室与住户',2],
  calendar:['日历与排班',5],inventory:['库存管理',3],devices:['智能药柜',6],alerts:['异常审核',7],
  handover:['班次交接',8],settings:['设置与审计',10]};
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
  taskDrawer=undefined;
  drawerReturn=undefined;
  document.body.classList.remove('detail-open');
  setMenu(false);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl=undefined;
  document.querySelector('#account-menu').open=false;
}
window.addEventListener('pagehide',releasePage);

function clearWorkspace() {
  releasePage();
  activeContext=undefined;
  sidebar.hidden=navToggle.hidden=true;
  document.body.classList.remove('workspace-open');
  navigation.replaceChildren();
  orgTitle.textContent='ManageMed';
  workspaceActions.hidden=true;
  document.querySelector('#workspace-role').textContent='';
  document.querySelector('#demo-indicator').hidden=true;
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
function icon(index) {
  const glyph=document.querySelector('#rail-icons').content.querySelectorAll('svg')[index].cloneNode(true);
  glyph.setAttribute('aria-hidden','true');
  return glyph;
}

function showWorkspace(membership, page, pages) {
  const root=roleRoot(membership);
  const role=roles[membership.role];
  const isNurse=membership.role==='nurse';
  const demo=/^(MM-NURSE-DEMO$|MM-BENCH-)/.test(membership.hospitals.code);
  orgTitle.textContent=membership.hospitals.name;
  document.querySelector('#workspace-role').textContent='/ '+role+'端';
  document.querySelector('#demo-indicator').hidden=!demo;
  document.querySelector('#sidebar-hospital').textContent=membership.hospitals.name;
  document.querySelector('#sidebar-scope').textContent=role;
  document.querySelector('#account-role').textContent=role+'账户';
  document.querySelector('#account-initial').textContent=isNurse?'N':membership.role==='manager'?'M':'A';
  workspaceActions.hidden=sidebar.hidden=navToggle.hidden=signout.hidden=false;
  document.body.classList.add('workspace-open');
  view.className='workspace-panel';
  navigation.replaceChildren();
  const workKeys=isNurse?['overview','tasks','calendar','residents']:['overview','staff','tasks','residents','calendar'];
  const active=page==='medication'?'tasks':page;
  for (const [label,keys] of [['工作',workKeys],['运营',Object.keys(pages).filter(key=>!workKeys.includes(key)&&key!=='medication'&&
    (key!=='settings'||membership.role==='hospital_admin'))]]) {
    const group=node('div');
    group.className='side-group';
    group.append(node('p',label));
    for (const key of keys) {
      const [caption,glyph]=pages[key];
      const link=node('a');
      link.href=root+'/'+key;
      link.className='side-btn'+(key===active?' active':'');
      if(key===active) link.setAttribute('aria-current','page');
      link.append(icon(glyph),node('span',caption));
      link.addEventListener('click',()=>setMenu(false,sidebar.classList.contains('mobile-open')));
      group.append(link);
    }
    navigation.append(group);
  }
  refreshButton.onclick=()=>busy(refreshButton,()=>workspace(membership));
  const heading=node('div');
  heading.className='greeting-row';
  const headingText=node('div');
  let title=pages[page][0];
  if(page==='overview')title=isNurse?'护士工作台':'医院工作台';
  const sub=node('p',localDate(new Date()));
  sub.className='date-sub';
  headingText.append(node('h1',title),sub);
  heading.append(headingText);
  if(page==='overview') heading.append(isNurse
    ? routeLink('查看给药任务',root+'/tasks',true)
    : membership.role==='manager' ? routeLink('分配任务',root+'/tasks?assign=1',true)
      : routeLink('管理成员',root+'/staff',true));
  else if(isNurse&&(page==='tasks'||page==='medication')) heading.append(routeLink('异常上报',root+'/alerts?report=1'));
  else if(isNurse&&page==='inventory') heading.append(routeLink('上报低库存',root+'/alerts?report=1&kind=stock'));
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
    const scope=membership.role==='nurse'?(depts.map(row=>row.name).join('、')||'暂无分配科室'):membership.hospitals.name;
    view.querySelector('.date-sub').textContent=new Date().toLocaleDateString('zh-CN',{dateStyle:'full'})+' · '+scope;
    document.querySelector('#sidebar-scope').textContent=roles[membership.role]+' · '+(membership.role==='nurse'?scope:'云端管理');
    if (page==='staff') await staffWorkspace(membership,attempt,options,detail,query);
    else if (page==='devices') await cabinetWorkspace(membership,attempt,options);
    else if (page==='handover') await shiftHandover(membership,attempt,options);
    else if (page==='settings') await settingsWorkspace(membership,attempt);
    else if (page==='overview') {
      await overviewWorkspace(membership,attempt,options,query);
      if (attempt!==generation) return;
      const refetch=async()=>{
        if (document.hidden || !navigator.onLine || generation!==attempt || view.contains(document.activeElement)) return;
        try { await overviewWorkspace(membership,attempt,options,query); }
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
    if(attempt===generation&&restoreTaskFocus&&!detail){
      const remembered=restoreTaskFocus;
      restoreTaskFocus=undefined;
      if(remembered.hash===location.hash){
        document.querySelector('[data-task-link="'+remembered.taskId+'"]')?.focus({preventScroll:true});
        scrollTo(0,remembered.scroll);
      }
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
const taskFields='id,order_id,version_id,scheduled_at,status,primary_user,backup_user,department_id';
const taskFilters={pending:'待处理',recorded:'已记录',overdue:'逾期',review_required:'待复核'};
const outcomes={administered:'已给药',refused:'拒服',missed:'漏服',held:'暂缓'};

async function readRows(build) {
  const result=[];
  for (let offset=0;;) {
    const response=await build().range(offset,offset+99);
    const rows=unwrap(response);
    result.push(...rows);
    offset+=rows.length;
    if (!rows.length || (response.count==null?rows.length<100:offset>=response.count)) return result;
  }
}

function readTasks(hid,start,end) {
  return readRows(()=>{
    let q=client.from('care_tasks').select(taskFields,{count:'exact'}).eq('hospital_id',hid);
    if(start) q=q.gte('scheduled_at',start).lt('scheduled_at',end);
    return q.order('scheduled_at').order('id');
  });
}

function careLookups(hid) {
  return Promise.all([
    readRows(()=>client.from('residents').select('id,display_name,room_label,department_id',{count:'exact'}).eq('hospital_id',hid).order('display_name').order('id')),
    readRows(()=>client.from('care_orders').select('id,resident_id,department_id',{count:'exact'}).eq('hospital_id',hid).order('id')),
    readRows(()=>client.from('care_order_versions').select('id,order_id,version,medication_label,order_text,reason',{count:'exact'}).eq('hospital_id',hid).order('version',{ascending:false}).order('id'))
  ]);
}

function taskRecords(residents,orders,versions,departmentOptions) {
  const residentById=new Map(residents.map(row=>[row.id,row]));
  const orderById=new Map(orders.map(row=>[row.id,row]));
  const versionById=new Map(versions.map(row=>[row.id,row]));
  return task=>{
    const order=orderById.get(task.order_id);
    const resident=residentById.get(order?.resident_id);
    return {resident:resident?.display_name??'住户详情不可用', room:resident?.room_label, order,
      version:versionById.get(task.version_id), department:departmentOptions[task.department_id]};
  };
}

function dayAt(key) { return new Date(key+'T00:00:00'); }
function dayPlus(date,n) { const next=new Date(date); next.setDate(next.getDate()+n); return next; }
function todayKey() { return localDate(new Date()); }
function timeLabel(value) { return new Date(value).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}); }
function overdue(task,now) { return task.status==='pending' && Date.parse(task.scheduled_at)<now; }
function matchesStatus(task,status,now) {
  if(status==='overdue') return overdue(task,now);
  if(status==='pending') return task.status!=='recorded';
  return !status || task.status===status;
}
function countsFor(tasks,now) {
  const recorded=tasks.filter(task=>task.status==='recorded').length;
  return {total:tasks.length,recorded,pending:tasks.length-recorded,
    overdue:tasks.filter(task=>overdue(task,now)).length,
    review_required:tasks.filter(task=>task.status==='review_required').length};
}

function pill(label,tone='neutral') {
  const item=node('span',label);
  item.className='pill pill-'+tone;
  return item;
}
function taskPill(task,now=Date.now()) {
  return pill(taskStatus(task,now),overdue(task,now)?'overdue':task.status);
}
function textLink(label,href) {
  const link=node('a',label);
  link.href=href;
  link.className='text-link';
  return link;
}
function linkedSection(title,link,...content) {
  const panel=section(title,...content);
  panel.querySelector('.card-head').append(link);
  return panel;
}

function hashWith(path,params) { return path+(params.size?'?'+params:''); }
function setQuery(path,query,key,value) {
  const params=new URLSearchParams(query);
  if(value) params.set(key,value); else params.delete(key);
  if(key!=='p'&&key!=='day')params.delete('p');
  return hashWith(path,params);
}
function taskLink(label,root,task,query,asText=false) {
  const params=new URLSearchParams(query);
  params.delete('assign');
  const current=location.hash;
  params.set('back',current.split('?')[0].split('/').length>4 ? returnToTaskList(root,params) : current);
  const url=hashWith(root+'/tasks/'+task.id,params);
  const link=(asText?textLink:routeLink)(label,url);
  link.dataset.taskLink=task.id;
  link.addEventListener('click',event=>{
    if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey) return;
    detailOrigin={hash:params.get('back'),target:url,taskId:task.id,scroll:window.scrollY};
  });
  return link;
}
function returnToTaskList(root,query) {
  const back=query.get('back');
  if(back?.startsWith(root+'/')&&['overview','tasks','calendar','medication','history'].includes(back.split('?')[0].slice(root.length+1))) return back;
  const params=new URLSearchParams(query);
  params.delete('back');
  return hashWith(root+'/tasks',params);
}

function statCards(root,date,counts,nurses) {
  const panel=node('div');
  panel.className='stat-grid';
  const taskPath=status=>hashWith(root+'/tasks',new URLSearchParams(status?{date,status}:{date}));
  const items=[['今日任务',counts.total,taskPath(''),1,'today'],
    ['已记录结果',counts.recorded,taskPath('recorded'),11,'recorded'],
    ['待处理',counts.pending,taskPath('pending'),9,'pending']];
  if(nurses===undefined)items.push(['逾期 · 含于待处理',counts.overdue,taskPath('overdue'),7,'overdue']);
  else items.unshift(['护士成员',nurses,root+'/staff',2,'staff']);
  for(const [name,value,href,glyph,color] of items){
    const card=textLink('',href);
    card.className='card stat-card stat-'+color;
    const body=node('div');
    const caption=node('span',name);caption.className='muted';
    body.append(caption,node('strong',value));
    const mark=node('span');mark.className='stat-icon';mark.append(icon(glyph));
    card.append(body,mark);
    panel.append(card);
  }
  return panel;
}

function statusTabs(path,params,choices,selected,counts) {
  const tabs=node('nav');
  tabs.className='seg-group';
  tabs.setAttribute('aria-label','任务状态');
  for(const value of choices){
    const label=(taskFilters[value]??'全部')+(counts?' '+counts[value||'total']:'');
    const link=textLink(label,setQuery(path,params,'status',value));
    link.className='seg-btn'+(selected===value?' active':'');
    if(selected===value)link.setAttribute('aria-current','page');
    tabs.append(link);
  }
  return tabs;
}

function taskTable(tasks,root,query,describe,{summary=false,selected}={}) {
  const rows=tasks.map(task=>{
    const info=describe(task);
    const identity=node('div');
    identity.append(node('strong',info.resident));
    const context=node('span',[info.room,info.department].filter(Boolean).join(' · '));
    context.className='text-muted';if(context.textContent)identity.append(context);
    const time=summary?timeLabel(task.scheduled_at):dateTime(task.scheduled_at);
    return [time,identity,info.version?.medication_label??'药品详情不可用',
      info.version?.order_text??'医嘱详情不可用',taskPill(task),
      taskLink(summary?'查看':'查看详情',root,task,query)];
  });
  const table=dataTable(['计划时间','住户 / 科室','药品','医嘱内容','状态','操作'],rows);
  table.classList.add('task-table');
  if(summary) table.classList.add('summary-table');
  table.querySelectorAll('tbody tr').forEach((row,index)=>{
    const link=rows[index].at(-1);
    row.dataset.task=tasks[index].id;
    if(tasks[index].id===selected)row.dataset.selected='';
    row.onclick=event=>{if(!event.target.closest('a,button')) link.click();};
  });
  return table;
}

function weekDays(date) {
  const day=dayAt(date);
  const first=dayPlus(day,-(day.getDay()+6)%7);
  return Array.from({length:7},(_,index)=>dayPlus(first,index));
}
function weekLinks(days,selected,href) {
  const grid=node('div');
  grid.className='week-grid';
  for (const day of days) {
    const key=localDate(day);
    const link=textLink('',href(key));
    link.setAttribute('aria-label',key);
    if(key===selected)link.setAttribute('aria-current','date');
    link.append(node('span',day.toLocaleDateString('zh-CN',{weekday:'short'})),node('strong',day.getDate()));
    grid.append(link);
  }
  return grid;
}
function weekCard(root,selected,query) {
  const date=/^\d{4}-\d\d-\d\d$/.test(selected??'')&&!Number.isNaN(+dayAt(selected))?selected:todayKey();
  return section('本周日历',weekLinks(weekDays(date),date,key=>setQuery(root+'/calendar',query,'date',key)));
}
function summaryLine(label,link) {
  const row=node('div');
  row.className='summary-line';
  row.append(node('span',label));
  if(link)row.append(link);
  return row;
}

async function overviewWorkspace(membership,attempt,options,query) {
  const hid=membership.hospital_id;
  const root=roleRoot(membership);
  const date=todayKey();
  const days=weekDays(date);
  const nurse=membership.role==='nurse';
  const range=nurse?[days[0],dayPlus(days[6],1)]:[dayAt(date),dayPlus(dayAt(date),1)];
  const [tasks,[residents,orders,versions],alerts,handover,people,assignments,devices]=await Promise.all([
    readTasks(hid,...range.map(day=>day.toISOString())),
    careLookups(hid),
    client.from('operational_alerts').select('description,status,severity',{count:'exact'}).eq('hospital_id',hid).neq('status','resolved').order('created_at',{ascending:false}).limit(2),
    client.from('shift_handovers').select('note,department_id,created_at').eq('hospital_id',hid).order('created_at',{ascending:false}).limit(1),
    nurse?[]:membership.role==='manager'?client.rpc('list_demo_care_staff',{hid}):
      readRows(()=>client.from('memberships').select('user_id',{count:'exact'}).eq('hospital_id',hid).eq('role','nurse').eq('active',true).order('user_id')),
    membership.role==='hospital_admin'?readRows(()=>client.from('department_assignments').select('department_id,user_id',{count:'exact'}).eq('hospital_id',hid).order('user_id').order('department_id')):[],
    nurse?[]:readRows(()=>client.from('cabinet_devices').select('mode',{count:'exact'}).eq('hospital_id',hid).eq('active',true).order('id'))
  ]);
  if(attempt!==generation)return;
  const today=tasks.filter(task=>localDate(new Date(task.scheduled_at))===date);
  const now=Date.now();
  const counts=countsFor(today,now);
  const describe=taskRecords(residents,orders,versions,options);
  const reporting=unwrap(alerts);
  const note=unwrap(handover)[0];
  const content=node('div');
  content.className='workspace-panel';
  content.dataset.overview='';
  const grid=node('div');
  grid.className='dashboard-grid';
  const dayParams=new URLSearchParams({date});
  const allToday=hashWith(root+'/tasks',dayParams);
  const checkLink=textLink('查看',setQuery(root+'/tasks',dayParams,'status','review_required'));
  if(nurse){
    content.append(statCards(root,date,counts));
    const selected=['pending','recorded','overdue'].includes(query.get('status'))?query.get('status'):'pending';
    const matching=today.filter(task=>matchesStatus(task,selected,now));
    const filteredList=setQuery(root+'/tasks',dayParams,'status',selected);
    const queue=linkedSection('今日给药任务',textLink('全部任务 →',allToday),
      statusTabs(root+'/overview',query,['pending','recorded','overdue'],selected,counts),
      matching.length?taskTable(matching.slice(0,4),root,new URLSearchParams({date,status:selected}),describe,{summary:true})
        :node('p','今天没有符合此状态的任务。'));
    if(matching.length>4)queue.append(textLink('查看其余 '+(matching.length-4)+' 项',filteredList));
    const keys=days.map(localDate);
    const picked=keys.includes(query.get('day'))?query.get('day'):date;
    const scheduled=tasks.filter(task=>localDate(new Date(task.scheduled_at))===picked);
    const agenda=linkedSection(picked===date?'今日日程':'所选日日程',textLink('日历 →',root+'/calendar?date='+picked),
      node('strong',dayAt(picked).toLocaleDateString('zh-CN',{year:'numeric',month:'long'})),
      weekLinks(days,picked,key=>setQuery(root+'/overview',query,'day',key)));
    for(const task of scheduled.slice(0,3)) {
      const row=node('div');row.className='agenda-row';
      const info=describe(task);
      row.append(node('strong',timeLabel(task.scheduled_at)),taskLink(info.resident+' · '+(info.version?.medication_label??'给药任务'),
        root,task,new URLSearchParams({date:picked}),true));
      agenda.append(row);
    }
    if(!scheduled.length)agenda.append(node('p','所选日期暂无给药任务。'));
    if(scheduled.length>3)agenda.append(textLink('查看当日全部 '+scheduled.length+' 项',root+'/calendar?date='+picked));
    const warning=linkedSection('需要关注',textLink('全部异常 →',root+'/alerts'));
    if(counts.review_required)warning.append(summaryLine(counts.review_required+' 项今日任务待复核',checkLink));
    for(const alert of reporting.slice(0,counts.review_required?1:2))warning.append(summaryLine(alert.description,textLink('查看',root+'/alerts')));
    if(!counts.review_required&&!reporting.length)warning.append(node('p','暂无需要关注的事项。'));
    const hand=linkedSection('班次交接',textLink('全部交接 →',root+'/handover'));
    if(note) {
      const detail=node('p',note.note);detail.className='handover-summary';
      hand.append(node('strong',(options[note.department_id]??'最近交接')+(note.created_at?' · '+timeLabel(note.created_at):'')),detail);
    } else hand.append(node('p','暂无交接记录。'));
    grid.append(queue,agenda,warning,hand);
  } else {
    const staffRows=membership.role==='manager'?unwrap(people):assignments;
    const staffIds=[...new Set((membership.role==='manager'?staffRows:people).map(row=>row.user_id))];
    content.append(statCards(root,date,counts,staffIds.length));
    const roster=linkedSection('护士与任务概况',textLink('护士管理 →',root+'/staff'));
    const rows=staffIds.slice(0,4).map(id=>{
      const own=today.filter(task=>[task.primary_user,task.backup_user].includes(id));
      const departments=staffRows.filter(a=>a.user_id===id).map(a=>options[a.department_id]).filter(Boolean);
      return ['成员 '+id.slice(0,8),departments.join('、')||'未分配',own.filter(task=>task.status==='recorded').length+' / '+own.length,
        textLink('查看',root+'/staff/'+id)];
    });
    roster.append(rows.length?dataTable(['护士成员','科室','已记录 / 分配','操作'],rows):node('p','暂无授权范围内的护士成员。'));
    const review=linkedSection('待跟进事项',textLink('异常列表 →',root+'/alerts'),
      summaryLine(counts.review_required+' 项今日医嘱待复核',checkLink),
      summaryLine(counts.overdue+' 项今日逾期任务',textLink('查看',setQuery(root+'/tasks',dayParams,'status','overdue'))));
    review.append(summaryLine((alerts.count??reporting.length)+' 条待跟进异常',textLink('查看',root+'/alerts')));
    const allocation=linkedSection('今日任务分配',textLink('全部任务 →',allToday));
    for(const task of today.slice(0,2)) {
      const info=describe(task);
      allocation.append(summaryLine(timeLabel(task.scheduled_at)+' · '+(info.department??'未显示科室')+' · '+info.resident,
        taskLink('查看',root,task,dayParams,true)));
    }
    if(!today.length)allocation.append(node('p','今天暂无分派任务。'));
    const virtual=devices.filter(device=>device.mode==='virtual').length;
    const physical=devices.filter(device=>device.mode==='physical').length;
    const cabinet=linkedSection('药柜状态',textLink('智能药柜 →',root+'/devices'),
      node('strong',virtual+' 台虚拟药柜 · '+physical+' 台实体设备'));
    if(virtual)cabinet.append(node('p','虚拟柜记录为模拟事件。'));
    grid.append(roster,review,allocation,cabinet);
  }
  content.append(grid);
  const previous=view.querySelector('[data-overview]');
  if(previous)previous.replaceWith(content);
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
  const stockPanel=section('药品库存',searchField(roleRoot(membership)+'/inventory',query,'搜索药品'));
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
  const requestedTask=query.get('task');
  const candidateTask=query.has('report')&&uidPattern.test(requestedTask??'')
    ?unwrap(await client.from('care_tasks').select('id,department_id').eq('hospital_id',hid).eq('id',requestedTask).maybeSingle())
    :null;
  if(attempt!==generation)return;
  const reportTask=candidateTask&&Object.hasOwn(departmentOptions,candidateTask.department_id)?candidateTask:null;
  const reportDepartments=reportTask
    ?{[reportTask.department_id]:departmentOptions[reportTask.department_id]}:departmentOptions;
  if (Object.keys(reportDepartments).length) {
    view.append(form('上报异常',[
      ['did','科室','',reportDepartments],['kind','类型','',{equipment:'设备异常',stock:'库存异常',care:'护理流程异常',other:'其他'}],
      ['details','描述（使用虚拟数据）','text'],
      ['priority','严重程度','',{normal:'普通',high:'紧急'}]
    ],'提交异常',async ({did,kind,details,priority})=>{
      const labels={equipment:'设备异常',stock:'库存异常',care:'护理流程异常',other:'其他'};
      const linked=reportTask?'任务 '+reportTask.id+' · ':'';
      unwrap(await client.rpc('report_issue',{hid,did,details:labels[kind]+' · '+linked+details,priority}));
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
    if (requestedTask&&!reportTask){report('该任务不存在或无权访问，可从异常列表提交一般报告。');return;}
    if (trigger) {
      trigger.click();
      const kind=formContent.querySelector('[name="kind"]');
      if (kind && ['equipment','stock','care','other'].includes(query.get('kind'))) kind.value=query.get('kind');
      if (reportTask) {
        const context=node('p','关联任务 '+reportTask.id);
        context.className='muted';
        formContent.prepend(context);
      }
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
  const roster=section(admin?'医院成员':'已分配科室的护士',searchField(root+'/staff',query,'搜索成员或科室'),filters,rows.length?paginate(['成员','科室','角色','状态'],rows):node('p','没有符合条件的成员。'));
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
function taskStatus(task,now=Date.now()) {
  return {pending:overdue(task,now)?'逾期待处理':'待处理',review_required:'待复核',recorded:'已记录'}[task.status]??task.status;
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

function showTaskDetail(membership,attempt,task,context,query) {
  const {version,resident,room,department,outcome,latest}=context;
  const root=roleRoot(membership);
  const title=node('h2',resident);
  title.id='task-drawer-title';
  const heading=node('div');
  const crumb=node('p','给药任务 / 详情');
  crumb.className='muted';
  heading.append(crumb,title,taskPill(task));

  drawerReturn=routeLink('关闭详情',returnToTaskList(root,query));
  drawerReturn.addEventListener('click',event=>{
    if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    if(detailOrigin?.target===location.hash&&detailOrigin.hash===drawerReturn.hash){
      event.preventDefault();
      history.back();
    }
  });
  const header=node('header');
  header.className='drawer-head';
  header.append(heading,drawerReturn);
  const body=node('div');
  body.className='drawer-body';
  const feedback=node('p');
  feedback.id='drawer-status';feedback.className='dialog-status';feedback.setAttribute('role','status');
  const fields=node('dl');
  fields.className='detail-grid';
  for (const [label,value,full] of [
    ['住户 / 床位',[resident,room,department].filter(Boolean).join(' · ')],
    ['计划时间',dateTime(task.scheduled_at)],['药品',version?.medication_label??'详情不可用'],
    ['医嘱版本',version?'v'+version.version:'详情不可用'],['医嘱原文',version?.order_text??'详情不可用',true]
  ]){
    const pair=node('div');
    if(full) pair.className='full';
    pair.append(node('dt',label),node('dd',value));
    fields.append(pair);
  }
  body.append(fields,feedback);

  if(task.status==='recorded'){
    const result=node('section');
    result.className='detail-block';
    result.append(node('h3','已登记结果'),node('p',outcome?(outcomes[outcome.outcome]??outcome.outcome)+' · '+dateTime(outcome.recorded_at):'结果详情不可用。'));
    if(outcome)result.append(node('p',outcome.notes));
    body.append(result);
  }
  if(task.status==='review_required'){
    const block=node('section');
    block.className='detail-block';
    block.append(node('h3','待复核'),node('p','医嘱已更新。经理复核前，这条任务无法登记。'));
    if(membership.role==='manager'&&task.primary_user&&latest?.id&&latest.id!==version?.id){
      block.append(node('p','最新医嘱 v'+latest.version+' · '+latest.order_text),action('确认更新为最新医嘱',async()=>{
        if(!window.confirm('将原定时间和护士分配重新绑定到最新医嘱？'))return;
        unwrap(await client.rpc('schedule_demo_care_task',{
          hid:membership.hospital_id,oid:task.order_id,when_at:task.scheduled_at,
          primary_staff:task.primary_user,backup_staff:task.backup_user
        }));
        await workspace(membership);
      }));
    }
    body.append(block);
  }

  if(membership.role==='nurse'&&task.status!=='recorded'){
    const cameraSection=node('section');
    cameraSection.className='detail-block';
    const shot=node('div');
    shot.className='modal-actions';
    const open=action('打开摄像头',()=>camera.open(resident+' · '+timeLabel(task.scheduled_at)+' 给药任务',blob=>{
      if(attempt!==generation)return;
      if(previewUrl)URL.revokeObjectURL(previewUrl);
      previewUrl=URL.createObjectURL(blob);
      const image=node('img');
      image.className='accepted-photo';
      image.alt='已确认的临时照片预览';
      image.src=previewUrl;
      shot.replaceChildren(image,action('丢弃照片',()=>{
        URL.revokeObjectURL(previewUrl);previewUrl=undefined;
        shot.replaceChildren(node('span','暂无临时照片。'));
        open.focus();
      },true));
    }));
    shot.append(node('span','暂无临时照片。'));
    cameraSection.append(node('h3','拍摄核验'),node('p','拍摄供人工查看，照片仅在当前任务临时预览。'),open,shot);
    body.append(cameraSection);

    const recording=node('section');
    recording.className='detail-block';
    recording.append(node('h3','登记给药结果'));
    if(task.status==='pending'&&Date.parse(task.scheduled_at)<=Date.now()&&version&&version.id===latest?.id){
      let operation;
      recording.append(node('p','按实际观察登记结果。'),form('登记给药结果',[
        ['result','观察结果','',outcomes],['details','核对说明或原因','textarea']
      ],'确认登记',async values=>{
        if(!window.confirm('确认记录这项演示任务的结果？'))return;
        const signature=JSON.stringify(values);
        if(operation?.signature!==signature)operation={signature,id:crypto.randomUUID()};
        unwrap(await client.rpc('record_demo_care_outcome',{hid:membership.hospital_id,tid:task.id,op:operation.id,...values}));
        await workspace(membership);
      },{inline:true}));
    } else {
      recording.append(node('p',task.status==='review_required'?'复核后可登记。':
        Date.parse(task.scheduled_at)>Date.now()?'任务尚未到计划时间。':'当前医嘱版本暂不可登记，请刷新并核对。'));
    }
    recording.append(routeLink('标记任务异常',root+'/alerts?report=1&kind=care&task='+task.id+'&department='+task.department_id));
    body.append(recording);
  }
  taskDrawer=node('aside');
  taskDrawer.className='task-drawer';
  taskDrawer.setAttribute('aria-labelledby','task-drawer-title');
  taskDrawer.append(header,body);
  view.append(taskDrawer);
  document.body.classList.add('detail-open');
  drawerReturn.focus({preventScroll:true});
  if(membership.role==='nurse'&&membership.hospitals.code.startsWith('MM-BENCH-')) void attachPhysicalBench(body,task,attempt);
}

function searchField(path,params,prompt) {
  const form=node('form');
  form.className='list-fields';
  form.setAttribute('role','search');
  const label=node('label',prompt);
  const input=node('input');input.type='search';input.value=params.get('q')??'';
  label.append(input);
  const submit=node('button','搜索');submit.className='btn-outline';
  form.append(label,submit);
  form.onsubmit=event=>{
    event.preventDefault();
    location.hash=setQuery(path,params,'q',input.value.trim());
  };
  return form;
}

function taskFilterBar(path,params,options,staff) {
  const filterBar=searchField(path,params,'搜索住户或任务');
  for (const [name,label,choices] of [
    ['date','日期',null],['department','科室',options],
    ...(staff.length?[['nurse','护士',Object.fromEntries(staff.map(a=>[a.user_id,'成员 '+a.user_id.slice(0,8)]))]]:[])
  ]) {
    const field=node('label',label);
    const input=node(choices?'select':'input');
    if(choices){
      for(const [key,caption] of Object.entries({'':'全部',...choices})){
        const option=node('option',caption);option.value=key;input.append(option);
      }
    } else input.type='date';
    input.value=params.get(name)??'';
    input.onchange=()=>{location.hash=setQuery(path,params,name,input.value);};
    field.append(input);filterBar.append(field);
  }
  return filterBar;
}

function dateScope(key) {
  if(!/^\d{4}-\d\d-\d\d$/.test(key??''))return [];
  const date=dayAt(key);
  if(Number.isNaN(+date)||localDate(date)!==key)return [];
  return [date.toISOString(),dayPlus(date,1).toISOString()];
}

async function careWorkspace(membership, attempt, departmentOptions,page,detail,query) {
  const {hospital_id:hid,role}=membership;
  const params=new URLSearchParams(query);
  params.delete('back');
  if(page==='calendar'&&!dateScope(params.get('date')).length)params.set('date',todayKey());
  const [[residents,orders,versions], tasks, staff]=await Promise.all([
    careLookups(hid),
    page==='residents'?[]:readTasks(hid,...dateScope(params.get('date'))),
    role==='manager'?client.rpc('list_demo_care_staff',{hid}).then(unwrap):[]
  ]);
  if(attempt!==generation)return;
  const describe=taskRecords(residents,orders,versions,departmentOptions);
  const residentById=new Map(residents.map(row=>[row.id,row]));
  const orderById=new Map(orders.map(row=>[row.id,row]));
  const residentLabel=id=>{
    const row=residentById.get(id);
    return row?[row.display_name,row.room_label].filter(Boolean).join(' · '):'住户';
  };
  const root=roleRoot(membership);
  const refresh=()=>workspace(membership);
  if(page==='residents') {
    const visible=residents.filter(r=>queryMatches(query.get('q'),r.display_name,r.room_label,departmentOptions[r.department_id]));
    const care=section('住户档案',searchField(root+'/residents',params,'搜索住户'),visible.length?paginate(['住户','房间','科室'],visible.map(r=>[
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
  const selected=page==='history'?'recorded':page==='medication'?'pending':
    Object.hasOwn(taskFilters,params.get('status'))?params.get('status'):'';
  const path=root+'/'+(page==='medication'?'tasks':page);
  if(page==='calendar')view.append(weekCard(root,params.get('date'),params));
  const now=Date.now();
  const scoped=tasks.filter(task=>{
    const info=describe(task);
    return (!params.get('department')||task.department_id===params.get('department'))
      &&(!params.get('nurse')||[task.primary_user,task.backup_user].includes(params.get('nurse')))
      &&queryMatches(params.get('q'),info.resident,info.room,info.department,info.version?.medication_label,info.version?.order_text);
  });
  const listed=scoped.filter(task=>matchesStatus(task,selected,now));
  if(page==='history'&&!dateScope(params.get('date')).length)listed.reverse();

  if(role==='nurse'&&(page==='tasks'||page==='medication')) {
    const key=todayKey();
    const today=!dateScope(params.get('date')).length||params.get('date')===key?
      tasks.filter(task=>localDate(new Date(task.scheduled_at))===key):await readTasks(hid,...dateScope(key));
    if(attempt!==generation)return;
    view.append(statCards(root,key,countsFor(today,now)));
  }
  const care=section(page==='history'?'已记录任务':page==='calendar'?'所选日任务':'任务清单');
  if(page!=='history')care.append(statusTabs(path,params,['','pending','recorded','overdue','review_required'],selected,countsFor(scoped,now)));
  care.append(taskFilterBar(path,params,departmentOptions,staff));
  const perPage=8;
  const pages=Math.max(1,Math.ceil(listed.length/perPage));
  let current=Math.min(pages,Math.max(1,parseInt(params.get('p'),10)||1));
  const results=node('div');
  const renderResults=()=>{
    const links=node('div');
    links.className='page-tools';
    const summary=node('span',listed.length+' 项 · '+(page==='history'&&!dateScope(params.get('date')).length?'按计划时间倒序':'按计划时间排序'));
    summary.className='muted';
    links.append(summary);
    if(pages>1) {
      for(const [offset,label] of [[-1,'上一页'],[1,'下一页']]){
        const next=current+offset;
        const button=action(label,()=>{location.hash=setQuery(path,params,'p',next===1?'':String(next));},true);
        button.disabled=next<1||next>pages;
        links.append(button);
      }
      links.append(node('span',current+' / '+pages));
    }
    const pageParams=new URLSearchParams(params);
    if(current>1)pageParams.set('p',String(current));else pageParams.delete('p');
    results.replaceChildren(listed.length?taskTable(listed.slice((current-1)*perPage,current*perPage),root,pageParams,describe,{selected:detail})
      :node('p','暂无符合条件的任务。'),links);
  };
  renderResults();
  view.append(care);
  care.append(results);

  if(detail) {
    const task=tasks.find(row=>row.id===detail)??unwrap(await client.from('care_tasks').select(taskFields)
      .eq('hospital_id',hid).eq('id',detail).maybeSingle());
    if(attempt!==generation)return;
    if(!task){view.append(section('任务不存在或无权访问',routeLink('返回任务清单',returnToTaskList(root,query))));return;}
    const outcome=task.status==='recorded'?unwrap(await client.from('care_outcomes').select('task_id,outcome,notes,recorded_at')
      .eq('hospital_id',hid).eq('task_id',detail).maybeSingle()):undefined;
    if(attempt!==generation)return;
    const info=describe(task);
    showTaskDetail(membership,attempt,task,{...info,outcome,latest:versions.find(v=>v.order_id===task.order_id)},query);
    return;
  }
  if (role!=='manager'||page!=='tasks') return;
  if (!Object.keys(departmentOptions).length) {
    care.append(node('p','请先由医院管理员创建科室。'));
    return;
  }
  if (!residents.length) {
    care.append(node('p','分配任务前，请先添加住户。'),textLink('前往科室与住户',root+'/residents'));
    return;
  }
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
  if (!orders.length) { care.append(node('p','分配任务前，请先创建医嘱。'));return; }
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
  const allocate=form('安排或复核任务',[
    ['oid','医嘱','',orderOptions],['when_at','时间（浏览器时区）','datetime-local'],
    ['primary_staff','主班护士','',staffOptions],['backup_staff','备用护士','',{none:'无备用',...staffOptions}]
  ],'保存任务',async fields=>{
    unwrap(await client.rpc('schedule_demo_care_task',{hid,...fields,when_at:new Date(fields.when_at).toISOString(),
      backup_staff:fields.backup_staff==='none'?null:fields.backup_staff}));
    await refresh();
  });
  care.append(allocate);
  if(query.has('assign')){
    history.replaceState(null,'',setQuery(root+'/tasks',query,'assign',''));
    allocate.click();
  }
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
