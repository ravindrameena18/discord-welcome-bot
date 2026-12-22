const {chromium}=require('playwright-core')
const fs=require('fs'),assert=require('node:assert/strict')
;(async()=>{
const browser=await chromium.launch({channel:'chrome'})
try{
for(const [file,width] of [['app',360],['index',1280]]){
 const page=await browser.newPage({viewport:{width,height:800}})
 const slot=fs.readFileSync('gyro/public/'+file+'.html','utf8').match(/<aside class="gyro-banner"[^]*?<\/aside>/)[0]
 const urls=[]
 await page.route('**/*',route=>{
  const u=new URL(route.request().url())
  if(u.host==='test.local')return route.fulfill({contentType:'text/html',body:'<style>'+fs.readFileSync('gyro/public/banner.css')+'</style><body class="'+(file==='app'?'player-page':'')+'"><div id="home">'+slot+'</div><script>'+fs.readFileSync('gyro/public/banner.js')+'</script>'})
  if(u.host==='gyro-esports-offers.onrender.com'){
   if(u.pathname==='/measure.js')return route.fulfill({path:'gyro/ad-host/measure.js'})
   urls.push(u.search)
   return route.fulfill({path:'gyro/ad-host/index.html'})
  }
  assert(['nap5k.com'].includes(u.host))
  return route.fulfill({contentType:'application/javascript',body:'window.paintAd=()=>document.body.innerHTML="<div style=height:86px;background:blue>Test ad</div>"'})
 })
 await page.clock.install()
 await page.goto('https://test.local/')
 const advance=async ms=>{await page.clock.fastForward(ms);await page.clock.runFor(1100)}
 const frame=page.frames().find(f=>f.url().includes('gyro-esports-offers'))
 const banner=page.locator('aside:not(.banner-empty) iframe')
 await advance(30000)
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
 assert.deepEqual(urls,['?banner=12477534'])
 assert.equal(await page.locator('dialog').count(),0)
 console.log(file,'pass')
 await page.close()
}
}finally{await browser.close()}
})()
