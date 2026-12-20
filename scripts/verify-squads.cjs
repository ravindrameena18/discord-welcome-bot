// Run with mongodb-memory-server-core, playwright-core and Chrome installed. Uses only a temporary replica set.
const assert=require('node:assert/strict'),m=require('mongoose'),express=require('express'),crypto=require('crypto')
const {MongoMemoryReplSet}=require('mongodb-memory-server-core')
const {Account,Session}=require('../models/GyroAccount')
const {HANDLE_VERSION}=require('../services/gyroHandle')
process.env.GUILD_ID='123'
let otp
process.env.GYRO_EMAIL_OTP_SECRET=crypto.randomBytes(32).toString('hex')
const mail=require('../services/gyroEmail')
mail.isGyroEmailConfigured=()=>true
mail.sendGyroEmailVerificationCode=async(email,code)=>{otp=code}
const {mountGyro}=require('../gyro/server')
;(async()=>{
const rs=await MongoMemoryReplSet.create({replSet:{count:1}})
let server
try{
 await m.connect(rs.getUri())
 const app=express()
 mountGyro(app,{})
 server=app.listen(0,'127.0.0.1')
 await require('node:events').once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const salt='local',pass='local-password',passwordHash=crypto.scryptSync(pass,salt,64).toString('hex')
 const token=n=>crypto.createHash('sha256').update('local'+n).digest('hex')
 const call=async(n,path='',body,method=body?'POST':'GET',expected=200)=>{
 const route=path.startsWith('/account')?path:'/squad'+path
 const r=await fetch(origin+'/gyro/api'+route,{method,headers:{Cookie:'gyro_session='+token(n),'X-Gyro-Request':'1','Content-Type':'application/json'},body:JSON.stringify(body)})
 const res=await r.text()
 assert.equal(r.status,expected,route+' '+res.slice(0,150))
 return JSON.parse(res)
 }
 let ids=[]
 for(let i=0;i<6;i++){
 const userId='gyro_'+i,username='test'+i
 await Account.create({_id:userId,username,handle:username,handleVersion:HANDLE_VERSION,displayName:'Local '+i,salt,passwordHash,phone:'+91900000000'+i})
 await Session.create({_id:crypto.createHash('sha256').update(token(i)).digest('hex'),userId,expiresAt:new Date(Date.now()+3600000)})
 await call(i,'/profile',{ign:'Player '+i,uid:'911110'+i,role:'Sniper',rank:'Heroic',lang:'Hindi',looking:true},'PATCH')
 ids.push((await call(i,'/profile')).profile._id)
 }
 await call(99,'/profile',undefined,'GET',401)
 const email='test@example.com'
 await call(2,'/account/email',{email,password:pass})
 await call(3,'/account/email/confirm',{email,code:otp},'POST',400)
 await call(2,'/account/email/confirm',{email,code:otp})
 assert.equal((await call(2,'/profile')).verified,true)
 await call(2,'/account/email/confirm',{email,code:otp},'POST',400)
 await call(2,'/account/email',{email:'new@example.com',password:pass},'POST',400)
 await call(3,'/account/email',{email,password:pass},'POST',400)
 assert.equal((await call(2,'/profile')).email,email)
 const players=(await call(0)).players
 assert.equal(players.length,5);assert(players.every(p=>p.uid&&p.rank==='Heroic'&&!p.owner&&!p.phone&&!p.email))
 await call(1,'/profile',{publicUid:false,publicRank:false},'PATCH')
 const hidden=(await call(0)).players.find(p=>p.ign==='Player 1')
 assert(hidden&&!hidden.uid&&!hidden.rank)
 await call(0,'',{op:'create',name:'Test'})
 const team=(await call(0)).mine.id
 await call(1,'',{op:'disband',team},'POST',400)
 await call(1,'',{op:'accept',team},'POST',400)
 await call(0,'',{op:'invite',target:ids[1],team})
 assert.equal((await call(1)).incoming.length,1)
 await call(1,'',{op:'accept',team})
 for(let i=2;i<6;i++)await call(i,'',{op:'request',team})
 await call(0,'',{op:'approve',target:ids[2],team})
 await call(0,'',{op:'approve',target:ids[3],team})
 assert((await call(4)).teams.some(t=>t.id===team))
 const race=await Promise.allSettled([4,5].map(i=>call(0,'',{op:'approve',target:ids[i],team})))
 assert.equal(race.filter(x=>x.status==='fulfilled').length,1)
 assert.equal((await call(0)).mine.size,5)
 assert.equal((await call(0,'/profile')).mates.length,4)
 await call(0,'/account/password',{password:'bad',next:'new-password'},'POST',400)
 await call(0,'/account/password',{password:pass,next:'new-password'})
 const wallet=await require('../models/Wallet').create({_id:'test',guildId:'123',userId:'gyro_1',bonusBalance:5})
 await call(1,'/profile',{removal:true},'PATCH',400)
 const ledger=require('../models/WalletTransaction')
 const pending=await ledger.create({_id:'p',userId:'gyro_5',guildId:'123',kind:'tournament_entry',amount:10,status:'pending'})
 await call(5,'/profile',{removal:true},'PATCH',400)
 await pending.deleteOne()
 await call(5,'/profile',{removal:true},'PATCH')
 await call(5,'/profile',{removal:false},'PATCH')
 console.log('API passed')
 const b=await require('playwright-core').chromium.launch({channel:'chrome'})
 try{
 const ctx=await b.newContext({viewport:{width:390,height:844},serviceWorkers:'block'})
 await ctx.addCookies([{name:'gyro_session',value:token(0),url:origin+'/'}])
 const page=await ctx.newPage()
 await page.route('https://**',r=>r.abort())
 const errors=[];page.on('pageerror',e=>errors.push(e.message))
 page.on('console',e=>{if(e.type()==='error')console.log(e.text().slice(0,180))})
 page.on('response',r=>{if(r.status()>=400)console.log(r.status(),r.url())})
 page.setDefaultTimeout(5000)
 let releaseProfile,reads=0
 const gate=new Promise(resolve=>{releaseProfile=resolve})
 await page.route('**/gyro/api/squad/profile',async route=>{
  if(route.request().method()==='GET'){reads++;await gate}
  await route.continue()
 })
 let releaseStyles
 const styleGate=new Promise(resolve=>{releaseStyles=resolve})
 await page.route('**/gyro/finder.css*',async route=>{await styleGate;await route.continue()})
 await page.goto(origin+'/gyro/app.html#profile-view')
 try{
  await page.locator('#profile-settings').click()
  await page.locator('dialog[open] .prefs [role=status]').waitFor()
 }finally{releaseProfile()}
 await page.locator('.pref').first().waitFor()
 await page.locator('#close-dialog').click()
 await page.locator('#profile-settings').click()
 await page.locator('.pref').first().click()
 try{
  const loader=page.locator('dialog[open] [role=status] .skeleton-block').first()
  await loader.waitFor()
  assert.equal(await page.locator('#edit').count(),0)
  await page.locator('.settings-back').click()
  await page.locator('.pref').filter({hasText:'Team Finder'}).click()
  await loader.waitFor()
  assert.equal(await page.locator('dialog nav button').count(),0)
  await page.locator('.settings-back').click()
  await page.locator('.pref').first().click()
 }finally{releaseStyles()}
 assert.equal(reads,1,'Reopening settings should reuse the signed-in profile')
 await page.locator('#edit input[name=ign]').fill('New IGN')
 assert.equal(await page.locator('#edit .grid').first().evaluate(el=>getComputedStyle(el).display),'grid')
 await page.locator('#edit button.gold').click()
 await page.getByText('Profile saved',{exact:true}).waitFor()
 assert.equal((await call(0,'/profile')).profile.ign,'New IGN')
 await page.locator('.settings-back').click()
 let releaseFinder
 const finderGate=new Promise(resolve=>{releaseFinder=resolve})
 const finderRoute=async route=>{await finderGate;await route.continue()}
 await page.route('**/gyro/api/squad?*',finderRoute)
 try{
 await page.getByText('Team Finder',{exact:true}).filter({visible:true}).last().click()
 const shimmer=page.locator('dialog main [role=status] .skeleton-block').first()
 await shimmer.waitFor()
 assert.notEqual(await shimmer.evaluate(el=>getComputedStyle(el).backgroundImage),'none')
 await page.locator('dialog nav button').last().click()
 await shimmer.waitFor()
 }finally{releaseFinder()}
 await page.unroute('**/gyro/api/squad?*',finderRoute)
 await page.getByText('Test · 5/5').waitFor()
 const disband=await page.locator('dialog [data-action=disband]').boundingBox()
 const refresh=await page.locator('dialog [data-action=refresh]').boundingBox()
 assert(refresh.x-disband.x-disband.width>=9)
 assert.equal(await page.getByText('+ Invite players').count(),0)
 await page.locator('#close-dialog').click()
 await page.locator('#profile-team-finder').click()
 await page.getByText('Find teammates',{exact:true}).waitFor()
 await page.locator('#close-dialog').click()
 for(const name of ['Change Profile Photo','Mobile Number','Add Email','Change Password','Language','Privacy & Security','Help & FAQ','Privacy Policy','Delete Account','Sign Out']){
  await page.locator('#profile-settings').click()
  if(name==='Language')assert.equal(await page.locator('.pref').filter({hasText:/Notifications|App Sounds/}).count(),0)
  await page.locator('.pref').filter({hasText:name}).first().click()
  if(name==='Privacy & Security')assert.equal(await page.locator('dialog .toggle input:checked').count(),2)
  if(name==='Change Profile Photo'){
   await page.locator('dialog input[type=file]').setInputFiles('gyro/public/gr-mark.png')
   await page.getByText('Save photo',{exact:true}).click()
   await page.getByText('Photo updated',{exact:true}).waitFor()
   await page.locator('.custom-photo').waitFor()
  }
  if(name==='Privacy Policy')await page.getByText('Records and requests').waitFor()
  await page.locator('#close-dialog').click()
 }
 await page.locator('.app-nav a[href="#home"]').click()
 await page.locator('.slide-dots button').last().click()
 await page.locator('.team-hero button').click()
 await page.getByText('Find teammates',{exact:true}).waitFor()
 await page.locator('#close-dialog').click()
 await page.setViewportSize({width:1366,height:768})
 await page.locator('#profile-nav-link').click()
 await page.locator('#profile-team-finder').click()
 await page.getByText('Find teammates',{exact:true}).waitFor()
 assert.deepEqual(errors,[])
 const photo=await ctx.request.get(origin+'/gyro/api/squad/photo')
 assert.equal(photo.status(),200)
 assert.ok((await photo.body()).length>500)
 console.log('browser passed')
 }finally{await b.close()}
}finally{server?.close();await m.disconnect();await rs.stop()}
})().catch(e=>{console.error(e);process.exitCode=1})
