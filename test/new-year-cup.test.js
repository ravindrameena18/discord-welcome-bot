const {test} = require("node:test");
const assert = require("node:assert/strict");
const {cupId,cupSettings} = require("../gyro/newYearCup");
const settings = {map:"Bermuda",capacity:48,startsAt:"2027-01-01T19:00",entryFee:0,
    first:5000,second:3000,third:2000,pool:10000,rules:"Solo only"};
test("cup uses IST and fixed Solo format with a guild-specific roster ID",()=>{
    const cup = cupSettings({...settings, mode:"Duo"},0);
    assert.equal(cup.startsAt.toISOString(),"2027-01-01T13:30:00.000Z");
    assert.equal(cup.mode,"Solo");
    assert.equal(cup.entryType,"free");
    assert.equal(cupSettings({...settings,entryFee:10},0).entryType,"paid");
    assert.equal(cupId("a"),cupId("a"));
    assert.notEqual(cupId("a"),cupId("b"));
});
test("cup rejects invalid slots, dates, fees and mismatched prize totals",()=>{
    for (const change of [{capacity:101},{capacity:1},{capacity:5.5},{entryFee:-1},
        {pool:9999},{startsAt:"2027-02-30T19:00"},{map:" "},{rules:""}])
        assert.throws(()=>cupSettings({...settings,...change},0));
    assert.throws(()=>cupSettings(settings,Date.parse("2027-01-02")));
});
