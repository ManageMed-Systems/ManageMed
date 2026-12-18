import { supabaseUrl, supabasePublishableKey } from './config.js';

const view = document.querySelector('#view');
const status = document.querySelector('#status');
const signout = document.querySelector('#signout');
const pageUrl = new URL(location.pathname, location.origin).href;
const roles = { nurse:'Nurse', manager:'Manager', hospital_admin:'Hospital Admin' };
let client;
let generation = 0;
let recovery = false;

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
      await client.auth.resetPasswordForEmail(email,{redirectTo:pageUrl});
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
    view.append(node('p','Cloud membership verified. Inventory and device workflows are planned for a later milestone.'));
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
}
async function load() {
  const attempt = ++generation;
  view.replaceChildren(node('p','Loading workspace…'));
  const {data,error}=await client.auth.getUser();
  if (attempt!==generation) return;
  const user=data?.user;
  signout.hidden=!user;
  if (!user) { authScreen(); return; }
  if (error) throw Error(error.message);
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
  } catch(error) { report(error.message); }
}
