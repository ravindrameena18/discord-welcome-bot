const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");

test("Explore follows its link initially and scrolls again on every repeated activation", () => {
    const source = readFileSync(require.resolve("../gyro/public/app.js"), "utf8");
    let click, scrolls = 0, prevented = 0;
    const location = { hash: "#home" };
    const controls = {
        "home-explore-matches": { addEventListener(type, fn) { click = fn; } },
        "home-modes-heading": { focus() {}, scrollIntoView() { scrolls++; } }
    };
    vm.runInNewContext(source.slice(source.indexOf("function scrollToGameModes("), source.indexOf("function showSection(")), {
        location, select: id => controls[id], requestAnimationFrame: fn => fn(), matchMedia: () => ({ matches: true })
    });
    const event = { preventDefault() { prevented++; } };
    click(event);
    assert.equal(prevented, 0);
    location.hash = "#explore";
    for (let i = 0; i < 5; i++) click(event);
    click({ ...event, ctrlKey: true });
    assert.equal(prevented, 5);
    assert.equal(scrolls, 5);
});
