// Disposable MongoDB replica set and local browser. No production credentials or funds.
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const mongoose = require("mongoose");
const {MongoMemoryReplSet} = require("mongodb-memory-server-core");
const {chromium} = require("playwright-core");
const {Account, Session} = require("../models/GyroAccount");
const Wallet = require("../models/Wallet");
const Ledger = require("../models/WalletTransaction");
const Audit = require("../models/GyroAdminAudit");

(async()=>{
 const replica=await MongoMemoryReplSet.create({replSet:{count:1}});
 let browser,server;
 try{
  await mongoose.connect(replica.getUri());
  const guildId="30000000000000001", ownerId="10000000000000001", userId="gyro_aaaaaaaaaaaaaaaaaa";
  process.env.GUILD_ID=guildId;
  const app=require("express")();
  require("../gyro/server").mountGyro(app,{isReady:()=>true,rest:{get:async()=>({owner_id:ownerId,roles:["1579871021761306684"]})}});
  const hash=s=>createHash("sha256").update(s).digest("hex");
  const owner="1".repeat(64), staff="2".repeat(64), player="3".repeat(64), expiresAt=new Date(Date.now()+600000);
  for(const token of [owner,staff]) await require("../models/GyroAdminSession").create({
   _id:hash(token),guildId,ownerName:"Test",ownerId:token===owner?ownerId:"20000000000000001",expiresAt});
  const phone="9000000001";
  await Account.create({_id:userId,username:"tester",handle:"tester",displayName:"Sample Player",phone:"+91"+phone,salt:"sample",passwordHash:"sample"});
  await Session.create({_id:hash(player),userId,expiresAt});
  await Wallet.create({_id:guildId+":"+userId,guildId,userId,balance:47,lockedBalance:20,bonusBalance:193});
  server=app.listen(0,"127.0.0.1");
  await new Promise(resolve=>server.once("listening",resolve));
  const url="http://127.0.0.1:"+server.address().port;
  const call=(path,body,token=owner)=>fetch(url+"/gyro/api/admin/campaigns/wallet-deduction"+path,{
   method:"POST",headers:{"Content-Type":"application/json","X-Gyro-Request":"1",Cookie:"gyro_admin_session="+token},body:JSON.stringify(body)});
  for(const path of ["/lookup",""]){
   assert.equal((await call(path,{phone},"")).status,401);
   assert.equal((await call(path,{phone},staff)).status,403);
  }
  const lookup=async()=>({...await (await call("/lookup",{phone})).json(),phone,reason:"Test correction",confirmed:true});
  const first=await lookup();
  assert.equal(first.total,260);
  for(const amount of [0,-1,1.5,261])assert.equal((await call("",{...first,amount})).status,400);
  assert.equal((await call("",{...first,amount:1,confirmed:false})).status,400);
  browser=await chromium.launch({channel:"chrome"});
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  page.setDefaultTimeout(6000);
  page.on("pageerror",console.error);
  await page.route("https://**",r=>r.abort());
  await page.context().addCookies([{name:"gyro_admin_session",value:owner,url}]);
  await page.goto(url+"/gyro/admin.html");
  await page.click('[data-view="campaigns"]');
  await page.click('[data-campaign-tab="close"] + [data-campaign-tab="deduct"]');
  await page.fill("#deduct-lookup input","+91 "+phone);
  await page.press("#deduct-lookup input","Enter");
  await page.fill("#deduct-form [name=amount]","220");
  await page.fill("#deduct-form [name=reason]","Test adjustment");
  await page.click("#deduct-form [type=submit]");
  assert.match(await page.innerText("#deduct-form output"),/Cut Staff/);
  assert.equal(await Ledger.countDocuments(),0);
  await page.click("#deduct-form [type=button]");
  await page.locator("#deduct-status").filter({hasText:"Deducted"}).waitFor();
  const entry=await Ledger.findOne().lean();
  assert.deepEqual([entry.kind,entry.amount,entry.bonusAmount,entry.lockedDepositAmount,entry.cashAmount],["staff_deduction",220,193,20,7]);
  assert.equal((await call("",{...first,amount:1})).status,409);
  await page.context().addCookies([{name:"gyro_session",value:player,url}]);
  await page.setViewportSize({width:360,height:800});
  await page.goto(url+"/gyro/app.html#wallet");
  const row=page.locator("#wallet-activity .cash-row").filter({hasText:"Cut Staff"});
  await row.waitFor();
  assert.match(await row.innerText(),/−₹220/);
  const next={...await lookup(),amount:40};
  const responses=await Promise.all([call("",next),call("",next)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  assert.equal((await Wallet.findOne({userId})).balance,0);
  assert.equal(await Ledger.countDocuments({kind:"staff_deduction"}),2);
  assert.equal(await Audit.countDocuments({action:"wallet.staff.deduction"}),2);
  console.log("PASS owner UI, mobile Enter, preview, Cut Staff negative amount, access control, balance limits, split, stale and concurrent requests, audit");
 }finally{await browser?.close();server?.close();await mongoose.disconnect();await replica.stop()}
})().catch(e=>{console.error(e);process.exitCode=1});
