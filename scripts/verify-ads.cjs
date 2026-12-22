const {chromium}=require('playwright-core')
const fs=require('fs'),assert=require('node:assert/strict')
;(async()=>{
const app=require('express')()
require('../gyro/server').mountGyro(app,{isReady:()=>false})
const server=await new Promise(resolve=>{const srv=app.listen(0,'127.0.0.1',()=>resolve(srv))})
const local='http://127.0.0.1:'+server.address().port
const site='https://discord-welcome-bot-nnox.onrender.com'
const browser=await chromium.launch({channel:'chrome'})
try{
for(const [ua,dest,format,status] of [['Chrome','iframe','push',404],['GyroWindows','document','push',404],['GyroAndroid','iframe','other',404],['GyroAndroid','iframe','push',200]]){
 const r=await fetch(local+'/gyro/native-ad?format='+format,{headers:{'user-agent':ua,'sec-fetch-dest':dest}})
 assert.equal(r.status,status)
 assert.equal(r.headers.get('cache-control'),'no-store')
 if(status===200){
  assert.match(r.headers.get('content-security-policy'),/sandbox allow-scripts/)
  assert.doesNotMatch(r.headers.get('content-security-policy'),/allow-same-origin/)
 }
}
for(const [file,width,userAgent] of [['app',360,'GyroAndroid'],['app',1280,'GyroWindows'],['app',1280,'Chrome'],['index',1280,'Chrome']]){
 const page=await browser.newPage({userAgent,viewport:{width,height:800}})
 page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,100))})
 const slot=fs.readFileSync('gyro/public/'+file+'.html','utf8').match(/<aside class="gyro-banner"[^]*?<\/aside>/)[0]
 const native=userAgent!=='Chrome'
 if(file==='index')assert(!fs.readFileSync('gyro/public/index.html','utf8').includes('home-ads'))
 const urls=[],tags=[]
 const headers={'user-agent':userAgent}
 const shell=await fetch(local+'/gyro/'+file+'.html',{headers})
 const policy=shell.headers.get('content-security-policy')
 const head=(await shell.text()).split('</head>')[0]
 assert.equal(head.includes('/gyro/home-ads.js?v=6'),file==='app')
 assert.equal(policy.includes('/gyro/native-ad'),native)

 await page.route('**/*',async route=>{
  const u=new URL(route.request().url())
  if(u.origin===site){
   if(u.pathname==='/')return route.fulfill({headers:{'content-security-policy':policy},contentType:'text/html',body:'<head><script defer src="/gyro/banner.js"></script><link rel="stylesheet" href="/gyro/banner.css"><link rel="stylesheet" href="/gyro/home-ads.css"><script defer src="/gyro/home-ads.js"></script><script defer src="/gyro/home-ads.js"></script></head><body class="player-page"><div id="home">'+slot+'</div>'})
   if(u.pathname==='/gyro/native-ad')urls.push(u.search)
   const response=await fetch(local+u.pathname+u.search,{headers:{...headers,'sec-fetch-dest':route.request().resourceType()==='document'?'iframe':'script'}})
   assert.equal(response.status,200,u.pathname)
   return route.fulfill({headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())})
  }
  if(u.host==='gyro-esports-offers.onrender.com'){
   if(u.pathname==='/measure.js')return route.fulfill({path:'gyro/ad-host/measure.js'})
   urls.push(u.search)
   return route.fulfill({path:'gyro/ad-host/index.html'})
  }
  if(route.request().frame().url().includes('native-ad'))tags.push(u.host)
  assert(['nap5k.com','n6wxm.com'].includes(u.host))
  return route.fulfill({contentType:'application/javascript',body:'window.paintAd=()=>document.body.innerHTML="<div style=height:86px;background:blue>Test ad</div>";'})
 })
 await page.clock.install()
 await page.goto(site)
 const advance=async ms=>{await page.clock.fastForward(ms);await page.clock.runFor(1100)}
 const frame=page.frames().find(f=>f.url().includes('gyro-esports-offers'))
 const banner=page.locator('aside:not(.banner-empty) iframe')
 await advance(1500)
 await advance(6000)
 if(native){
  await advance(27000)
  const extra=kind=>page.frames().find(f=>f.url().endsWith('format='+kind))
  for(const kind of ['push','vignette']){
   await page.frameLocator('iframe[src*="'+kind+'"]').locator('body').waitFor({state:'attached',timeout:3000})
   assert(extra(kind))
  }
  for(const [kind,id] of [['push','12544445'],['vignette','12481995']]){
   assert.equal(await extra(kind).locator('head script[data-zone="'+id+'"]').count(),1)
   assert.equal(await extra(kind).evaluate(()=>{try{return !!parent.document}catch{return false}}),false)
  }
  assert.equal(await page.evaluate(()=>localStorage.getItem('gyro.extraPush.last')),null)
  await extra('push').evaluate(()=>window.paintAd())
  await advance(500)
  await page.locator('.gyro-extra.ad-visible button').click({timeout:3000})
  await advance(22000)
  await extra('vignette').evaluate(()=>window.paintAd())
 }
 await advance(1200)
 await advance(26000)
 if(native) await page.locator('dialog[open] button').click({timeout:3000})
 assert(await banner.isVisible())
 await frame.evaluate(()=>window.paintAd())
 await advance(500)
 assert(await page.locator('aside[style*="--visible-height"]').count())
 await frame.evaluate(()=>document.body.replaceChildren())
 await advance(500)
 assert.equal(await banner.count(),0)
 await frame.evaluate(()=>window.paintAd())
 await advance(500)
 assert(await banner.isVisible())
 assert.deepEqual(urls,native?['?banner=12477534','?format=push','?format=vignette']:['?banner=12477534'])
 assert.equal(await page.locator('dialog').count(),0)
 assert.deepEqual(tags,native?['nap5k.com','n6wxm.com']:[])
 if(native){
  await page.reload()
  await advance(1000)
  await advance(31000)
  assert.equal(urls.filter(x=>x.includes('format=')).length,2)
  await advance(600000)
  await page.waitForFunction(()=>document.querySelector('iframe[src*="format=push"]'))
  assert.equal(urls.filter(x=>x.includes('vignette')).length,1)
  await page.evaluate(()=>{location.hash='profile'})
  await advance(601000)
  assert.equal(urls.filter(x=>x.includes('vignette')).length,1)
  await page.evaluate(()=>{location.hash='home'})
  await advance(1500)
  await advance(27000)
  await page.frameLocator('iframe[src*="vignette"]').locator('body').waitFor({state:'attached',timeout:3000})
  assert.equal(urls.filter(x=>x.includes('vignette')).length,2)
  assert.equal(urls.filter(x=>x.includes('push')).length,3)
 }
 console.log(file,userAgent,'pass')
 await page.close()
}
}finally{server.close();await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)})
