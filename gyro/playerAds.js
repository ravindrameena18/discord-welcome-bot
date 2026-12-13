const fs = require("node:fs");
const path = require("node:path");

module.exports = function playerAds(html, env = process.env, root = __dirname) {
    const actions = [];
    const site = "https://gyro-esports-offers.onrender.com";
    const present = file => (fs.statSync(path.join(root, file), { throwIfNoEntry: false })?.size || 0) > 0;
    for (const [format, zone, label] of [
        ["popunder", "12477538", "Sponsored page ↗"],
        ["push", "12477536", "Opt in to ad notifications ↗"]
    ]) {
        const file = "ad-host/" + format + ".html";
        if (env["GYRO_AD_" + format.toUpperCase()] !== "1" || !present(file)) continue;
        if (format === "push" && !present("ad-host/sw.js")) continue;
        const source = fs.readFileSync(path.join(root, file), "utf8");
        if (!source.includes(zone) || !source.includes("<script") || source.includes("<!-- provider-tag -->")) continue;
        actions.push(`<a class="button secondary" rel="sponsored noreferrer noopener" href="${site}/${format}.html">${label}</a>`);
    }
    if (env.GYRO_AD_VIDEO === "1" && present("public/sponsor.mp4")) {
        actions.push(`<button class="button secondary" type="button" id="watch-sponsor">Watch sponsored video</button>
        <dialog id="video-ad" aria-label="Sponsored video">
          <button class="button secondary" type="button" autofocus>Close</button>
          <video controls playsinline preload="none" aria-label="Advertisement"></video>
          <p role="status"></p>
        </dialog><link rel="stylesheet" href="/gyro/video-ad.css"><script defer src="/gyro/video-ad.js"></script>`);
    }
    return html.replace("<!-- optional-player-ads -->", actions.length ?
        `<link rel="stylesheet" href="/gyro/ad-actions.css"><section class="ad-actions" aria-label="Optional advertisements"><div><strong>Sponsored offers</strong><small>Optional · Opens in browser ↗</small></div>${actions.join(" ")}</section>` : "");
};
