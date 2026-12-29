// Disposable MongoDB replica set and local browser. No production credentials or funds.
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const express = require("express");
const { MongoMemoryReplSet } = require("mongodb-memory-server-core");
const { chromium } = require("playwright-core");
const { Account } = require("../models/GyroAccount");
const Wallet = require("../models/Wallet");
const Ledger = require("../models/WalletTransaction");
const Tournament = require("../models/Tournament");
const AdminSession = require("../models/GyroAdminSession");
const SalaryBook = require("../models/GyroSalaryBook");
const { Profile } = require("../gyro/squads");

(async () => {
    const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    let browser, server;
    try {
        await mongoose.connect(replica.getUri());
        const guildId = "30000000000000001", ownerId = "10000000000000001";
        const staffId = "gyro_salary_test_one", otherId = "gyro_salary_test_two";
        const ownerToken = "1".repeat(64), adminToken = "2".repeat(64), playerToken = "3".repeat(64);
        const expiresAt = new Date(Date.now() + 600_000);
        const hash = value => createHash("sha256").update(value).digest("hex");
        process.env.GUILD_ID = guildId;
        await AdminSession.create([
            { _id: hash(ownerToken), guildId, ownerId, ownerName: "Salary Test Owner", expiresAt },
            { _id: hash(adminToken), guildId, ownerId: "20000000000000001", ownerName: "Salary Test Admin", expiresAt }
        ]);
        await Account.create([
            { _id: staffId, username: "salary.test.one", displayName: "Sample Staff", phone: "+919000000001", passwordHash: "test", salt: "test" },
            { _id: otherId, username: "salary.test.two", displayName: "Second Staff", phone: "+919000000002", passwordHash: "test", salt: "test" }
        ]);
        await Wallet.create([
            { _id: guildId + ":" + staffId, guildId, userId: staffId, balance: 50, lockedBalance: 900, bonusBalance: 0 },
            { _id: guildId + ":" + ownerId, guildId, userId: ownerId, balance: 25, lockedBalance: 700, bonusBalance: 0 },
            { _id: guildId + ":" + otherId, guildId, userId: otherId, balance: 80, lockedBalance: 100, bonusBalance: 0 }
        ]);
        await Tournament.create({
            _id: "salary-test-match", guildId, name: "Test match", map: "Bermuda", mode: "Full Map",
            entryType: "paid", entryFee: 5000, startsAt: new Date(Date.now() - 86_400_000),
            capacity: 2, channelId: "30000000000000002", createdBy: ownerId,
            status: "closed", completedAt: new Date(Date.now() - 60_000)
        });
        await Ledger.create([
            { _id: "salary-test-fee", guildId, userId: staffId, tournamentId: "salary-test-match", kind: "tournament_entry", status: "approved", amount: 10000 },
            { _id: "salary-test-prize", guildId, userId: staffId, tournamentId: "salary-test-match", kind: "tournament_win", status: "paid", amount: 2000 },
            { _id: "salary-test-bonus", guildId, userId: staffId, kind: "referral_reward", status: "paid", amount: 1000 }
        ]);
        const app = express();
        require("../gyro/server").mountGyro(app, {
            isReady: () => true,
            rest: { get: async () => ({ owner_id: ownerId, roles: ["1579871021761306684"] }) }
        });
        app.use((error, request, response, next) => {
            console.error(error);
            response.status(500).json({ error: "test server error" });
        });
        server = app.listen(0, "127.0.0.1");
        await new Promise(resolve => server.once("listening", resolve));
        const base = "http://127.0.0.1:" + server.address().port;
        const call = (path, body, token = ownerToken, method = body === undefined ? "GET" : "POST") =>
            fetch(base + "/gyro/api/admin" + path, {
                method,
                headers: {
                    ...(body === undefined ? {} : { "Content-Type": "application/json", "X-Gyro-Request": "1" }),
                    ...(token ? { Cookie: "gyro_admin_session=" + token } : {})
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) })
            });
        const json = async response => ({ status: response.status, data: await response.json() });

        assert.equal((await call("/salary", undefined, null)).status, 401);
        assert.equal((await call("/salary", undefined, adminToken)).status, 403);
        assert.equal((await call("/salary/preview", { kind: "ad_fund", amount: 1 }, adminToken)).status, 403);
        let result = await json(await call("/salary"));
        assert.deepEqual([result.data.gross, result.data.bonuses, result.data.salaries, result.data.adFund, result.data.net], [8000, 1000, 0, 0, 7000]);

        result = await json(await call("/salary/lookup", { phone: "9000000001" }));
        assert.deepEqual([result.status, result.data.userId], [200, staffId]);
        assert.equal((await call("/salary/lookup", { phone: "9000000001" })).status, 200);
        assert.equal((await call("/salary/lookup", { phone: "not-a-phone" })).status, 400);
        assert.equal((await call("/salary/staff", { userId: staffId, phone: "+919000000001", role: "Room host", salary: 4000, edit: false })).status, 200);
        assert.equal((await call("/salary/staff", { userId: staffId, phone: "+919000000001", role: "Room host", salary: 4000, edit: false })).status, 409);
        assert.equal((await call("/salary/staff", { userId: staffId, phone: "+919000000001", role: "Room <script> host", salary: 4000, edit: true })).status, 200);

        const salaryPreview = (await json(await call("/salary/preview", { kind: "staff_salary", userId: staffId, amount: 4000, note: "Monthly salary" }))).data;
        assert.deepEqual([salaryPreview.amount, salaryPreview.net, salaryPreview.cash, salaryPreview.userId], [4000, 7000, 50, staffId]);
        const salaryBody = { ...salaryPreview, confirmed: true };
        const duplicate = await Promise.all([
            call("/salary/pay", salaryBody),
            call("/salary/pay", salaryBody)
        ]);
        assert.deepEqual(duplicate.map(response => response.status).sort(), [200, 409]);
        assert.equal((await call("/salary/pay", salaryBody)).status, 409);
        assert.deepEqual((await Wallet.findOne({ guildId, userId: staffId }).lean()).balance, 4050);
        assert.equal((await Wallet.findOne({ guildId, userId: staffId }).lean()).lockedBalance, 900);

        const adPreview = (await json(await call("/salary/preview", { kind: "ad_fund", amount: 2000, note: "Instagram ads" }))).data;
        assert.deepEqual([adPreview.net, adPreview.cash, adPreview.userId], [3000, 25, ownerId]);
        assert.equal((await call("/salary/pay", { ...adPreview, confirmed: true })).status, 200);
        const afterAd = await json(await call("/salary"));
        assert.deepEqual([afterAd.data.net, afterAd.data.salaries, afterAd.data.adFund, afterAd.data.owner.cash], [1000, 4000, 2000, 2025]);
        assert.equal((await Wallet.findOne({ guildId, userId: ownerId }).lean()).lockedBalance, 700);
        const fresh = await call("/salary/preview", { kind: "staff_salary", userId: otherId, amount: 1001 });
        assert.equal(fresh.status, 400);

        const one = (await json(await call("/salary/preview", { kind: "staff_salary", userId: otherId, amount: 600 }))).data;
        const two = (await json(await call("/salary/preview", { kind: "staff_salary", userId: staffId, amount: 600 }))).data;
        const simultaneous = await Promise.all([
            call("/salary/pay", { ...one, confirmed: true }),
            call("/salary/pay", { ...two, confirmed: true })
        ]);
        assert.deepEqual(simultaneous.map(response => response.status).sort(), [200, 400]);
        assert.equal((await Ledger.countDocuments({ guildId, kind: "staff_salary", status: "paid" })), 2);

        const report = await call("/profit-analysis", { period: "lifetime", query: "", type: "", page: 1 });
        const reportData = await report.json();
        assert.equal(reportData.payoutGroups.length, 2);
        assert.equal(reportData.payoutGroups.reduce((sum, row) => sum + row.amount, 0), 6600);
        const adminReport = await call("/profit-analysis", { period: "lifetime", query: "", type: "", page: 1 }, adminToken);
        assert.equal(Object.hasOwn(await adminReport.json(), "payoutGroups"), false);

        const profile = await Profile.create({
            guild: guildId, owner: staffId, ign: "Sample Staff", gameUid: "123456789012345678",
            deletionRequested: new Date()
        });
        const requests = await call("/delete-requests");
        assert.equal(requests.status, 200);
        const request = (await requests.json()).requests.find(row => row.userId === staffId);
        assert.ok(request);
        assert.equal((await call("/delete-requests/" + profile._id + "/approve",
            { word: "DELETE", confirmation: request.confirmation }, ownerToken)).status, 204);
        const retained = await Ledger.find({ guildId, kind: "staff_salary", status: "paid" }).lean();
        assert.equal(retained.length, 2);
        assert.equal(retained.some(row => row.userId === staffId), false);
        assert.equal(retained.some(row => row._id.includes(staffId) || row.reviewReason), false);
        const anonymizedFees = await Ledger.findOne({ guildId, kind: "tournament_entry", userId: "deleted-payee" }).lean();
        assert.deepEqual([anonymizedFees.amount, anonymizedFees.tournamentId], [10000, "salary-test-match"]);
        const anonymizedBonus = await Ledger.findOne({ guildId, kind: "referral_reward", userId: "deleted-payee" }).lean();
        assert.deepEqual([anonymizedBonus.amount, anonymizedBonus.referralPlayerName], [1000, null]);
        assert.equal((await SalaryBook.findById(guildId)).staff.some(row => row.userId === staffId), false);
        assert.equal((await call("/salary/history")).status, 200);
        const preservedProfit = (await json(await call("/salary"))).data;
        assert.deepEqual([preservedProfit.gross, preservedProfit.bonuses, preservedProfit.salaries, preservedProfit.adFund, preservedProfit.net],
            [8000, 1000, 4600, 2000, 400]);
        const overview = await (await call("/overview?period=lifetime")).json();
        assert.equal(overview.playersTotal, 2);

        browser = await chromium.launch({ channel: "chrome" });
        const page = await browser.newPage({ viewport: { width: 1365, height: 880 } });
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
        await page.route("https://**", route => route.abort());
        await page.context().addCookies([{ name: "gyro_admin_session", value: ownerToken, url: base }]);
        await page.goto(base + "/gyro/admin.html");
        await page.click('[data-view="salary"]');
        await page.locator(".salary-desk h1").waitFor();
        assert.equal(await page.locator(".sd-total").first().innerText(), "₹400");
        assert.equal(await page.locator(".salary-desk script").count(), 0);
        await page.setViewportSize({ width: 360, height: 800 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        assert.equal(overflow, false);
        assert.match(await page.locator(".salary-desk").innerText(), /Deleted account/);
        assert.match(await page.locator(".salary-desk").innerText(), /Staff members 0/);
        assert.deepEqual(errors, []);
        console.log("PASS salary owner access, role and phone checks, saved staff, locked balance, single and concurrent payments, Ad Fund, profit report, account deletion, and responsive owner dashboard");
    } finally {
        await browser?.close();
        server?.close();
        await mongoose.disconnect();
        await replica.stop();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
