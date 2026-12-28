// Isolated replica set and HTTP server. No production sessions or credentials.
const assert = require("node:assert/strict");
const {MongoMemoryReplSet} = require("mongodb-memory-server-core");
const mongoose = require("mongoose");
const express = require("express");
const Wallet = require("../models/Wallet");
const Ledger = require("../models/WalletTransaction");
const Audit = require("../models/GyroAdminAudit");
const admin = {role:"owner",id:"owner",guildId:"demo",name:"Owner"};
const auth = require("../gyro/adminAuth");
auth.requireAdmin = auth.requireOwner = () => (req,res,next)=>{req.gyroAdmin=admin;next()};
const {mountAdminApi} = require("../gyro/adminApi");
const {correctDeposit,CorrectionError} = require("../services/depositCorrection");
(async()=>{
 const repl=await MongoMemoryReplSet.create({replSet:{count:1}});
 let browser,server;
 try {
  await mongoose.connect(repl.getUri());
  await Audit.init();
  const base={guildId:"demo",userId:"a",kind:"deposit",status:"approved",reviewedAt:new Date(),amount:160,bonusAmount:32};
  await Wallet.create({_id:"demo:a",guildId:"demo",userId:"a",balance:300,lockedBalance:160,bonusBalance:32});
  await Ledger.create({...base,_id:"payment1",paymentReference:"123456789012"});
  const body={amount:20,expectedAmount:160,expectedBonus:32,deduction:172,confirmed:true,reason:"Incorrect approval"};
  for(const change of [{confirmed:false},{amount:170},{deduction:1},{amount:0},{reason:""}]){
   await assert.rejects(correctDeposit(admin,"payment1",{...body,...change}),CorrectionError);
  }
  await assert.rejects(correctDeposit({...admin,role:"web_admin"},"payment1",body),CorrectionError);
  await assert.rejects(correctDeposit({...admin,guildId:"other"},"payment1",body),CorrectionError);
  const app=express(), router=express.Router();
  app.use(express.json());
  mountAdminApi(router,"demo",{});
  app.use("/gyro/api",router);
  app.use("/gyro",express.static("gyro/public"));
  server=app.listen(0,"127.0.0.1");
  browser=await require("playwright-core").chromium.launch({channel:"chrome"});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(5000);
  page.on("pageerror",e=>console.error(e.message));
  page.on("response",r=>{if(r.status()>=400)console.log(r.status(),r.url())});
  await page.route("https://**",r=>r.abort());
  await page.goto("http://127.0.0.1:"+server.address().port+"/gyro/admin.html");
  await page.locator('[data-view="payments"]').click();
  await page.click("[data-fix]");
  await page.fill("#actual","20");
  await page.fill("#reason",body.reason);
  assert(await page.isDisabled("#apply"));
  await page.check("#verified");
  assert.equal(await page.innerText("#apply"),"Deduct ₹172");
  await page.click("#apply");
  await page.getByText("Deposit corrected",{exact:true}).waitFor();
  await page.click("#fix button");
  await page.getByText(/Corrected from/).waitFor();
  await assert.rejects(correctDeposit(admin,"payment1",body),CorrectionError);
  const w=await Wallet.findById("demo:a");
  assert.deepEqual([w.balance,w.lockedBalance,w.bonusBalance],[300,20,0]);
  const t=await Ledger.findById("payment1");
  assert.deepEqual([t.amount,t.bonusAmount,t.correction.originalAmount],[20,0,160]);
  assert.equal(await Audit.countDocuments(),1);
  await Ledger.create({...base,_id:"payment2",paymentReference:"123456789013"});
  await assert.rejects(correctDeposit(admin,"payment2",body),CorrectionError);
  await Wallet.updateOne({},{$set:{lockedBalance:500,bonusBalance:100}});
  const results=await Promise.allSettled([1,2].map(()=>correctDeposit(admin,"payment2",body)));
  assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(await Audit.countDocuments(),2);
  await Ledger.create({...base,_id:"payment3",paymentReference:"123456789014"});
  await Ledger.create({_id:"entry",guildId:"demo",userId:"a",kind:"tournament_entry",amount:50,lockedDepositAmount:50,bonusAmount:0});
  await assert.rejects(correctDeposit(admin,"payment3",body),CorrectionError);
  await Ledger.updateOne({_id:"entry"},{$set:{status:"rejected",cancellationRefund:false,cancellationRetained:true}});
  await assert.rejects(correctDeposit(admin,"payment3",body),/Entry spending/);
  console.log("Owner payment correction checks passed");
 } finally {
  await browser?.close();
  server?.close();
  await mongoose.disconnect();
  await repl.stop();
 }
})().catch(e=>{console.error(e);process.exitCode=1});
