// Run with mongodb-memory-server-core, playwright-core and Chrome. No production data.
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const express = require("express");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server-core");
const { chromium } = require("playwright-core");
const Tournament = require("../models/Tournament");
const Wallet = require("../models/Wallet");
const Ledger = require("../models/WalletTransaction");
const Session = require("../models/GyroAdminSession");
const Audit = require("../models/GyroAdminAudit");
const { mountAdminApi } = require("../gyro/adminApi");

(async () => {
    const rs = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    let server, browser;
    try {
        await mongoose.connect(rs.getUri());
        const guildId = "30000000000000001", ownerId = "10000000000000001";
        const token = "1".repeat(64), tournamentId = randomUUID();
        await Session.create({ _id: createHash("sha256").update(token).digest("hex"), guildId,
            ownerId, ownerName: "Owner", expiresAt: new Date(Date.now()+600000) });
        const app = express(), api = express.Router();
        app.use(express.json());
        app.use("/gyro/api", api);
        app.use("/gyro", express.static("gyro/public"));
        mountAdminApi(api, guildId, { isReady: () => true, rest: { get: async () => ({owner_id: ownerId}) } });
        server = app.listen(0,"127.0.0.1");
        await new Promise(resolve => server.once("listening",resolve));
        const url = "http://127.0.0.1:"+server.address().port;
        const participants = ["approved","pending","rejected"].map((status,i)=>({
            userId:"gyro_"+i, gameName:"Test "+i, joinedAt:new Date(), status, walletTransactionId:randomUUID()
        }));
        const match = { _id:tournamentId, guildId, name:"Test Solo", map:"Bermuda", mode:"solo", capacity:10,
            createdBy:ownerId, channelId:"test", entryType:"paid", entryFee:30, startsAt:new Date(), participants };
        await Tournament.create(match);
        await Ledger.insertMany(participants.map(p=>({ _id:p.walletTransactionId, userId:p.userId,
            guildId, tournamentId, status:p.status, kind:"tournament_entry", amount:30,
            cashAmount:15, lockedDepositAmount:10, bonusAmount:5 })));
        const wallet = userId => ({ _id:guildId+":"+userId, guildId,userId,balance:40,lockedBalance:12,bonusBalance:5 });
        await Wallet.insertMany([wallet("gyro_0"),wallet("gyro_2")]);
        const post = (id,confirmation) => fetch(url+"/gyro/api/admin/campaigns/tournament-close",{
            method:"POST",headers:{"Content-Type":"application/json",Cookie:"gyro_admin_session="+token},
            body:JSON.stringify({tournamentId:id,confirmation})
        });
        const preview = await (await post(tournamentId)).json();
        assert.equal(preview.total,60,JSON.stringify(preview));
        assert.equal((await post(tournamentId,"stale")).status,409);
        assert.equal((await post(tournamentId,preview.confirmation)).status,500);
        assert.equal((await Wallet.findOne({userId:"gyro_0"})).bonusBalance,5);
        assert.equal((await Tournament.findById(tournamentId)).status,"open");
        await Wallet.create(wallet("gyro_1"));
        browser = await chromium.launch({channel:"chrome"});
        const page = await browser.newPage();
        page.setDefaultTimeout(6000);
        page.on("pageerror",console.error);
        await page.context().addCookies([{name:"gyro_admin_session",value:token,url}]);
        await page.goto(url+"/gyro/admin.html");
        await page.click('[data-view="campaigns"]');
        await page.click('[data-campaign-tab="close"]');
        await page.fill("#close-form input",tournamentId);
        await page.click("#close-form [type=submit]");
        await page.click("#close-form [type=button]");
        await page.locator("#close-form output").filter({hasText:"Tournament cancelled"}).waitFor();
        assert.equal((await post(tournamentId,preview.confirmation)).status,409);
        assert.equal(await Audit.countDocuments({action:"campaign.tournament.cancel"}),1);
        for (const [i,p] of participants.entries()) {
            const w=await Wallet.findOne({userId:p.userId});
            assert.deepEqual([w.balance,w.lockedBalance,w.bonusBalance],[40,12,i===2?5:35]);
        }
        const settled = randomUUID();
        await Tournament.create({...match,_id:settled,name:"Settled",status:"closed",completedAt:new Date()});
        await Ledger.create({_id:randomUUID(),guildId,userId:"gyro_0",tournamentId:settled,kind:"tournament_entry",amount:30,status:"approved"});
        assert.equal((await post(settled)).status,409);
        await page.click('[data-view="profit"]');
        await page.locator("#results").filter({hasText:"Tournament cancelled"}).waitFor();
        const totals=await page.innerText("#results .cards");
        assert.match(totals,/1 match\b/);
        assert.match(totals,/Match profit\s+\u20b930/);
        const id=randomUUID();
        await Tournament.create({...match,_id:id,entryType:"free",entryFee:0,participants:[]});
        const free=await (await post(id)).json();
        const responses=await Promise.all([post(id,free.confirmation),post(id,free.confirmation)]);
        assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
        const paid=randomUUID();
        await Tournament.create({...match,_id:paid,status:"ongoing",participants:[]});
        await Ledger.create({_id:randomUUID(),guildId,userId:"gyro_0",tournamentId:paid,kind:"tournament_win",amount:20,status:"paid"});
        assert.equal((await post(paid)).status,409);
        console.log("Cancellation API, refund rollback, concurrency, owner UI and profit passed");
    } finally {
        await browser?.close();
        server?.close();
        await mongoose.disconnect();
        await rs.stop();
    }
})().catch(err=>{ console.error(err); process.exitCode=1; });
