(() => {
    const $ = selector => document.querySelector(selector);
    const menu = $(".menu");
    const dialog = $("dialog");
    const content = $("#content");
    let data;
    function toggle(open) {
        menu.setAttribute("aria-expanded", String(open));
        menu.setAttribute("aria-label", open ? "Close menu" : "Open menu");
        menu.textContent = open ? "×" : "☰";
    }
    menu.onclick = () => toggle(menu.getAttribute("aria-expanded") !== "true");
    document.addEventListener("click", e => { if (!menu.contains(e.target)) toggle(false); });
    document.addEventListener("keydown", e => {
        if (e.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
            toggle(false);
            menu.focus();
        }
    });
    const time = new Intl.DateTimeFormat("en-IN", { dateStyle:"medium", timeStyle:"short", timeZone:"Asia/Kolkata" });
    function show(button) {
        const type = button.dataset.dialog;
        $("#title").textContent = button.textContent;
        content.replaceChildren();
        const rules = "Confirm the rules with tournament staff before entering.";
        content.append({
            rules,
            refund: "Rejected entry requests return the held entry fee to your wallet. Contact staff for the cancellation policy before entering.",
            terms: "Confirm event eligibility and terms with tournament staff before joining."
        }[type]);
        dialog.showModal();
    }
    document.querySelectorAll("[data-dialog]").forEach(b => b.onclick = () => show(b));
    $("#close").onclick = () => dialog.close();
    function animateCount(el, value, prefix = "") {
        const target = Number(String(value).replaceAll(",", ""));
        if (!target || !Number.isFinite(target) || !window.IntersectionObserver || matchMedia("(prefers-reduced-motion: reduce)").matches) {
            el.textContent = prefix + value;
            return;
        }
        el.textContent = prefix + "0";
        const observer = new IntersectionObserver(entries => {
            if (!entries.some(entry => entry.isIntersecting)) return;
            observer.disconnect();
            const format = new Intl.NumberFormat("en-IN");
            const start = performance.now();
            el.animate?.([
                {opacity:0.4, transform:"translateY(5px)"},
                {opacity:1, transform:"translateY(0)"}
            ], {duration:360, easing:"ease-out"});
            function frame(now) {
                if (el.dataset.count !== String(value)) return;
                const progress = Math.max(0, Math.min(1, (now - start) / 1750));
                const eased = (1 - Math.cos(Math.PI * progress)) / 2;
                const next = prefix + (progress === 1 ? value : format.format(Math.floor(target * eased)));
                if (el.textContent !== next) el.textContent = next;
                if (progress < 1) requestAnimationFrame(frame);
            }
            requestAnimationFrame(frame);
        });
        observer.observe(el);
    }
    const records = () => fetch("/gyro/api/landing-records", {credentials:"omit", cache:"no-store"});
    function updatePaid(result) {
        const amount = result.paidRupees ?? (result.completedPayouts === 0 ? 0 : null);
        if (!Number.isFinite(amount) || amount < 0) return;
        const paid = $("#paid");
        const formatted = amount.toLocaleString("en-IN", {maximumFractionDigits:2});
        if (!paid.dataset.count) animateCount(paid, formatted, "\u20b9");
        else if (paid.dataset.count !== formatted) paid.textContent = "\u20b9" + formatted;
        paid.dataset.count = formatted;
        $("#note").textContent = amount > 0
            ? "Total paid on withdrawals requested since 17 Dec 2026."
            : "No completed withdrawals since 17 Dec 2026.";
    }
    const emptyResults = $(".result");
    function updatePayouts(payouts) {
        if (!Array.isArray(payouts)) return;
        const current = $(".payouts") || emptyResults;
        if (!payouts.length) {
            if (current !== emptyResults) current.replaceWith(emptyResults);
            return;
        }
        const list = document.createElement("ul");
        list.className = "payouts card";
        list.setAttribute("aria-label", "Recent winners and payment proof");
        for (const p of payouts.slice(0, 12)) {
            const row = document.createElement("li");
            const player = document.createElement("strong");
            player.textContent = p.name || "Winner";
            const match = document.createElement("span");
            match.textContent = p.tournamentName;
            const amount = document.createElement("b");
            amount.textContent = "₹" + p.amount + " credited";
            const date = document.createElement("time");
            date.textContent = time.format(new Date(p.reviewedAt)) + " IST";
            row.append(player, match, amount, date);
            list.append(row);
        }
        current.replaceWith(list);
    }
    records().then(r => {
        if (!r.ok) throw Error();
        return r.json();
    }).then(result => {
        data = result;
        function updateFollowers(result) {
            if (result.followers == null) return;
            const el = $("#followers");
            if (!el.dataset.count) animateCount(el, result.followers);
            else if (el.dataset.count !== String(result.followers)) el.textContent = result.followers;
            el.dataset.count = result.followers;
            if (result.followersChecked) el.title = "Last verified " + new Date(result.followersChecked).toLocaleString();
        }
        updateFollowers(data);
        $("#matches").textContent = data.upcomingMatches ?? "—";
        updatePaid(data);
        updatePayouts(data.payouts);
        setInterval(async () => {
            if (document.hidden) return;
            try {
                const response = await records();
                if (response.ok) {
                    const latest = await response.json();
                    updatePaid(latest);
                    updateFollowers(latest);
                    updatePayouts(latest.payouts);
                }
            } catch { /* Keep last confirmed amount. */ }
        }, 65000);
    }).catch(() => {
        $("#note").textContent = $("#winners").textContent = $("#proofs").textContent = "Records temporarily unavailable.";
    });
})();
