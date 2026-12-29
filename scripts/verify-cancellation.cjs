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
const Notification = require("../models/GyroNotification");
const { mountAdminApi } = require("../gyro/adminApi");
const { mountGyroPushApi } = require("../gyro/pushApi");
const { cancelTournament } = require("../services/tournamentCancellation");
const { writeAdminAudit } = require("../gyro/adminAuth");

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
        // No device registrations. Exercise the saved bell independently of push delivery.
        api.use((req, res, next) => { req.gyroUser = { _id: "test_1" }; next(); });
        mountGyroPushApi(api, guildId);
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
        const duelId = randomUUID();
        const duel = ["Aarav", "Kabir"].map((gameName, i) => ({
            gameName, userId: "test_" + i, gameUid: "8035621" + i, slotNumber: i+1,
            joinedAt: new Date(), status: "approved", walletTransactionId: randomUUID()
        }));
        await Tournament.create({...match, _id:duelId, name:"Lone Wolf · 1v1", capacity:2, entryFee:50, participants:duel});
        await Ledger.insertMany(duel.map(p => ({ _id:p.walletTransactionId, userId:p.userId,
            guildId, tournamentId:duelId, kind:"tournament_entry", amount:50, status:p.status,
            cashAmount:20, lockedDepositAmount:20, bonusAmount:10 })));
        const select = (selection, confirmation) => cancelTournament({guildId,id:ownerId}, duelId,
            confirmation, writeAdminAudit, selection);
        const list = await select({});
        assert.equal(list.confirmation, undefined);
        const choice = {rosterVersion:list.rosterVersion, refundUserIds:["test_0"]};
        const plan = await select(choice);
        assert.deepEqual([plan.total, plan.retainedTotal],[50,50]);
        assert.equal((await select({...choice,refundUserIds:[]})).retainedTotal,100);
        for (const ids of [null, ["test_2"], ["test_0","test_0"], [{}]]) {
            assert.ok((await select({...choice,refundUserIds:ids})).error);
        }
        assert.ok((await select({...choice,refundUserIds:["test_1"]},plan.confirmation)).error);
        assert.ok((await select(null,plan.confirmation)).error);
        await assert.rejects(select(choice,plan.confirmation), /Incomplete wallet credit/);
        assert.equal(await Ledger.countDocuments({tournamentId:duelId,status:"approved"}),2);
        assert.equal(await Audit.countDocuments({targetId:duelId}),0);
        assert.equal(await Notification.countDocuments({type:"tournament_fee_retained"}),0);
        await Tournament.updateOne({_id:duelId},{$set:{"participants.1.gameUid":"91402365"}});
        assert.match((await select(choice)).error,/changed/);
        assert.match((await select(choice,plan.confirmation)).error,/changed/);
        await Wallet.insertMany(duel.map(p => wallet(p.userId)));
        await page.click('[data-view="campaigns"]');
        await page.click('[data-campaign-tab="selective"]');
        const picker = page.locator("#selective-refund");
        await picker.locator("form input").fill(duelId);
        await picker.locator("form button").click();
        await picker.getByText(/91402365/).waitFor();
        const rows = picker.locator(".refund-row");
        await rows.nth(0).getByRole("radio",{name:"Refund",exact:true}).check();
        assert.ok(await page.isDisabled("#refund-preview"));
        await rows.nth(1).getByRole("radio",{name:"No refund"}).check();
        assert.match(await page.innerText("#refund-totals"),/Withdrawable\s+₹0[\s\S]*Match profit\s+₹50/);
        for (const [width,height] of [[375,812],[844,390],[1024,768],[1365,820]]) {
            await page.setViewportSize({width,height});
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Overflow at "+width);
        }
        await page.click("#refund-preview");
        await page.waitForSelector("#refund-edit");
        assert.ok(await page.isDisabled("#refund-confirm"));
        await page.click("#refund-edit");
        await page.click("#refund-preview");
        await page.check("#refund-verified");
        assert.equal((await Wallet.findOne({userId:"test_0"})).bonusBalance,5);
        assert.equal(await Notification.countDocuments({recipientId:"test_1"}),0);
        await page.click("#refund-confirm");
        await picker.getByText("Tournament cancelled",{exact:true}).waitFor();
        assert.equal((await post(duelId)).status,409);
        assert.equal(await Audit.countDocuments({targetId:duelId}),1);
        const audit = await Audit.findOne({targetId:duelId});
        assert.equal(audit.details.refunds[0].userId,"test_0");
        assert.equal(audit.details.retained[0].userId,"test_1");
        for (const [i,p] of duel.entries()) {
            const w = await Wallet.findOne({userId:p.userId});
            assert.deepEqual([w.balance,w.lockedBalance,w.bonusBalance],[40,12,i===0?55:5]);
            const row = await Ledger.findById(p.walletTransactionId);
            assert.deepEqual([row.status,row.cancellationRefund,row.cancellationRetained],["rejected",i===0,i===1]);
        }
        await page.click('[data-view="profit"]');
        await page.locator("#results").filter({hasText:"Fees retained"}).waitFor();
        assert.match(await page.innerText("#results .cards"),/Match profit\s+₹80/);
        const report = await fetch(url+"/gyro/api/admin/profit-analysis",{method:"POST",
            headers:{"Content-Type":"application/json",Cookie:"gyro_admin_session="+token},body:JSON.stringify({period:"today"})});
        assert.equal((await report.json()).gross,80);
        const alerts = await Notification.find({recipientId:{$in:duel.map(p=>p.userId)},type:"tournament_refund_paid"});
        assert.deepEqual(alerts.map(n=>n.recipientId),["test_0"]);
        const retained = await Notification.find({type:"tournament_fee_retained"});
        assert.deepEqual(retained.map(n=>[n.recipientId,n.eventKey]),[["test_1","tournament_fee_retained:"+duel[1].walletTransactionId]]);
        const feed = await (await fetch(url+"/gyro/api/notifications?unread=1")).json();
        assert.equal(feed.unreadCount,1);
        assert.equal(feed.items[0].title,"Tournament cancelled");
        assert.match(feed.items[0].body,/No refund was issued/);
        assert.equal(feed.items[0].target,"wallet");
        assert.equal((await fetch(url+"/gyro/api/notifications/"+feed.items[0].id+"/read",{method:"POST"})).status,204);
        const saved = await (await fetch(url+"/gyro/api/notifications")).json();
        assert.equal(saved.unreadCount,0);
        assert.equal(saved.items[0].isRead,true);
        console.log("Full and selective cancellation, locked refunds, rollback, stale entries, owner UI and both profit reports passed");
    } finally {
        await browser?.close();
        server?.close();
        await mongoose.disconnect();
        await rs.stop();
    }
})().catch(err=>{ console.error(err); process.exitCode=1; });
