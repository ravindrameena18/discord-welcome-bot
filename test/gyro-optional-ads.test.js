const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const render = require("../gyro/playerAds");
test("optional formats require player slot, approved files and explicit flags", t => {
    const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "gyro-ads-"));
    t.after(() => fs.rmSync(root, {recursive:true, force:true}));
    const slot = "<!-- optional-player-ads -->";
    const flags = {GYRO_AD_PUSH:"1", GYRO_AD_POPUNDER:"1", GYRO_AD_VIDEO:"1"};
    assert.equal(render(slot, flags, root), "");
    for (const dir of ["ad-host","public"]) fs.mkdirSync(path.join(root, dir));
    for (const [format,id] of [["popunder","12477538"],["push","12477536"]]) {
        const template = fs.readFileSync(path.join(__dirname,"../gyro/ad-templates", format+".html"),"utf8");
        fs.writeFileSync(path.join(root,"ad-host",format+".html"),template.replace("<!-- provider-tag -->", "<script>/*"+id+"*/</script>"));
    }
    assert.match(render(slot, flags, root), /popunder.html/);
    assert.doesNotMatch(render(slot, flags, root), /push.html/);
    fs.writeFileSync(path.join(root,"ad-host/sw.js"),"// fixture");
    fs.writeFileSync(path.join(root,"public/sponsor.mp4"),"fixture");
    assert.match(render(slot, flags, root), /push.html.*watch-sponsor/s);
    assert.equal(render(slot, {}, root), "");
    const landing = fs.readFileSync(require.resolve("../gyro/public/index.html"),"utf8");
    assert.equal(render(landing, flags, root), landing);
});
