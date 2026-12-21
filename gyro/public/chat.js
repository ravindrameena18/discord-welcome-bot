(()=>{
const bell=select('notification-bell')
const icon=document.createElement('button')
icon.type='button'
icon.className='notification-bell'
icon.id='messages'
icon.hidden=true
icon.setAttribute('aria-label','Messages')
icon.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a9 9 0 0 1-12.8 8.2L3 21l1.4-5A9 9 0 1 1 21 11.5Z M8 10h8M8 14h5"/></svg><span class="notification-count" hidden></span>'
bell.before(icon)
const win=document.createElement('dialog')
win.id='connect'
win.setAttribute('aria-label','GYRO Connect')
document.body.append(win)
const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const btn=(id,label,c='')=>'<button type="button" data-do="'+id+'" class="'+c+'">'+label+'</button>'
const header=(title,sub)=>'<header><button type="button" data-do="back" class="back" aria-label="Back"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4 7 10l6 6"/></svg></button><div class="grow"><b>'+esc(title)+'</b>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</div>'+btn('options','•••')+'</header>'
const labels={requests:'Allow message requests',alerts:'Message notifications',online:'Show online status'}
const clock=new Intl.DateTimeFormat('en-IN',{hour:'numeric',minute:'2-digit'})
const channel='/squad/chat'
const post=body=>api(channel,{method:'POST',body})
let tab='All',target='',menu=false,privacy=false,fromDialog=false,search='',data,version=0,busy=false,timer,identity,loading=false
const current=()=>data?.chats.find(c=>c.id===target)
const query=()=>target?'?target='+encodeURIComponent(target):''
function badge(n=data.chats.reduce((a,c)=>a+c.unread,0)){
 icon.lastChild.hidden=!n
 icon.lastChild.textContent=n>99?'99+':n
}
function feedback(text){
 win.querySelector('.chat-info')?.remove()
 const notice=element('div',text,'chat-info')
 notice.setAttribute('role','status')
 win.append(notice)
 setTimeout(()=>notice.remove(),3500)
}
function syncChatLayer(){
 win.classList.toggle('messenger-child',Boolean(target&&!fromDialog))
}
function showChatLoading(){
 syncChatLayer()
 const block=cls=>'<span class="skeleton-block '+cls+'"></span>'
 const c=current()
 if(target){
  const group=target.startsWith('team:')
  const subtitle=group?'Team chat':c?[c.role,c.online?'Online':''].filter(Boolean).join(' · '):''
  const shapes=['short','out medium','out short','long','out long','medium']
  win.innerHTML=header(c?.name||(group?'Team chat':'Chat'),subtitle)+
   '<section class="thread-loading" role="status" aria-label="Loading messages">'+
   shapes.map(shape=>block('ghost-message '+shape)).join('')+'</section>'+
   '<div class="composer-loading" aria-hidden="true">'+block('ghost-input')+block('ghost-send')+'</div>'
 }else{
  const row='<div class="person">'+block('ghost-avatar')+'<div class="grow">'+block('ghost-name')+block('ghost-preview')+'</div></div>'
  win.innerHTML=header('Messenger')+
   '<nav inert>'+['All','Friends','Squad','Requests'].map(t=>btn('tab:'+t,t,tab===t?'sel':'')).join('')+'</nav>'+
   '<input class="ghost-search" disabled placeholder="Search by name or role">'+
   '<section class="inbox-loading" role="status" aria-label="Loading conversations">'+row.repeat(5)+'</section>'+
   btn('find','＋  Find players','wide')
 }
 win.querySelector('[data-do="options"]').disabled=true
}
function inbox(){
 const pending=data.chats.filter(c=>c.state==='request').length
 const classes={Friends:['friend'],Requests:['request','sent'],Squad:['team'],All:['friend','team','sent','request']}
 const rows=data.chats.filter(c=>classes[tab].includes(c.state)).map(c=>{
  const initials=c.name.split(/\s+/).map(x=>Array.from(x)[0]).join('').slice(0,2).toUpperCase()
  const team=c.state==='team'
  const tag=team?'SQUAD':c.state==='request'?'REQUEST':c.state==='sent'?'SENT':''
  return '<div class="person" data-name="'+esc(c.name+' '+(c.role||''))+'"><div class="portrait p'+(team?'team':parseInt(c.id.slice(-1),16)%3+1)+'">'+esc(initials)+(c.online?'<i></i>':'')+'</div>'+
    btn('open:'+c.id,'<strong>'+esc(c.name)+' <em>'+tag+'</em></strong><small>'+esc(c.last||'Start a conversation')+'</small>','grow')+
    (c.unread?'<mark>'+c.unread+'</mark>':'<small>'+(c.muted?'Muted':'›')+'</small>')+'</div>'
 }).join('')
 return header('Messenger')+'<nav>'+Object.keys({All:1,Friends:1,Squad:1,Requests:1}).map(t=>btn('tab:'+t,t+(t==='Requests'&&pending?' · '+pending:''),tab===t?'sel':'')).join('')+'</nav><input id="look" placeholder="Search by name or role" value="'+esc(search)+'"><section>'+rows+'</section><p id="empty">No conversations here yet.</p>'+btn('find','＋  Find players','wide')
}
// Keep local bubbles until the server history contains the same client ID.
const outbox=new Map()
function reconcile(messages){
 for(const m of messages)if(m.self&&m.clientId)outbox.delete(m.clientId)
}
function outgoing(){
 return [...outbox.values()].filter(m=>m.room===target)
}
function messageText(text){
 if(current().state!=='team')return esc(text)
 const names=data.team.members.map(p=>p.name).sort((a,b)=>b.length-a.length)
 // Match literal gaming names, including spaces and punctuation.
 let html='',start=0
 for(let i=text.indexOf('@');i>=0;i=text.indexOf('@',i+1)){
  if(i&&!/\s/.test(text[i-1]))continue
  const name=names.find(n=>text.startsWith(n,i+1)&&!/[\p{L}\p{N}_]/u.test(text.slice(i+1+n.length,i+3+n.length)))
  if(!name)continue
  html+=esc(text.slice(start,i))+'<strong class="mention">@'+esc(name)+'</strong>'
  i+=name.length
  start=i+1
 }
 return html+esc(text.slice(start))
}
function setupMentions(input,members){
 const box=document.createElement('div')
 box.className='mentions'
 box.id='team-mentions'
 box.hidden=true
 box.setAttribute('role','listbox')
 box.setAttribute('aria-label','Team members')
 input.before(box)
 input.placeholder='Message...  @ to mention'
 input.setAttribute('role','combobox')
 input.setAttribute('aria-controls',box.id)
 input.setAttribute('aria-autocomplete','list')
 let active=0
 function hide(){
  box.hidden=true
  input.setAttribute('aria-expanded','false')
  input.removeAttribute('aria-activedescendant')
 }
 function select(index){
  active=(index+box.children.length)%box.children.length
  Array.from(box.children).forEach((el,i)=>el.setAttribute('aria-selected',String(i===active)))
  input.setAttribute('aria-activedescendant',box.children[active].id)
  box.children[active].scrollIntoView({block:'nearest'})
 }
 function update(){
  hide()
  const pos=input.selectionStart
  if(document.activeElement!==input||pos!==input.selectionEnd)return
  const before=input.value.slice(0,pos),at=before.lastIndexOf('@')
  if(at<0||(at&&!/\s/.test(before[at-1])))return
  const query=before.slice(at+1).toLowerCase()
  const matches=members.filter(p=>p.name.toLowerCase().includes(query))
  if(!matches.length)return
  box.replaceChildren()
  for(const {name} of matches){
   const option=document.createElement('div')
   option.id='mention-'+box.children.length
   option.setAttribute('role','option')
   option.textContent='@'+name
   option.onmousedown=e=>e.preventDefault()
   option.onclick=()=>{
    const token='@'+name+' '
    if(input.value.length-(pos-at)+token.length>input.maxLength)return feedback('Message too long')
    input.setRangeText(token,at,pos,'end')
    input.focus()
    hide()
   }
   box.append(option)
  }
  box.hidden=false
  input.setAttribute('aria-expanded','true')
  select(0)
 }
 input.oninput=input.onclick=input.onfocus=update
 input.onblur=hide
 input.onkeyup=e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key))update()}
 input.onkeydown=e=>{
  if(box.hidden||e.isComposing||!['Escape','ArrowDown','ArrowUp','Enter'].includes(e.key))return
  e.preventDefault()
  e.stopPropagation()
  if(e.key==='Escape')hide()
  else if(e.key==='Enter')box.children[active].click()
  else select(active+(e.key==='ArrowDown'?1:-1))
 }
 input.form.addEventListener('submit',hide)
 update()
}
function bubbles(){
 return (data.more?btn('older','Earlier messages'):'')+data.messages.concat(outgoing()).map(m=>'<div class="bubble '+(m.self?'self':'')+'">'+(current().state==='team'&&!m.self?'<b>'+esc(m.name)+'</b>':'')+messageText(m.text)+'<small>'+esc(new Date(m.at).toLocaleDateString('en-IN',{day:'numeric',month:'short'})+' · '+clock.format(new Date(m.at)))+(m.status?' · '+esc(m.status):'')+'</small>'+(m.failed?btn('editFailed:'+m.clientId,'Edit message'):'')+'</div>').join('')
}
function thread(c){
 const group=c.state==='team',team=data.team
 const member=team?.members.some(p=>p.id===target)
 const detail=group?team.members.map(p=>esc(p.name)).join(' · '):member?'Your teammate':
   team?.sent.includes(target)?'Team invite sent ✓':team?.captain&&team.members.length<5&&c.state==='friend'?btn('invite','＋ Invite to '+esc(team.name),'sel'):''
 const composer=c.state==='request'?'<div class="context">'+btn('reject','Decline')+' '+btn('accept','Accept request','sel')+'</div>':
   c.state==='sent'?'<p>Waiting for your request to be accepted.</p>':!data.profileReady?'<p>Save your gaming name in Edit Profile first.</p>':
   '<form><input required maxlength="500" autocomplete="off" placeholder="'+(c.state==='new'?'Send a message request…':'Message…')+'" aria-label="Message"><button aria-label="Send" class="send"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3l18 9-18 9 3-9zM6 12h15"/></svg></button></form>'
 return header(c.name,group?team.members.length+'/5 members · Team chat':[c.role,c.online?'Online':''].filter(Boolean).join(' · '))+'<div class="context">'+detail+'</div><section id="stream">'+bubbles()+'</section>'+composer
}
function draw(){
 syncChatLayer()
 const oldInput=win.querySelector('form input')
 const draft=oldInput?.value
 const focused=oldInput&&document.activeElement===oldInput
 const c=current()
 const privacyPage=()=>header('Chat & Privacy','GYRO CONNECT')+Object.entries(labels).map(([key,label])=>'<label>'+label+'<input type="checkbox" data-pref="'+key+'" '+(data.prefs[key]?'checked':'')+'></label>').join('')+'<h4>Blocked players</h4>'+ (data.blocked.map(p=>btn('unblock:'+p.id,'Unblock '+esc(p.name))).join('')||'<p>None</p>')
 const options=c&&!privacy?btn('mute',c.muted?'Unmute':'Mute chat')+(c.state!=='team'?btn('block','Block player'):'')+btn('report','Report latest incoming message'):''
 win.innerHTML=(privacy?privacyPage():c?thread(c):inbox())+(menu?'<aside>'+options+btn('privacy','Chat & Privacy')+'</aside>':'')
 const newInput=win.querySelector('form input')
 if(newInput&&draft){
  newInput.value=draft
  newInput.setSelectionRange(oldInput.selectionStart,oldInput.selectionEnd)
  if(focused)newInput.focus()
 }
 if(newInput&&c?.state==='team')setupMentions(newInput,data.team.members)
 const stream=win.querySelector('#stream')
 if(stream)stream.scrollTop=stream.scrollHeight
 const look=win.querySelector('#look')
 if(look){
  look.oninput=()=>{
   search=look.value
   win.querySelectorAll('.person').forEach(el=>el.hidden=!el.dataset.name.toLowerCase().includes(search.toLowerCase()))
   win.querySelector('#empty').hidden=!!win.querySelector('.person:not([hidden])')
  }
  look.oninput()
 }
}
async function refresh(force=false){
 if(!identity||(!force&&(document.hidden||loading||busy||menu||privacy)))return
 const seq=++version
 loading=true
 try{
  if(!win.open){
   const summary=await api(channel+'?summary=1')
   if(seq===version)badge(summary.count)
   return
  }
  const result=await api(channel+query())
  if(seq!==version)return
  reconcile(result.messages)
  const old=current(),next=result.chats.find(c=>c.id===target)
  if(!force && win.open && target && old?.state===next?.state && next && JSON.stringify(data.team)===JSON.stringify(result.team)){
   const stream=win.querySelector('#stream')
   if(stream && result.messages.at(-1)?.id!==data.messages.at(-1)?.id){
    const last=result.messages.findIndex(m=>m.id===data.messages.at(-1)?.id)
    if(last>=0){result.messages=data.messages.concat(result.messages.slice(last+1));result.more=data.more}
    const bottom=stream.scrollHeight-stream.scrollTop-stream.clientHeight<60
    data=result
    stream.innerHTML=bubbles()
    if(bottom)stream.scrollTop=stream.scrollHeight
   }
   data.chats=result.chats
  }else{
   data=result
   if(win.open){
    const focused=win.querySelector('input:focus'),pos=focused?.selectionStart
    draw()
    if(focused&&win.querySelector('#look')){const field=win.querySelector('#look');field.focus();field.setSelectionRange(pos,pos)}
   }
  }
  if(win.open&&!privacy&&!document.hidden&&next?.unread&&result.messages.length){
   await post({op:'read',target,before:result.messages.at(-1).id})
   if(seq!==version)return
   next.unread=0
  }
  badge()
 }catch(err){
  if(seq!==version||!win.open)return
  if(force&&target&&err.message!=='Failed to fetch'){target='';menu=false;privacy=false;data=null;syncChatLayer()}
  if(force||!data)win.innerHTML=header('Messenger')+'<p>'+esc(err.message)+'</p>'+btn('retry','Retry','wide')
 }finally{if(seq===version)loading=false}
}
function open(id=''){
 if(!identity)return authDialog()
 closePlayerNotifications()
 fromDialog=dialog.open
 target=id==='privacy'?'':id
 privacy=id==='privacy'
 menu=false;tab='All';search=''
 if(!win.open)win.showModal()
 schedule()
 showChatLoading()
 refresh(true)
}
window.connectChat=open
icon.onclick=()=>open()
function back(){
 if(menu){menu=false;win.querySelector('aside')?.remove();return}
 if(privacy&&target){privacy=false;draw();return}
 if((target||privacy)&&!fromDialog){target='';privacy=false;openInbox();return}
 win.close()
}
// Android may have no navigable history entry after a notification launch.
window.gyroMessengerBack=()=>{
 if(!win.open||document.querySelector('#block-player[open]'))return false
 back()
 return true
}
function openInbox(){
 if(data)draw()
 else showChatLoading()
 refresh(true)
}
win.addEventListener('cancel',e=>{
 if(menu||((target||privacy)&&!fromDialog)||(privacy&&target)){e.preventDefault();back()}
})
win.onclose=()=>{if(win.open)return;version++;loading=false;target='';privacy=menu=false;win.replaceChildren();data=null;refresh()}
async function act(work){
 if(busy)return
 const account=identity
 busy=true
 try{await work();if(account===identity&&win.open)await refresh(true)}
 catch(e){if(win.open&&account===identity)feedback(e.message)}
 finally{busy=false}
}
win.onchange=e=>{
 const key=e.target.dataset.pref
 if(!key)return
 const value=e.target.checked
 e.target.checked=!value
 act(async()=>{
  await post({op:'preference',target:key,value})
 })
}
function confirmBlock(){
 const player=current(),account=identity
 if(!player||player.state==='team')return false
 win.querySelector('aside')?.remove()
 const prompt=document.createElement('dialog')
 prompt.id='block-player'
 prompt.setAttribute('aria-labelledby','block-heading')
 prompt.setAttribute('aria-describedby','block-detail')
 prompt.innerHTML='<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/></svg>'+
  '<h2 id="block-heading">Block '+esc(player.name)+'?</h2>'+
  '<p id="block-detail">This player won’t be able to send you private messages. You can unblock them in Chat &amp; Privacy.</p>'+
  '<div><button type="button" autofocus>Cancel</button><button type="button">Block player</button></div>'
 document.body.append(prompt)
 const [cancel,confirmButton]=prompt.querySelectorAll('button')
 cancel.onclick=()=>prompt.close()
 confirmButton.onclick=()=>prompt.close('block')
 const dismiss=()=>prompt.close()
 win.addEventListener('close',dismiss,{once:true})
 return new Promise(resolve=>{
  prompt.onclose=()=>{
   win.removeEventListener('close',dismiss)
   prompt.remove()
   resolve(prompt.returnValue==='block'&&win.open&&account===identity&&player.id===target)
  }
  prompt.showModal()
 })
}
win.onclick=async e=>{
 const b=e.target.closest('[data-do]')
 if(!b)return
 const [op,...parts]=b.dataset.do.split(':'),key=parts.join(':')
 if(op==='back')return back()
 if(busy)return
 if(op==='retry')return open()
 if(!data)return
 if(op==='editFailed'){
  const item=outbox.get(key),input=win.querySelector('form input')
  if(!item?.failed||item.room!==target||!input)return
  if(input.value)return feedback('Finish your current draft first.')
  input.value=item.text
  outbox.delete(key)
  paintStream()
  input.focus()
  return
 }
 if(op==='options'){
  if(!data)return
  if(privacy)return back()
  const draft=win.querySelector('form input')?.value
  menu=!menu;draw()
  if(draft)win.querySelector('form input').value=draft
  return
 }
 menu=false
 if(op==='tab'){tab=key;search='';return draw()}
 if(op==='open'){target=key;showChatLoading();return refresh(true)}
 if(op==='find'){win.close();return select('profile-team-finder').click()}
 if(op==='privacy'){privacy=true;return draw()}
 if(op==='older'){
  const stamp=version
  try{
   const result=await api(channel+query()+'&before='+data.messages[0].id)
   if(stamp!==version)return
   const stream=win.querySelector('#stream'),height=stream.scrollHeight
   data.messages=result.messages.concat(data.messages);data.more=result.more
   stream.innerHTML=bubbles();stream.scrollTop=stream.scrollHeight-height
  }catch(e){feedback(e.message)}
  return
 }
 if(op==='report'&&!confirm('Report the most recent message from another player for staff review?'))return
 if(op==='block'&&!await confirmBlock())return
 const recipient=target
 act(async()=>{
  if(op==='invite'){
   await api('/squad',{method:'POST',body:{op,target,team:data.team.id.slice(5)}})
   window.dispatchEvent(new Event('gyro-chat-invite'))
  }
  else await post({op,target:key||target,value:op==='mute'?!current().muted:true})
  if(!win.open||recipient!==target)return
  if(op==='reject'||op==='block'){if(fromDialog)return win.close();target='';tab='All'}
  if(op==='accept')tab='Friends'
  if(op==='report')setTimeout(()=>{if(win.open)feedback('Report saved for review.')},500)
 })
}
function paintStream(bottom=false){
 const stream=win.querySelector('#stream')
 if(!stream||!current())return
 const nearEnd=stream.scrollHeight-stream.scrollTop-stream.clientHeight<60
 stream.innerHTML=bubbles()
 if(bottom||nearEnd)stream.scrollTop=stream.scrollHeight
}
async function send(item){
 const {clientId,room,text}=item
 try{
  await post({op:'send',target:room,text,clientId})
  item.status='Sent'
 }catch(err){
  item.failed=true
  item.status='Send unconfirmed'
  if(outbox.has(clientId)&&room===target&&win.open)feedback(err.message)
 }
 if(!outbox.has(clientId)||room!==target||!win.open)return
 paintStream()
 if(!item.failed&&current()?.state==='new')refresh(true)
}
win.onsubmit=e=>{
 e.preventDefault()
 const input=e.target.querySelector('input'),text=input.value.trim()
 if(!text||busy||!current())return
 if(current().state==='new'&&outgoing().some(m=>!m.failed))return feedback('Wait for your message request to be accepted.')
 const clientId=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
 const item={clientId,room:target,text,self:true,at:Date.now(),status:'Sending…'}
 outbox.set(clientId,item)
 input.value=''
 input.focus()
 paintStream(true)
 void send(item)
}
function schedule(){
 clearTimeout(timer)
 if(identity)timer=setTimeout(async()=>{
  const account=identity
  await refresh()
  if(account===identity)schedule()
 },win.open?(target?1200:3000):20000)
}
function init(){
 const next=dashboard?.username?dashboard.provider+':'+dashboard.username:null
 if(next===identity)return
 outbox.clear()
 identity=next;version++;loading=false;data=null
 if(win.open)win.close()
 icon.hidden=!identity;icon.lastChild.hidden=true
 clearTimeout(timer)
 if(!identity)return
 refresh();schedule()
 openNotification()
}
function openNotification(){
 const match=/^#messages(?:[/]((?:team:)?[a-f0-9]{24}))?$/.exec(location.hash)
 if(identity && match){
  history.replaceState(history.state,'',location.pathname+location.search+'#home')
  open(match[1])
 }
}
window.addEventListener('gyro-player',init)
window.addEventListener('hashchange',openNotification)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
init()
})()
