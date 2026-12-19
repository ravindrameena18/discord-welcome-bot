const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { report } = require("../gyro/indiaAnalytics");
test("regional aggregates omit IPs, count team slots and separate unknown regions", async t => {
    t.mock.method(require("geoip-lite"),"lookup",ip=>ip==="test-ip"?{country:"IN",region:"RJ"}:null);
    t.mock.method(require("../models/GyroPlayerIp"),"find",()=>({select:()=>({lean:async()=>[
        {ip:"test-ip",userId:"captain",lastSeenAt:new Date()},
        {ip:null,userId:"other",lastSeenAt:new Date(0)}
    ]})}));
    t.mock.method(require("../models/Tournament"),"aggregate",async()=>[{_id:"captain",slots:4},{_id:"missing",slots:2}]);
    t.mock.method(mongoose.model("IndiaDaily"),"aggregate",async()=>[{_id:"RJ",visits:10,downloads:3}]);
    assert.deepEqual(await report("test",7),{RJ:[1,3,4,10],unknown:[0,0,2,0]});
});
test("analytics requires an owner session", async t=>{
    const app=require("express")();
    require("../gyro/adminApi").mountAdminApi(app,"123",{isReady:()=>true});
    const server=app.listen(0,"127.0.0.1");
    t.after(()=>server.close());
    await new Promise(resolve=>server.once("listening",resolve));
    assert.equal((await fetch("http://127.0.0.1:"+server.address().port+"/admin/india-analytics?days=30")).status,401);
});
