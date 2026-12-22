const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const app = require("express")();
require("../gyro/server").mountGyro(app, { isReady: () => false });
const server = app.listen(0, "127.0.0.1");
(async () => {
    await require("node:events").once(server, "listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    const browser = await chromium.launch({channel: "chrome"});
    try {
        for (const userAgent of ["Mozilla/5.0", "GyroAndroid", "GyroWindows"]) {
            const page = await browser.newPage({userAgent, serviceWorkers: "block"});
            const unexpected = [];
            await page.route("**/*", route => {
                const url = new URL(route.request().url());
                if (url.origin === origin && !/\/banner\.(css|js)/.test(url.pathname)) return route.continue();
                unexpected.push(url.hostname + url.pathname);
                return route.abort();
            });
            for (const path of ["/gyro/", "/gyro/app.html"]) {
                const res = await page.goto(origin + path);
                assert.equal(res.status(), 200);
                assert.equal(await page.locator("iframe,.gyro-banner,.banner-window").count(), 0);
                assert.deepEqual(unexpected, []);
                console.log(userAgent, path, "ad-free");
            }
            await page.close();
        }
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
