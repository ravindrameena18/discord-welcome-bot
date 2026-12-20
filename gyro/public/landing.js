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
        $("#title").textContent = type === "cup" ? "New Year Cup" : button.textContent;
        content.replaceChildren();
        const cup = data?.records.find(e => e.name === "New Year Cup" && e.status === "open");
        if (type === "cup") {
            for (const [label,value] of [["Event date","1 January 2027"],["Prize pool","₹10,000"],["Entry fee","₹30"],
                ["Match schedule", cup ? time.format(new Date(cup.startsAt)) + " IST" : "Confirm with staff"]]) {
                const row = document.createElement("p");
                const strong = document.createElement("b");
                strong.textContent = value;
                row.append(label,strong);
                content.append(row);
            }
        }
        const rules = data?.rules || "Confirm the rules with tournament staff before entering.";
        content.append({
            rules, cup: "\n" + rules,
            refund: "Rejected entry requests return the held entry fee to your wallet. Contact staff for the cancellation policy before entering.",
            terms: "Confirm event eligibility and terms with tournament staff before joining."
        }[type]);
        dialog.showModal();
    }
    document.querySelectorAll("[data-dialog]").forEach(b => b.onclick = () => show(b));
    $("#close").onclick = () => dialog.close();
    function animateFollowers(value) {
        const el = $("#followers");
        const target = Number(String(value).replaceAll(",", ""));
        if (!target || !Number.isSafeInteger(target) || matchMedia("(prefers-reduced-motion: reduce)").matches) {
            el.textContent = value ?? "—";
            return;
        }
        el.textContent = "0";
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
                const next = progress === 1 ? value : format.format(Math.floor(target * eased));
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
        if (!Number.isFinite(amount)) return;
        $("#paid").textContent = amount > 0 ? "₹" + amount.toLocaleString("en-IN", {maximumFractionDigits:2}) : "₹10K+";
        $("#paid-label").textContent = amount > 0 ? "Completed payouts" : "Payout goal";
        $("#note").textContent = amount > 0
            ? "Total paid on withdrawals requested since 17 Dec 2026."
            : "No completed withdrawals since 17 Dec 2026.";
    }
    records().then(r => {
        if (!r.ok) throw Error();
        return r.json();
    }).then(result => {
        data = result;
        function updateFollowers(result) {
            if (result.followers == null) return;
            const el = $("#followers");
            if (!el.dataset.count) animateFollowers(result.followers);
            else if (el.dataset.count !== String(result.followers)) el.textContent = result.followers;
            el.dataset.count = result.followers;
            if (result.followersChecked) el.title = "Last verified " + new Date(result.followersChecked).toLocaleString();
        }
        updateFollowers(data);
        $("#matches").textContent = data.upcomingMatches ?? "—";
        updatePaid(data);
        setInterval(async () => {
            if (document.hidden) return;
            try {
                const response = await records();
                if (response.ok) {
                    const latest = await response.json();
                    updatePaid(latest);
                    updateFollowers(latest);
                }
            } catch { /* Keep last confirmed amount. */ }
        }, 65000);

        if (!data.payouts.length) return;
        $("#winners").replaceChildren();
        $("#proofs").replaceChildren();
        for (const p of data.payouts) {
            const winner = document.createElement("p");
            winner.textContent = (p.name || "Winner") + " · " + p.tournamentName + " · ₹" + p.amount;
            $("#winners").append(winner);
            const proof = document.createElement("p");
            proof.textContent = p.tournamentName + " · ₹" + p.amount + " credited · " + time.format(new Date(p.reviewedAt)) + " IST";
            $("#proofs").append(proof);
        }
    }).catch(() => {
        $("#note").textContent = $("#winners").textContent = $("#proofs").textContent = "Records temporarily unavailable.";
    });
})();
