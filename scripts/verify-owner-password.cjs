// Disposable local database and browser only.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const express = require("express");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server-core");
const { chromium } = require("playwright-core");
const { Account, Session } = require("../models/GyroAccount");
const Push = require("../models/GyroPushSubscription");
const Audit = require("../models/GyroAdminAudit");
const { mountAuth, hashPassword } = require("../gyro/auth");
const { mountAdminApi } = require("../gyro/adminApi");

(async () => {
  const rs = await MongoMemoryReplSet.create({replSet:{count:1}});
  let server, browser;
  try {
    await mongoose.connect(rs.getUri());
    const guildId="30000000000000001", ownerId="10000000000000001", userId="gyro_aaaaaaaaaaaaaaaaaa";
    const owner="1".repeat(64), staff="2".repeat(64), expiresAt=new Date(Date.now()+600000);
    const hash=s=>createHash("sha256").update(s).digest("hex");
    const admin = require("../models/GyroAdminSession");
    for (const token of [owner,staff]) await admin.create({_id:hash(token),guildId,ownerName:"Admin",
      ownerId:token===owner?ownerId:"20000000000000001",expiresAt});
    const phone="9000000001", old="prior-password", password="test-unique-8274";
    await Account.create({_id:userId,phone:"+91"+phone,username:"tester",handle:"tester",displayName:"Sample Player",
      salt:"sample",passwordHash:(await hashPassword(old,"sample",64)).toString("hex")});
    await Session.create({_id:"old",userId,expiresAt});
    await Push.create({keyHash:"key",sessionId:"old",userId,expiresAt,transport:"fcm"});
    const app=express(), api=express.Router();
    app.use(express.json());
    app.use("/gyro/api",api);
    app.use("/gyro",express.static("gyro/public"));
    mountAuth(api,guildId);
    mountAdminApi(api,guildId,{isReady:()=>true,rest:{get:async()=>({owner_id:ownerId,roles:[process.env.GYRO_WEB_ADMIN_ROLE_ID||"1579871021761306684"]})}});
    server=app.listen(0,"127.0.0.1");
    await new Promise(resolve=>server.once("listening",resolve));
    const url="http://127.0.0.1:"+server.address().port;
    const post=(path,body,cookie="")=>fetch(url+"/gyro/api/"+path,{method:"POST",headers:{
      "Content-Type":"application/json","X-Gyro-Request":"1",Cookie:cookie},body:JSON.stringify(body)});
    const call=(action,body,token=owner)=>post("admin/forgot-password/"+action,body,"gyro_admin_session="+token);
    for(const action of ["lookup","reset"]){
      assert.equal((await call(action,{phone},"")).status,401);
      assert.equal((await call(action,{phone},staff)).status,403);
    }
    assert.equal((await call("lookup",{phone:"999"})).status,400);
    assert.equal((await call("lookup",{phone:"9000000002"})).status,404);
    const review=await (await call("lookup",{phone})).json();
    assert(!JSON.stringify(review).includes(phone));
    const payload={...review,phone,password,confirm:password};
    assert.equal((await call("reset",{...payload,password:"0123",confirm:"0123"})).status,400);
    assert.equal((await call("reset",{...payload,expires:1})).status,409);
    assert.equal((await call("reset",{...payload,confirm:old})).status,400);
    browser=await chromium.launch({channel:"chrome"});
    const page=await browser.newPage({viewport:{width:1366,height:768}});
    page.setDefaultTimeout(6000);
    page.on("pageerror",console.error);
    await page.context().addCookies([{name:"gyro_admin_session",value:owner,url}]);
    await page.goto(url+"/gyro/admin.html");
    await page.click('[data-view="forgot"]');
    const number=page.locator("#reset-lookup input");
    await number.fill("+91 "+phone);
    await number.press("Enter");
    await page.locator("#reset-name").filter({hasText:"Sample Player"}).waitFor();
    await number.fill("9000000002");
    assert(await page.locator("#reset-review").isHidden());
    await number.fill(phone);
    await number.press("Enter");
    await page.fill("#reset-password [name=password]",password);
    await page.fill("#reset-password [name=confirm]",password);
    await page.click("#reset-password button");
    await page.getByText("Password reset.",{exact:false}).waitFor();
    assert.equal((await call("reset",payload)).status,409);
    assert.equal(await Session.countDocuments({userId}),0);
    assert.equal(await Push.countDocuments({userId}),0);
    const audits=await Audit.find({action:"player.password.reset"}).lean();
    assert.equal(audits.length,1);
    assert(!JSON.stringify(audits).includes(password));
    const login=value=>post("auth/login",{identifier:phone,password:value});
    assert.equal((await login(old)).status,401);
    const result=await login(password);
    assert.equal(result.status,200);
    const cookie=result.headers.get("set-cookie").split(";")[0];
    const next="new-player-secret";
    assert.equal((await post("account/password",{password,next},cookie)).status,200);
    assert.equal((await login(next)).status,200);
    assert.equal((await login(password)).status,401);
    await page.context().addCookies([{name:"gyro_admin_session",value:staff,url}]);
    await page.reload();
    await page.locator("#admin-app").waitFor();
    assert(await page.locator('[data-view="forgot"]').isHidden());
    console.log("PASS owner UI, Enter lookup, hidden staff tab, owner API, validation, stale token, session revocation, audit, login and player password change");
  } finally {
    await browser?.close();
    server?.close();
    await mongoose.disconnect();
    await rs.stop();
  }
})().catch(err=>{console.error(err);process.exitCode=1});
