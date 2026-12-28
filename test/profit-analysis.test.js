const test = require("node:test");
const assert = require("node:assert/strict");
const { report, summarize } = require("../gyro/profitAnalysis");
const { dateRange } = require("../gyro/adminApi");
const Ledger = require("../models/WalletTransaction");
const Tournament = require("../models/Tournament");
const { Account } = require("../models/GyroAccount");

const accounts = [{ _id:"a", displayName:"Riya", phone:"1000000001" }];
const rows = ["referral-bonus","welcome","challenge","deposit-commission","deposit","campaign","roster-bonus"]
    .map((id,i) => ({ _id:id+":g:x", userId:"a", kind:i<4?"referral_reward":i===4?"deposit":"campaign_reward",
        amount:[30,25,40,9,80,10,10][i], bonusAmount:8, referralPlayerName:"Sam", tournamentName:"Redeem code DEMO" }));

test("seven bonus types, only deposit bonus, filter-independent totals and paged contacts", () => {
    const data = summarize(rows, accounts, "", "", 1);
    assert.deepEqual(data.groups.map(g=>g.amount), [30,25,40,9,8,10,10]);
    assert.equal(data.history[0].detail, "Invited Sam");
    const result = summarize(rows, accounts, "00001", "5", 1);
    assert.equal(result.amount, 10);
    assert.deepEqual(result.groups, data.groups);
    assert.equal(result.history[0].detail, "Redeem code DEMO");
    assert.equal(summarize([...rows,...rows], accounts, "riya", "", 2).history.length, 4);
    assert.equal(summarize(rows, [], "", "", 1).amount, 132);
    assert.equal(summarize(rows, accounts, "unknown", "", 1).count, 0);
});

test("analysis uses settled matches, approval date for deposits and credit date for rewards", async t => {
    t.mock.method(Tournament, "find", filter => {
        assert.equal(filter.guildId,"g");
        assert.equal(filter.status,"closed");
        return {select:()=>({lean:()=>[{_id:"t"}]})};
    });
    t.mock.method(Ledger, "aggregate", pipeline => {
        const match = pipeline[0].$match;
        assert.equal(match.guildId,"g");
        if (pipeline[1].$group) {
            const [settled, cancelled] = match.$or;
            assert.deepEqual(settled.tournamentId.$in, ["t"]);
            assert.deepEqual(cancelled.tournamentId.$in, []);
            assert.deepEqual(settled.$or,[{kind:"tournament_entry",status:"approved"},{kind:"tournament_win",status:"paid"}]);
            return [{_id:"t",fees:1500,paid:500}];
        }
        const [deposit,bonus] = match.$or;
        assert.equal(deposit.reviewedAt.$gte.toISOString(),"2026-12-22T18:30:00.000Z");
        assert.equal(deposit.status,"approved");
        assert.equal(bonus.status,"paid");
        assert.deepEqual(bonus.createdAt,deposit.reviewedAt);
        return {allowDiskUse:()=>rows};
    });
    t.mock.method(Account,"find",()=>({select:()=>({lean:()=>accounts})}));
    const handler = report(dateRange,"g");
    const result = await handler({gyroAdmin:{role:"owner"},body:{period:"custom",from:"2026-12-23",to:"2026-12-23"}},{json:x=>x});
    assert.equal(result.gross,1000);
    assert.equal(result.history[0].phone,accounts[0].phone);
    for (const body of [{period:"bad"},{period:"today",query:{}},{period:"today",page:-1}]) {
        assert.equal(await handler({body},{status:n=>({json:()=>n})}),400);
    }
});

