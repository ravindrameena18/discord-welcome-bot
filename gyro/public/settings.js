(()=>{
const host=document.createElement('div')
const shadow=host.attachShadow({mode:'open'})
shadow.innerHTML=`<nav></nav><main></main>`
// Keep styles attached when the dialog moves between screens.
let finderStyles
function prepareFinder(){
 return finderStyles??=fetch('/gyro/finder.css?v=8').then(async response=>{
  if(!response.ok||!response.headers.get('content-type')?.includes('text/css'))throw Error()
  const css=await response.text()
  if(!css.trim())throw Error()
  const sheet=new CSSStyleSheet()
  await sheet.replace(css)
  shadow.adoptedStyleSheets=[sheet]
  return true
 }).catch(()=>{finderStyles=null;return false})
}
prepareFinder()
const menu=shadow.querySelector('nav'),view=shadow.querySelector('main')
let mates=[],info={},pref={},s={},identity,loading,version=0
window.addEventListener('gyro-team-entry',async event=>{
 const form=event.detail
 try{
  await load()
  if(!form.isConnected||!dialog.open)return
  mates.forEach((m,i)=>{
   const name=form.elements['gameName'+(i+1)],uid=form.elements['gameUid'+(i+1)]
   if(name&&uid&&!name.value&&!uid.value){name.value=m.ign;uid.value=m.uid}
  })
 }catch{if(form.isConnected)message('dialog-error','Enter your squad details manually.')}
})
const badge=element('div')
badge.id='player-role'
badge.style.cssText='margin-top:6px;color:#ffda83;font-size:14px;font-weight:750;text-shadow:0 1px 4px #000'
select('profile-identity').after(badge)
function sync(){
 badge.hidden=!dashboard?.username||!s.role
 badge.textContent=s.role?'Role · '+s.role:''
 if(dashboard)dashboard.gamingProfile=s.ign?{gameName:s.ign,gameUid:s.uid}:null
}
const roles=['Rusher','Sniper','Assaulter','Nader','IGL','Support','Flanker','All-rounder']
const ranks=['Diamond','Heroic','Master','Grandmaster'],langs=['Hindi','English','Marathi','Tamil']
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const opts=(items,v)=>items.map(x=>'<option '+(x===v?'selected':'')+'>'+x+'</option>').join('')
const btn=(label,action,target='',c='')=>'<button type="button" class="'+c+'" data-action="'+action+'" data-target="'+target+'">'+label+'</button>'
let current,filter='All roles',language='Any language',page=0,seq=0,data={},pending='',busy=false
// Only display preferences live here. Team language and privacy belong to the account.
const deviceKey=key=>'gyro-ui-v1:'+info.profile._id+':'+key
function readDevice(key,allowed,fallback){
 try{
  const value=(key==='menu'?localStorage:sessionStorage).getItem(deviceKey(key))
  if(allowed.includes(value))return value
 }catch{}
 return fallback
}
function saveDevice(key,value){
 try{
  (key==='menu'?localStorage:sessionStorage).setItem(deviceKey(key),value)
  return true
 }catch{return false}
}
function failed(e){message(dialog.open?'dialog-error':'feedback',e.message||'Please try again.')}
function init(){
 const id=dashboard?.username?dashboard.provider+':'+dashboard.username:null
 if(id!==identity){
  identity=id;version++;seq++;s={};pref={};mates=[];info={};data={};pending='';loading=null;filter='All roles';language='Any language'
  if(dialog.open&&dialog.matches('.account-settings,.squad-popup,.profile-reminder'))dialog.close()
  if(id)load().then(remind).catch(failed)
 }
 sync();paint()
}
async function load(){
 if(!identity)throw Error('Please sign in.')
 const stamp=version
 const req=loading||(loading=api('/squad/profile'))
 try{
  const result=await req
  if(stamp!==version)throw Error('Account changed.')
  const first=!info.profile
  info=result;mates=result.mates
  const p=result.profile
  s={ign:dashboard.lastGameDetails?.gameName||'',uid:dashboard.lastGameDetails?.gameUid||'',second:'None',lang:'Hindi',mic:true,...p}
  pref={publicUid:true,publicRank:true,...p,photo:p.photoVersion?'/gyro/api/squad/photo?v='+p.photoVersion:''}
  pref.language=readDevice('menu',['English','हिन्दी'],p.language||'English')
  if(first){
   filter=readDevice('role',roles,'All roles')
   language=readDevice('lang',langs,'Any language')
  }
  sync();paint()
 }finally{if(loading===req)loading=null}
}
function remind(){
 if(!identity||!info.profile||info.profile.ign||location.hash.startsWith('#messages'))return
 const active=document.querySelector('dialog[open]')
 if(active){
  const stamp=version
  active.addEventListener('close',()=>{if(stamp===version)remind()},{once:true})
  return
 }
 const box=element('div')
 box.innerHTML=`<div style="border:1px solid #866329;border-radius:16px;padding:20px;background:linear-gradient(90deg,#10121afc,#10121ada 55%,#10121a66),url(/gyro/images/gyro-format-squad.webp) right 30%/cover">
 <small style="color:#ffda83;letter-spacing:1.5px;font-weight:800">TEAM FINDER</small>
 <h2 style="margin:10px 0;max-width:220px">Complete your profile</h2>
 <p style="max-width:204px;margin:0;color:#e0e2ef">Your name is already visible. Add your gaming details so captains can invite you.</p></div>
 <p style="color:#cbd0dc">Add your gaming name, Free Fire UID, role and rank.</p>`
 const edit=button('Edit Profile',()=>go('profile',true))
 const later=button('Maybe later',()=>dialog.close(),'secondary')
 box.append(edit,later)
 box.style.cssText='display:grid;gap:10px'
 showDialog('Gaming profile',box,'profile-reminder')
 edit.focus({preventScroll:true})
}
const search=element('input')
search.type='search'
search.id='player-search'
search.maxLength=80
search.placeholder='Search name, gaming name or @username'
search.setAttribute('aria-label','Search players')
search.hidden=true
menu.after(search)
let searchTimer
search.oninput=()=>{
 clearTimeout(searchTimer)
 seq++
 page=0
 searchTimer=setTimeout(()=>{if(current==='players'&&dialog.open)render()},250)
}
function skeleton(box){
 const rows=element('div')
 rows.setAttribute('role','status')
 rows.setAttribute('aria-label',tr('Loading','लोड हो रहा है'))
 for(const width of [65,100,86,100]){
  const line=element('span',undefined,'skeleton-block')
  line.style.cssText='display:block;height:32px;margin:12px 0;border-radius:10px;width:'+width+'%'
  rows.append(line)
 }
 box.replaceChildren(rows)
}
async function working(action){
 const bar=element('span',undefined,'skeleton-block')
 bar.style.cssText='height:4px;border-radius:4px;margin-top:4px'
 bar.setAttribute('role','progressbar')
 bar.setAttribute('aria-label',tr('Updating','अपडेट हो रहा है'))
 select('dialog-title').append(bar)
 try{return await action()}finally{bar.remove()}
}
function settingsForm(fields,label,submit){
 return form(fields,label,data=>working(()=>submit(data)))
}
async function openSettings(){
 if(info.profile)return settings()
 const box=panel()
 skeleton(box)
 try{
  await load()
  if(dialog.open&&box.isConnected)settings()
 }catch(e){
  if(!dialog.open||!box.isConnected)return
  box.replaceChildren(button(tr('Try again','फिर कोशिश करें'),openSettings,'pref'))
  failed(e)
 }
}
async function openFinder(){
 if(!dashboard?.username)return authDialog()
 go('players')
}
let queue=Promise.resolve()
function patch(body){
 const stamp=version
 const task=queue.then(()=>{
  if(stamp!==version)throw Error('Account changed.')
  return api('/squad/profile',{method:'PATCH',body})
 })
 queue=task.catch(()=>{})
 return task
}
async function save(){
 const fields={}
 for(const k of ['publicUid','publicRank'])if(pref[k]!=null)fields[k]=pref[k]
 await patch(fields)
 paint()
}
function go(t,standalone=false){
 clearTimeout(searchTimer)
 search.hidden=t!=='players'
 search.value=''
 menu.hidden=standalone;current=t;page=0
 if(t!=='mine')pending=''
 const placeholder=element('div')
 skeleton(placeholder)
 const direct=!standalone&&(!dialog.open||dialog.classList.contains('finder-direct'))
 settingsBack.setAttribute('aria-label',direct?'Back':'Back to Account Settings')
 showDialog(standalone?'Edit Profile':'Team Finder',placeholder,
  'squad-popup settings-child'+(standalone?'':' finder-screen')+(direct?' finder-direct':''))
 prepareFinder().then(ready=>{
  if(!dialog.open||!placeholder.isConnected)return
  if(ready)placeholder.replaceWith(host)
  else placeholder.replaceChildren(element('p','Could not load layout.'),button('Retry',()=>go(t,standalone)))
 })
 render()
}
function card(p,actions=''){
 return '<article class="row"><div class="grow"><b>'+esc(p.ign)+'</b> · <strong>'+esc(p.role)+'</strong><small>'+[p.uid?'UID '+p.uid:'',p.rank,p.lang,p.mic?'Mic on':'No mic'].filter(Boolean).map(esc).join(' · ')+'</small></div>'+actions+'</article>'
}
function hasMore(result){return current==='teams'?result.moreTeams:result.morePlayers}
const pull=element('div',undefined,'finder-pull')
pull.setAttribute('role','status')
pull.hidden=true
menu.before(pull)
let gesture,refreshing=false
function canRefresh(){
 return dialog.open&&host.isConnected&&!menu.hidden&&!busy&&!refreshing&&
  !view.querySelector('.team-confirm,.skeleton-block')&&!view.querySelector('[name=squad]')?.value
}
function cancelPull(){
 gesture=null
 if(!refreshing)pull.hidden=true
}
async function refreshFinder(){
 if(!canRefresh())return
 refreshing=true
 pull.textContent='Refreshing…'
 pull.classList.add('loading')
 pull.hidden=false
 dialog.scrollTop=0
 const stamp=seq
 try{
  if(current==='players'||current==='teams'){
   const wrap=page>0&&!hasMore(data)
   page=hasMore(data)?page+1:0
   await render(wrap?'You’ve seen all matching '+current+'. Starting again.':'',true)
  }else{
   await load()
   if(stamp===seq&&dialog.open&&host.isConnected)await render()
  }
 }catch(e){if(stamp===seq&&host.isConnected)failed(e)}
 finally{
  refreshing=false
  pull.classList.remove('loading')
  cancelPull()
 }
}
dialog.addEventListener('touchstart',e=>{
 cancelPull()
 if(e.touches.length!==1||dialog.scrollTop>0||!canRefresh()||
    e.composedPath().some(node=>node.matches?.('input,select,textarea,label,form,.settings-back')))return
 const {clientX:x,clientY:y}=e.touches[0]
 gesture={x,y,stamp:seq}
},{passive:true})
dialog.addEventListener('touchmove',e=>{
 if(!gesture)return
 if(e.touches.length!==1||gesture.stamp!==seq||dialog.scrollTop>0)return cancelPull()
 const dy=e.touches[0].clientY-gesture.y
 const dx=Math.abs(e.touches[0].clientX-gesture.x)
 if(dy<=0||dx>dy)return cancelPull()
 if(e.cancelable)e.preventDefault()
 gesture.ready=dy>=80
 pull.hidden=false
 pull.style.height=Math.min(60,dy*.6)+'px'
 const label=gesture.ready?'Release to refresh':'Pull to refresh'
 if(pull.textContent!==label)pull.textContent=label
},{passive:false})
dialog.addEventListener('touchend',()=>{
 const ready=gesture?.ready&&gesture.stamp===seq&&dialog.scrollTop<=0
 cancelPull()
 if(ready)void refreshFinder()
})
dialog.addEventListener('touchcancel',cancelPull)
dialog.addEventListener('close',cancelPull)
async function render(msg='',rotate=false){
 const index=++seq
 menu.innerHTML=menu.hidden?'':Object.entries({players:'Players',teams:'Teams',mine:'My team',requests:'Requests'}).map(([k,v])=>btn(v,'tab',k,current===k?'on':'')).join('')
 let html='<output aria-live="polite">'+esc(msg)+'</output>'
 if(current==='profile'){

html+=`<form id="edit"><article>
<label>Display name<input required maxlength="80" name="displayName" value="${esc(dashboard.profile.displayName)}" ${dashboard.provider==='discord'?'readonly':''}></label>
<div class="grid">
<label>Primary role<select name="role">${opts(roles,s.role)}</select></label>
<label>Secondary role<select name="second">${opts(['None',...roles],s.second)}</select></label>
<label>Gaming name<input required maxlength="24" name="ign" value="${esc(s.ign)}"></label>
<label>Free Fire UID<input required name="uid" maxlength="15" pattern="[1-9][0-9]{4,14}" inputmode="numeric" value="${esc(s.uid)}"></label>
<label>Rank<select name="rank">${opts(ranks,s.rank)}</select></label>
<label>Experience<select name="exp">${opts(['Under 1 year','1–2 years','3–4 years','5+ years'],pref.exp||'1–2 years')}</select></label>
</div>
<details><summary>Team preferences</summary><p>Your squad can see your UID. Your saved gaming profile appears in player searches.</p>
<label>Language<select name="lang">${opts(langs,s.lang)}</select></label>
<label class=row><input type=checkbox name=mic ${s.mic?'checked':''}>Mic available</label>
</details></article><button class=gold>Save profile</button></form>`
 view.innerHTML=html
 return
 }
 if(!refreshing||!rotate)skeleton(view)
 try{
 if(!info.profile)await load()
 if(index!==seq)return
 const result=await api('/squad?'+new URLSearchParams({role:filter,lang:language,page,view:current,search:search.value}))
 if(index!==seq)return
 if(rotate){
  const list=result[current]
  if(page && !list.length){
   page=0
   return render('Back to the first '+current+'.',true)
  }
  if(!page&&!hasMore(result)&&list.length){
   const first=data[current]?.[0]
   const start=list.findIndex(p=>first&&(p.id||p.handle||p.display)===(first.id||first.handle||first.display))
   if(start>=0&&list.length>1)list.push(...list.splice(0,(start+(list.length>5&&list.length%5?5:1))%list.length))
   // Preserve the server's profile priority after rotating a single page.
   if(current==='players')list.sort((a,b)=>Number(!!b.ign)-Number(!!a.ign))
   html+='<small role="status">All matching '+current+' are shown below.</small>'
  }
  dialog.scrollTop=0
 }
 data=result
 const {mine,teams,players,incoming}=data
 const full=mine?.members.length>=5
 if(!info.profile.ign)html+='<article class=row><div class=grow>Complete your profile to join a team.</div>'+btn('Edit Profile','edit-now','','gold')+'</article>'
 if(current==='requests'){
 if(!mine?.requests.length&&!incoming.length)html+='<p>No pending requests</p>'
 }else if(current==='players'){
 html+='<div class=row><h2 class=grow>Find teammates</h2>'+btn(mine?'View team':'+ Create team','tab','mine')+'</div><div class=grid><label>Role<select name=role>'+opts(['All roles',...roles],filter)+'</select></label><label>Language<select name=lang>'+opts(['Any language',...langs],language)+'</select></label></div>'
 for(const p of players){
 const teammate=mine?.members.some(m=>m.id===p.id)
 const action=teammate?'Teammate':full?'Full':mine&&!mine.captain?'':mine?.sent.some(x=>x.id===p.id)?'Pending':btn('Invite','invite',p.id,'gold')
 html+='<article class="row player-result"><div class=grow><b>'+esc(p.display||p.ign||'Gyro player')+'</b>'+(p.handle?'<small>@'+esc(p.handle)+'</small>':'')
 if(p.ign)html+='<div><strong>'+esc(p.ign)+' · '+esc(p.role)+'</strong></div><small>'+[p.uid?'UID '+p.uid:'',p.rank,p.lang,p.mic?'Mic on':'No mic'].filter(Boolean).map(esc).join(' · ')+'</small></div>'+btn('Message','chat',p.id)+(info.profile.ign?action:'')
 else html+='</div><small class=incomplete>Profile incomplete</small>'
 html+='</article>'
 }
 if(!players.length)html+='<p>No players found. Try a different name or filter.</p>'
 }else if(current==='teams'){
 html+='<h2>Open squads</h2>'
 for(const t of teams)html+='<article class=row><div class=grow><b>'+esc(t.name)+'</b><small>'+t.size+'/5 players</small></div>'+(mine?'Already in a team':t.requested?btn('Cancel request','cancelRequest',t.id):btn('Request to join','request',t.id,'gold'))+'</article>'
 if(!teams.length)html+='<p>No open teams.</p>'
 }else{
 html+='<p>Saved gaming profiles appear in player searches. Squad members can see each other’s gaming UIDs.</p>'
 if(!mine){
 html+='<form id=create><article><h2>Create team</h2><label>Squad name<input required maxlength=24 name=squad></label><button class=gold>Create team'+(pending?' & invite':'')+'</button></article></form>'
 }else{
 html+='<h2>'+esc(mine.name)+' · '+mine.size+'/5</h2>'
 mine.members.forEach((p,i)=>{
  const chat=p.id===info.profile._id?'':btn('Message','chat',p.id)
  html+=card(p,chat+(!i?'Captain':mine.captain?btn('Remove','remove',p.id):''))
 })
 if(mine.captain){
 if(!full)html+=btn('+ Invite players','tab','players','gold')

 if(mine.sent.length)html+='<h2>Pending invitations</h2>'
 for(const p of mine.sent)html+=card(p,btn('Cancel','cancelInvite',p.id))
 }
 html+='<hr><div class="team-actions">'+btn('Team chat','chat','team:'+mine.id,'gold')
 html+=btn(mine.captain?'Disband team':'Leave team',mine.captain?'disband':'leave')+'</div>'
 }
 }
 if(current==='requests'){
 if(mine?.requests.length)html+='<h2>Join requests</h2>'
 for(const p of mine?.requests||[])html+=card(p,btn('Accept','approve',p.id,'gold')+btn('Reject','reject',p.id))
 if(incoming.length)html+='<h2>Team invitations</h2>'
 for(const t of incoming)html+='<article class=row><b class=grow>'+esc(t.name)+'</b>'+(mine?'Leave current team to accept':btn('Accept','accept',t.id,'gold'))+btn('Decline','decline',t.id)+'</article>'
 }
 view.innerHTML=html
 }catch(e){if(index===seq){view.textContent=e.message;view.insertAdjacentHTML('beforeend',btn('Retry','retry'))}}
}
async function mutate(body){
 await api('/squad',{method:'POST',body})
 await load()
}
async function run(fn){
 if(busy)return
 busy=true
 try{await working(fn)}catch(e){failed(e)}finally{busy=false}
}
view.onsubmit=e=>{
 e.preventDefault()
 const f=Object.fromEntries(new FormData(e.target))
 run(async()=>{
 if(e.target.id==='edit'){
 const {displayName,...gaming}=f
 if(!displayName.trim()||!gaming.ign.trim()||gaming.role===gaming.second)throw Error('Enter both names and choose different roles.')
 await patch({...gaming,mic:!!f.mic})
 if(displayName.trim()!==dashboard.profile.displayName&&dashboard.provider!=='discord'){
 await api('/profile',{method:'PATCH',body:{displayName:displayName.trim()}})
 await refreshDashboard()
 }
 await load();await render('Profile saved');dialog.scrollTop=0
 }else{
 await mutate({op:'create',name:f.squad})
 const target=pending;pending=''
 if(target){
 const {mine}=await api('/squad')
 await render('Team created')
 await mutate({op:'invite',target,team:mine.id})
 }
 await render('Team created')
 }
 })
}
shadow.addEventListener('click',e=>{
 const b=e.target.closest('[data-action]')
 if(!b||busy||refreshing)return
 let {action:op,target}=b.dataset
 if(op==='edit-now')return go('profile',true)
 if(op==='chat')return window.connectChat(target)
 if(op==='tab')return target===current?refreshFinder():go(target)
 if(op==='retry')return render()
 if(op==='invite'&&!data.mine){pending=target;return go('mine')}
 if(op==='stay'){
  b.closest('.team-confirm').remove()
  view.querySelector('[data-action="'+target+'"]').focus()
  return
 }
 if(op==='leave'||op==='disband'){
  const leave=op==='leave'
  const title=leave?'Leave team':'Disband team'
  const note=leave?'You’ll lose access to this team’s chat.':'All members will lose access to this team and its chat.'
  view.querySelector('.team-confirm')?.remove()
  view.insertAdjacentHTML('beforeend','<section class="team-confirm" role="group" aria-labelledby="confirm-title">'+
   '<strong id="confirm-title">'+title+'?</strong><p>'+note+'</p><div>'+
   btn('Cancel','stay',op)+btn(title,'confirm-'+op,data.mine.id,'danger')+'</div></section>')
  view.querySelector('[data-action="stay"]').focus()
  view.querySelector('.team-confirm').scrollIntoView({block:'nearest'})
  return
 }
 if(op==='confirm-leave'||op==='confirm-disband'){
  if(!data.mine||data.mine.id!==target)return
  op=op.slice(8)
  target=''
 }
 if(op==='remove'){
  const member=data.mine?.members.find(p=>p.id===target)
  if(!member||!data.mine.captain)return
  view.querySelector('.team-confirm')?.remove()
  const panel=element('section',undefined,'team-confirm')
  panel.setAttribute('role','group')
  panel.setAttribute('aria-labelledby','confirm-title')
  panel.style.overflowWrap='anywhere'
  panel.innerHTML='<strong id="confirm-title">Remove '+esc(member.ign)+' from the team?</strong>'+
   '<p>This player will lose access to your team chat.</p><div>'+
   btn('Cancel','cancel-remove')+btn('Remove','confirm-remove',target,'danger')+'</div>'
  b.closest('article').after(panel)
  panel.querySelector('button').focus({preventScroll:true})
  panel.scrollIntoView({block:'nearest'})
  return
 }
 if(op==='cancel-remove'){
  const panel=b.closest('.team-confirm')
  const trigger=panel.previousElementSibling.querySelector('[data-action=remove]')
  panel.remove()
  trigger.focus()
  return
 }
 if(op==='confirm-remove')op='remove'
 run(async()=>{
 const team=['request','cancelRequest','accept','decline'].includes(op)?target:data.mine?.id
 await mutate({op,target,team})
 await render({invite:'Invitation sent',request:'Request sent',accept:'Joined team',remove:'Player removed'}[op]||'Updated')
 })
})
shadow.addEventListener('change',async e=>{
 const node=e.target
 if(node.form||node===search)return
 if(node.type==='checkbox'){
 node.disabled=true
 try{await working(async()=>{await patch({[node.name]:node.checked});await load();await render()})}
 catch(error){node.checked=!node.checked;node.disabled=false;failed(error)}
 }else{
 if(node.name==='role')filter=node.value
 else language=node.value
 saveDevice(node.name,node.value)
 page=0;render()
 }
})
view.onchange=e=>{
 const f=e.target.form
 if(f&&e.target.name==='role'&&f.second.value===e.target.value)f.second.value='None'
}

const hi=()=>pref.language==='हिन्दी'
const tr=(en,h)=>hi()?h:en
const settingsBack=element('button',undefined,'settings-back')
settingsBack.type='button'
settingsBack.setAttribute('aria-label','Back to Account Settings')
settingsBack.onclick=()=>dialog.classList.contains('game-rules-detail')?gameRulesMenu():dialog.classList.contains('finder-direct')?dialog.close():settings()
select('dialog-title').before(settingsBack)
const settingsButton=select('profile-settings')
settingsButton.addEventListener('click',event=>{

 if(!dashboard?.username)return authDialog()
 openSettings()
},true)

function paint(){

 settingsButton.querySelector('strong').textContent=tr('Account settings','अकाउंट सेटिंग्स')
 const avatar=select('profile-view-avatar')
 avatar.classList.toggle('custom-photo',!!pref.photo&&!!dashboard?.username)
 avatar.style.setProperty('--pic',pref.photo?'url("'+pref.photo+'")':'none')
 if(dashboard)dashboard.popupEnabled=pref.notify!==false
 for(const a of Object.values(dashboardSounds))a.muted=pref.sound===false
}
new MutationObserver(paint).observe(select('profile-view-name'),{childList:true})
paint()

const title=()=>tr('Account Settings','अकाउंट सेटिंग्स')
function panel(name){
 settingsBack.setAttribute('aria-label','Back to Account Settings')
 const box=element('div',undefined,'prefs')
 showDialog(name||title(),box,name?'account-settings settings-child':'account-settings')
 return box
}
async function done(){try{await working(save);settings(tr('Saved','सेव हुआ'))}catch(e){failed(e)}}
function settings(note){
 const box=panel()
 box.append(element('small',note||'',note?'ok':''))
 let list
 function group(en,h){
  list=element('div',undefined,'group')
  box.append(element('h4',tr(en,h)),list)
 }
 function item(en,h,value,action,danger=false){
  const b=button('',action,'pref'+(danger?' danger':''))
  b.append(element('span',tr(en,h)),element('small',value),element('i','›'))
  list.append(b)
 }
 const state=v=>v?tr('On','चालू'):tr('Off','बंद')
 group('Player profile','खिलाड़ी की प्रोफ़ाइल')
 item('Edit Profile','प्रोफ़ाइल बदलें',dashboard.profile.displayName,()=>go('profile',true))
 item('Change Profile Photo','प्रोफ़ाइल फ़ोटो',pref.photo?'✓':'',photo)
 group('Team preferences','टीम की पसंद')
 item('Team Finder','टीम खोजें','',()=>go('players'))
 group('Account & security','अकाउंट और सुरक्षा')
 if(dashboard.provider==='mobile'&&!info.verified){
  if(info.email)item('Verify Email','ईमेल सत्यापित करें','Pending',()=>verify(false))
  else item('Add Email','ईमेल जोड़ें','',()=>verify(false))
 }
 item('Mobile Number','मोबाइल नंबर',info.phone?'••••••'+info.phone.slice(-4):'—',()=>verify(true))
 item('Change Password','पासवर्ड बदलें','',password)
 item('Chat & Privacy','चैट और प्राइवेसी','',()=>window.connectChat('privacy'))
 item('Privacy & Security','गोपनीयता और सुरक्षा','',privacy)
 group('App preferences','ऐप की पसंद')
 item('Language','भाषा',pref.language||'English',settingsLanguage)
 group('Help & support','सहायता')
 item('WhatsApp Support','व्हाट्सऐप सहायता','↗',()=>window.open('https://wa.me/917976793694','_blank','noopener'))
 item('Help & FAQ','आम सवाल','',faq)
 item('Game Rules','Game Rules','',gameRulesMenu)
 item('Terms & Conditions','नियम और शर्तें','',()=>panel('Terms & Conditions').append(element('p','Confirm event eligibility and terms with tournament staff before joining.'),element('p','Open a tournament to review its rules before requesting entry.')))
 item('Privacy Policy','गोपनीयता नीति','',showPrivacyPolicy)
 group('Session','सत्र')
 item('Sign Out','साइन आउट','',()=>exitAccount(false))
 item('Delete Account','अकाउंट हटाएँ',s.deletionRequested?'Pending':'',()=>exitAccount(true),true)
}
function check(box,label,obj,key,locked=false){
 const wrap=element('label',label,'toggle'),c=element('input')
 c.type='checkbox';c.checked=obj[key]!==false;c.disabled=locked
 c.onchange=()=>{obj[key]=c.checked;working(save).catch(failed)}
 wrap.append(c);box.append(wrap)
}
function toggle(en,h,obj,key,locked){
 const b=panel(tr(en,h))
 check(b,tr(en,h),obj,key,locked)
 if(locked)b.append(element('small','Leave your current team to look for another.'))
 if(key==='sound')b.append(button('Test sound',()=>playDashboardSound('notification'),'secondary'))
 if(key==='notify')b.append(element('small','Controls pop-ups in GYRO. Your device settings stay unchanged.'))
 b.append(button('Done',done))
}
function privacy(){
 const b=panel('Privacy & Security')
 check(b,'Show gaming UID in Team Finder',pref,'publicUid')
 check(b,'Show rank in Team Finder',pref,'publicRank')
 b.append(element('small','Teammates see your UID and rank. Phone and email are never listed.'),element('h4','Your public preview'),element('p','', 'public-card'))
 const update=()=>b.querySelector('.public-card').textContent=[s.ign,s.role,pref.publicUid!==false?s.uid:'',pref.publicRank!==false?s.rank:'',s.ign?'Visible in Team Finder':'Profile incomplete'].filter(Boolean).join(' · ')
 b.onchange=update;update()
 b.append(button('Done',done))
}
function choices(b,items,value,onpick){
 for(const v of items)b.append(button(v+(value===v?'  ✓':''),()=>onpick(v),v===value?'':'secondary'))
}
function settingsLanguage(){
 const b=panel(tr('Language','भाषा'))
 b.append(element('small','Settings menu language · सेटिंग्स मेन्यू की भाषा'))
 choices(b,['English','हिन्दी'],pref.language||'English',v=>{
  if(!saveDevice('menu',v))return failed(Error('Device storage unavailable.'))
  pref.language=v
  settings(tr('Saved on this device','इस डिवाइस पर सेव हुआ'))
 })
}
function photo(){
 const b=panel('Change Profile Photo'),input=element('input'),img=element('img')
 input.type='file';input.accept='image/png,image/jpeg,image/webp'
 img.style.cssText='width:96px;height:96px;object-fit:cover;border-radius:50%;margin:auto'
 img.src=pref.photo||'/gyro/gr-mark.png'
 let file,preview
 const submit=button('Save photo',()=>working(()=>upload(file)))
 submit.disabled=true
 input.onchange=async()=>{
  submit.disabled=true
  try{
   const original=input.files[0]
   if(!original||original.size>5242880)throw Error()
   const bitmap=await createImageBitmap(original),c=element('canvas'),n=Math.min(bitmap.width,bitmap.height)
   c.height=c.width=200
   c.getContext('2d').drawImage(bitmap,(bitmap.width-n)/2,(bitmap.height-n)/2,n,n,0,0,200,200)
   bitmap.close()
   file=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.85))
   if(!file)throw Error()
   if(preview)URL.revokeObjectURL(preview)
   preview=URL.createObjectURL(file)
   img.src=preview
   img.onload=()=>URL.revokeObjectURL(preview)
   submit.disabled=false
  }catch{message('dialog-error','Choose an image up to 5 MB.')}
 }
 async function upload(blob){
  try{
   const response=await fetch('/gyro/api/squad/photo',{method:blob?'POST':'DELETE',headers:{'X-Gyro-Request':'1','Content-Type':'image/jpeg'},body:blob})
   if(!response.ok)throw Error('Could not update photo.')
   await load();settings('Photo updated')
  }catch(e){failed(e)}
 }
 b.append(img,input,submit,button('Remove photo',()=>working(()=>upload()),'secondary'))
}
function verify(phone){
 const b=panel(phone?'Mobile Number':info.email?tr('Verify Email','ईमेल सत्यापित करें'):tr('Add Email','ईमेल जोड़ें'))
 if(dashboard.provider==='discord'){b.append(element('p','Login details are managed by Discord.'));return}
 if(phone){b.append(element('p',dashboard.profile.loginIdentifier));return}
 if(info.verified){b.append(element('p',info.email+' · Verified'));return}
 b.append(element('p',info.email?tr('Verify your linked address. It cannot be changed.','इसी पते को सत्यापित करें। इसे बदला नहीं जा सकता।'):tr('Use your GYRO password. Once verified, this email cannot be changed.','अपना GYRO पासवर्ड डालें। सत्यापन के बाद ईमेल बदला नहीं जा सकेगा।')))
 const email=field('Email address','email',{type:'email',value:info.email||'',readOnly:!!info.email})
 b.append(settingsForm([email,field('Current password','password',{type:'password',autocomplete:'current-password'})],'Send code',async f=>{
  await api('/account/email',{method:'POST',body:Object.fromEntries(f)})
  b.replaceChildren(element('p','Enter the code sent to '+f.get('email')),settingsForm([field('Email code','code',{inputMode:'numeric',pattern:'[0-9]{6}'})],'Verify',async data=>{
   await api('/account/email/confirm',{method:'POST',body:{email:f.get('email'),code:data.get('code')}})
   await load();settings('Email verified')
  }))
 }))
}
function password(){
 const b=panel('Change Password')
 if(dashboard.provider==='discord'){b.append(element('p','Change your password in Discord.'));return}
 const opt={type:'password',minLength:10,maxLength:128,autocomplete:'new-password'}
 b.append(settingsForm([field('Current password','password',{type:'password',autocomplete:'current-password'}),field('New password · 10–128 characters','next',opt),field('Confirm password','confirm',opt)],'Change password',async f=>{
  if(f.get('next')!==f.get('confirm'))throw Error('Passwords do not match.')
  await api('/account/password',{method:'POST',body:{password:f.get('password'),next:f.get('next')}})
  settings('Password changed. Other sessions signed out.')
 }))
}
async function showPrivacyPolicy(){
 const box=panel(tr('Privacy Policy','गोपनीयता नीति'))
 box.classList.add('policy-copy')
 skeleton(box)
 try{
  const response=await fetch('/gyro/privacy.html')
  if(!response.ok)throw Error()
  const policy=new DOMParser().parseFromString(await response.text(),'text/html').querySelector('main')
  if(!policy?.querySelector('p'))throw Error()
  policy.querySelectorAll(':scope > a, h1').forEach(node=>node.remove())
  policy.querySelectorAll('a').forEach(link=>{
   link.target='_blank'
   link.rel='noopener noreferrer'
  })
  box.replaceChildren(...policy.children)
 }catch{
  box.replaceChildren(element('p','Could not load the privacy policy.'),button('Try again',showPrivacyPolicy))
 }
}
const gameRules={
 cs:[
  ["Team Size", "Har team me 4 players hone chahiye."],
  ["Same Active Skill", "Ek hi team ke 2 players same active skill use nahi kar sakte."],
  ["Character Skills", "Sirf tournament me allowed character skills use kar sakte ho."],
  ["Gun Attributes", "Gun skin ke extra attributes OFF rahenge."],
  ["Hacking", "Hack, panel, script, macro, config ya kisi bhi third-party tool ka use strictly prohibited hai."],
  ["Emulator", "PC aur emulator players allowed nahi hain."],
  ["Teaming", "Opponent team ke saath teaming karna allowed nahi hai."],
  ["Bug & Glitch", "Kisi bhi bug ya glitch ka intentionally advantage lena allowed nahi hai."],
  ["Player Replacement", "Match start hone ke baad player change nahi kar sakte."],
  ["Room ID & Password", "Kisi bhi outsider ko room details share karna allowed nahi hai."],
  ["Network Issue", "Personal internet, lag ya device issue ke liye rematch nahi milega."],
  ["Abusive Behaviour", "Gaali-galauj aur opponent ko disrespect karna allowed nahi hai."],
  ["Screen Recording", "Admin verification ke liye gameplay recording maang sakta hai."],
  ["Match Result", "Jo team required rounds pehle jeetegi, wahi winner hogi."]
 ],
 br:[
  ["Team Size", "Solo, Duo ya Squad ke according players hone chahiye."],
  ["Same Active Skill", "Ek hi team ke 2 players same active skill use nahi kar sakte."],
  ["Teaming", "Dusri team ya kisi opponent ke saath teaming karna strictly prohibited hai."],
  ["Hacking", "Hack, panel, script, macro, config ya kisi bhi third-party tool ka use strictly prohibited hai."],
  ["Emulator", "PC aur emulator players allowed nahi hain."],
  ["Gun Attributes", "Gun skin ke extra attributes OFF rahenge."],
  ["Bug & Glitch", "Map ke andar glitch, underground glitch ya kisi unfair trick ka use allowed nahi hai."],
  ["Player UID", "Registered gaming UID se hi match khelna hoga."],
  ["Slot Rule", "Apni assigned slot me hi baithna hoga."],
  ["Room ID & Password", "Kisi bhi outsider ko room details share karna allowed nahi hai."],
  ["Network Issue", "Personal network, battery ya device issue par rematch nahi milega."],
  ["Kill Counting", "Sirf official match result me show hone wali kills count hongi."],
  ["Revival", "Revival tournament ki room settings ke according allowed hoga."],
  ["Screen Recording", "Admin verification ke liye gameplay recording maang sakta hai."],
  ["Winning Criteria", "Winner aur prize distribution tournament ke announced format, placement aur kills ke according decide honge."]
 ]
}
function gameRulesMenu(){
 const box=panel('Game Rules')
 const list=element('div',undefined,'group')
 for(const [mode,label] of [['cs','Clash Squad'],['br','Battle Royale']]){
  const title=mode.toUpperCase()+' Rules'
  const row=button('',()=>showGameRules(mode,title),'pref')
  row.append(element('span',title),element('small',label),element('i','›'))
  list.append(row)
 }
 box.append(list)
}
function showGameRules(mode,title){
 const box=panel(title)
 dialog.classList.add('game-rules-detail')
 settingsBack.setAttribute('aria-label','Back to Game Rules')
 const list=element('ol',undefined,'game-rules')
 for(const [name,text] of gameRules[mode]){
  const item=element('li')
  item.append(element('strong',name),' – '+text)
  list.append(item)
 }
 box.append(list)
}
function faq(){
 const b=panel('Help & FAQ')
 for(const [q,a] of [['How do I find a squad?','Open Profile → Team Finder → Teams and request to join.'],['How do I invite a player?','Choose a player in Team Finder and tap Invite. Create a team if prompted.'],['How do I enter a squad match?','Open Home → Full Map → Squad. Check the four gaming IDs before submitting.'],['Why is my entry pending?','Staff review your request. A rejection returns the held entry fee.']]){
 const d=element('details');d.append(element('summary',q),element('p',a));b.append(d)
 }
}
function exitAccount(remove){
 const b=panel(remove?'Delete Account':'Sign Out')
 if(remove){
 b.append(element('p',s.deletionRequested?'Your request is pending owner approval. You can cancel it until approval.':'You can request deletion with any balance. Once approved, your account, wallet balance, bonuses, pending payments, entries and chats will be permanently deleted. No refund will be issued.'))
 const send=async data=>{await patch({removal:!s.deletionRequested,word:data?.get("word")});await load();settings(s.deletionRequested?'Request submitted for review':'Request cancelled')}
 if(s.deletionRequested)b.append(button('Cancel request',()=>working(send).catch(failed)))
 else b.append(settingsForm([field('Type DELETE to confirm','word',{pattern:'DELETE'})],'Request deletion',send))
 }else b.append(button('Sign out of GYRO',()=>{dialog.close();select('sign-out').click()}))
 b.append(button('Back',()=>settings(),'secondary'))
}

select('profile-team-finder').onclick=openFinder
select('nav-team-finder').onclick=openFinder

const teamSlide=element('section',undefined,'home-hero team-hero')
teamSlide.inert=true
teamSlide.innerHTML=`<div class="home-hero-copy">
 <span class="home-eyebrow">TEAM FINDER</span>
 <h2>FIND YOUR <span>SQUAD</span></h2>
 <p>Find teammates by role or join a team.</p>
 <div class="home-hero-actions"><button type="button" class="button">Open Team Finder →</button></div>
</div>`
teamSlide.querySelector('button').onclick=()=>openFinder()

const teamDot=element('button')
teamDot.setAttribute('aria-label','Team Finder')
teamDot.setAttribute('aria-pressed','false')
const teamIndex=dots.length
teamDot.onclick=()=>changeSlide(teamIndex)
slides.querySelector('.slide-track').append(teamSlide)
slides.querySelector('.slide-dots').append(teamDot)
dots.push(teamDot)
window.addEventListener('gyro-player',()=>init())
window.addEventListener('gyro-chat-invite',()=>{
 if(dialog.open&&host.isConnected&&current==='players')render('Invitation sent')
})
init()
})()
