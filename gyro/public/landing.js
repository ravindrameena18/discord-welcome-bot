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
    fetch("/gyro/api/landing-records", {credentials:"omit"}).then(r => {
        if (!r.ok) throw Error();
        return r.json();
    }).then(result => {
        data = result;
        $("#registered").textContent = data.registrations ?? "—";
        $("#paid").textContent = data.completedPayouts ?? "—";
        $("#note").textContent = "Approved cup registrations · Published winner credits since 17 Dec 2026 · WhatsApp count unavailable.";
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