test("Profit Analysis sends one JSON object through the shared admin client and Express parser", async t => {
    const fs = require("node:fs");
    const vm = require("node:vm");
    const express = require("express");
    const app = express();
    app.use(express.json({limit:"8kb"}));
    let received;
    app.post("/gyro/api/admin/profit-analysis", (req,res) => {
        received = req.body;
        res.json({});
    });
    app.use((err,req,res,next) => res.sendStatus(err.status || 500));
    const server = app.listen(0,"127.0.0.1");
    await require("node:events").once(server,"listening");
    t.after(()=>server.close());
    const read = file => fs.readFileSync(require.resolve("../gyro/public/"+file),"utf8");
    const admin = read("admin.js");
    const context = vm.createContext({
        window:{}, clearTimeout, document:{createElement:()=>({})},
        fetch:(path,opts)=>fetch("http://127.0.0.1:"+server.address().port+path,opts)
    });
    vm.runInContext(admin.slice(admin.indexOf("let sessionVersion"), admin.indexOf("const notificationTime")), context);
    vm.runInContext(read("profit-analysis.js"), context);
    const nodes = {};
    const root = {isConnected:true, querySelector:id=>nodes[id] ||= ({
        value:id==="#search"?"Riya":"5", replaceChildren(){}
    })};
    const loading = context.window.showProfitAnalysis(root,context.api,String,{period:"lifetime"});
    assert.match(nodes["#gross"].innerHTML,/skeleton-shape/);
    assert.equal(nodes["#breakdown"].innerHTML.match(/<tr/g).length,7);
    assert.match(nodes["#historyRows"].innerHTML,/skeleton-shape/);
    await loading;
    assert.deepEqual(received,{period:"lifetime",page:1,query:"Riya",type:"5"});
});

test("Profit Analysis starts at 17 Dec 2026 IST for matches, bonuses and approved deposits", async t => {
    const boundary = "2026-12-16T18:30:00.000Z";
    let calls = 0;
    t.mock.method(Tournament, "find", filter => {
        assert.equal(filter.completedAt.$gte.toISOString(), boundary);
        calls++;
        return {select:()=>({lean:()=>[]})};
    });
    t.mock.method(Ledger, "aggregate", pipeline => {
        const [deposit, reward] = pipeline[0].$match.$or;
        assert.equal(deposit.reviewedAt.$gte.toISOString(), boundary);
        assert.equal(reward.createdAt.$gte.toISOString(), boundary);
        return {allowDiskUse:()=>[]};
    });
    const handler = report((period, query) => dateRange(period, query, new Date("2026-12-20T08:00:00Z")), "g");
    const run = body => handler({body}, {json:x=>x});
    const old = await run({period:"custom", from:"2026-12-01", to:"2026-12-16"});
    assert.equal(old.gross, 0);
    assert.equal(old.count, 0);
    assert.equal(calls, 0);
    await run({period:"lifetime"});
    await run({period:"last7"});
    await run({period:"custom", from:"2026-12-01", to:"2026-12-17"});
    await run({period:"custom", from:"2026-12-17", to:"2026-12-17"});
    assert.equal(calls, 4);
});

test("Discord credits show a searchable handle and fall back to saved names when Discord fails", async t => {
    const { discordPlayers } = require("../gyro/profitAnalysis");
    const { Session } = require("../models/GyroAccount");
    const { Profile } = require("../gyro/squads");
    const ids = ["123456789012345678","223456789012345678","323456789012345678"];
    t.mock.method(Session,"find",()=>({select:()=>({sort:()=>({lean:async()=>[
        {userId:ids[1],discordName:"Saved name"}
    ]})})}));
    t.mock.method(Profile,"find",()=>({select:()=>({lean:async()=>[
        {owner:ids[1],discordName:"Older name"}
    ]})}));
    const users = { cache:new Map([[ids[2],{username:"cached"}]]), fetch:async id=>{
        if (id === ids[1]) throw new Error("offline");
        return { globalName:"Test Player", username:"player_123" };
    }};
    const players = await discordPlayers(ids,{users},"g");
    assert.deepEqual(players.map(p=>p.displayName),["Test Player","Saved name","cached"]);
    const credits = ids.map(userId=>({...rows[5],userId}));
    for (const q of ["@player_123","player_123","test player"]) {
        const data = summarize(credits,players,q,"",1);
        assert.equal(data.history.length,1);
        assert.equal(data.history[0].discordUsername,"@player_123");
        assert.equal(data.history[0].phone,"");
        assert.equal(data.groups[5].count,3);
    }
});
