(() => {
  "use strict";

  const paths={
   wallet:'<path d="M20 9V7H5a2 2 0 0 1 0-4h12v4M3 5v13a3 3 0 0 0 3 3h14v-5"/><path d="M22 10h-5a3 3 0 1 0 0 6h5zM17 13h.2"/>',
   history:'<path d="M3 11a9 9 0 1 1 2.8 7.5M3 5v6h6m3-4v5l3 2"/>',
   arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
   up:'<path d="M5 19 19 5M6 5h13v13"/>',
   add:'<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m3-13v6m-3-3h6"/>',
   phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
   search:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
   reset:'<path d="M3 10a9 9 0 1 1 1 7M3 4v6h6"/>',
   close:'<path d="m6 6 12 12M6 18 18 6"/>',
   more:'<path d="M5 12h.1m6.9 0h.1m6.9 0h.1" stroke-width="3.6"/>',
   info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.3"/>',
   tick:'<path d="m5 12 4 4 10-10"/>',
   pay:'<path d="M3 4l18 8-18 8 3-8-3-8zm3 8h15"/>',
   edit:'<path d="M15 5l4 4M3 21l5-1L21 7a3 3 0 0 0-4-4L4 16z"/>',
   trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7"/>',
   trend:'<path d="m3 17 6-6 4 4 8-9m-6 0h6v6"/>'
  };
  const icon=k=>'<svg class="sd-icon" viewBox="0 0 24 24" aria-hidden="true">'+paths[k]+'</svg>';
  const art=`<svg viewBox="0 0 160 150" class="sd-art" aria-hidden="true">
  <defs>
  <linearGradient id="sd-horn" x1="0" y1="0" x2="0.7" y2="1"><stop stop-color="#fcf6ff"/><stop offset=".25" stop-color="#d4baff"/><stop offset=".59" stop-color="#a078f6"/><stop offset="1" stop-color="#5d3aa8"/></linearGradient>
  <linearGradient id="sd-rim" x1="0" y1=".2" x2=".85" y2="1"><stop stop-color="#ffdfff"/><stop offset=".55" stop-color="#9464ec"/><stop offset="1" stop-color="#683caf"/></linearGradient>
  <linearGradient id="sd-inside" x1="0" y1="0" x2="1" y2=".4"><stop stop-color="#211747"/><stop offset="1" stop-color="#5e388e"/></linearGradient>
  </defs>
  <g fill="none" stroke="#ab88fc" opacity=".15"><circle cx="89" cy="73" r="66"/><circle cx="89" cy="73" r="58"/><circle cx="89" cy="73" r="50"/></g>
  <g transform="rotate(-24 85 77)">
  <path d="M41 86h15l6 32c0 6-15 7-16 1z" fill="url(#sd-rim)" stroke="#a380ff"/>
  <rect x="26" y="61" width="40" height="31" rx="10" fill="url(#sd-rim)"/>
  <path d="M50 61Q77 62 107 35v83Q79 91 50 92Z" fill="url(#sd-horn)"/>
  <path d="M50 61v31" stroke="#6941b1" stroke-width="3"/>
  <ellipse cx="108" cy="76" rx="20" ry="43" fill="url(#sd-rim)" stroke="#e3cfff" stroke-width="1.5"/>
  <ellipse cx="110" cy="76" rx="15" ry="36" fill="url(#sd-inside)"/>
  <path d="M95 64q16 0 16 12T95 88Z" fill="url(#sd-horn)"/>
  <g stroke="#ffce69" stroke-width="3" fill="none" stroke-linecap="round"><path d="M136 76h12m-15-16 9-5m-9 37 9 5"/></g></g></svg>`;

  const money = n => (n < 0 ? "−" : "") + "₹" + Math.abs(n).toLocaleString("en-IN");
  const when = (at, time = false) => new Date(at).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric",
    ...(time ? {hour: "numeric", minute: "2-digit", hour12: true} : {})
  });
  const phone = value => (value || "").replace(/^(?:\+?91)?(\d{5})(\d{5})$/, "+91 $1 $2");
  const wallet = `<a class="button primary" href="/gyro/app.html#wallet" target="_blank" rel="noopener">Open wallet ${icon("up")}</a>`;
  const button = (label, action, style = "", mark = "") =>
    `<button type="button" class="button ${style}" data-sd="${action}">${mark ? icon(mark) : ""}${label}</button>`;
  const line = (label, value, style = "") =>
    `<div class="${style}"><dt>${label}</dt><dd>${value}</dd></div>`;
  const actions = (label, style = "primary", back = false) =>
    `<div class="sd-actions">${button(back ? "Back" : "Cancel", back ? "back" : "close", "sd-ghost")}
    <button class="button ${style}" type="submit">${label}</button></div>`;
  const input = (label, value) =>
    `<label class="field">${label} (₹)<input class="sd-amount" name="amount" inputmode="numeric" maxlength="16" placeholder="0" value="${value || ""}"></label>`;
  const amount = value => {
    const n = Number(value);
    return /^\d+$/.test(value) && Number.isSafeInteger(n) && n > 0 ? n : 0;
  };

  window.renderSalary = async ({root, api, esc, openAnalysis}) => {
    root.innerHTML = `<section class="salary-desk"><div class="sd-page"></div>
      <dialog aria-labelledby="sd-title"></dialog></section>`;
    const desk = root.firstElementChild;
    const page = desk.querySelector(".sd-page");
    const dialog = desk.querySelector("dialog");
    const post = (path, body) => api("/salary/" + path, {method: "POST", body});
    let data, historyPage, busy = false;
    const person = (p, detail) => {
      const initials = (p.name || "G").trim().split(/\s+/).slice(0, 2).map(part => [...part][0]).join("");
      return `<span class="sd-person"><span class="sd-avatar" aria-hidden="true">${esc(initials)}</span>
        <span><b>${esc(p.name)}</b><small>${esc(detail ?? (p.phone ? phone(p.phone) : "Discord ID " + p.userId))}</small></span></span>`;
    };

    const loadingRow = '<div class="sd-placeholder-row"><i class="skeleton-shape"></i><i class="skeleton-line"></i><i class="skeleton-line"></i><i class="skeleton-line"></i></div>';
    const loading = `<header class="page-head"><div><h1>Staff salary</h1>
      <p role="status">Loading staff, profit and payment history…</p></div></header>
      <div class="sd-overview sd-loading" aria-hidden="true">
        <div class="panel sd-profit"><b>Net profit left</b><i class="skeleton-line"></i>
          <i class="skeleton-line"></i><div class="sd-legend">${'<i class="skeleton-line"></i>'.repeat(3)}</div></div>
        <div class="panel sd-ad"><h2>Ad Fund</h2><i class="skeleton-line"></i>
          <i class="skeleton-line"></i><i class="skeleton-line"></i></div>
      </div>
      <div class="panel" aria-hidden="true"><div class="sd-heading"><h2>Staff members</h2></div>
        ${loadingRow.repeat(4)}</div>`;

    async function load(message = "") {
      page.innerHTML = loading;
      try {
        data = await api("/salary");
        if (!desk.isConnected) return;
        historyPage = 1;
        page.innerHTML = `<header class="page-head">
          <div><h1>Staff salary</h1><p>Pay staff directly into their withdrawable Gyro wallets.</p></div>
          <div class="sd-actions">${button("Pay by number", "quick", "sd-ghost", "phone")}${button("Add staff", "add", "primary", "add")}</div>
        </header>
        ${message ? `<p class="sd-success" role="status">${esc(message)}</p>` : ""}
        <div class="sd-overview">
          <section class="panel sd-profit">
            <div class="sd-row"><b>${icon("trend")} Net profit left</b>${button("View breakdown", "breakdown", "sd-link")}</div>
            <strong class="sd-total ${data.net < 0 ? "sd-negative" : "sd-positive"}">${money(data.net)}</strong>
            <small>${money(data.gross - data.bonuses)} after prizes and bonuses · Since 17 Dec 2026</small>
            <div class="sd-bar" aria-hidden="true"><i></i><i></i><i></i></div>
            <div class="sd-legend">
              <div><small>Net profit left</small><b>${money(data.net)}</b></div>
              <div><small>Salaries paid</small><b>${money(data.salaries)}</b></div>
              <div><small>Ad Fund</small><b>${money(data.adFund)}</b></div>
            </div>
          </section>
          <section class="panel sd-ad">${art}<h2>Ad Fund</h2>
            <p>Move profit to your Discord wallet and withdraw it for ads.</p>
            ${button("Add to Ad Fund " + icon("up"), "ads", "sd-lavender")}
            ${button("My wallet · " + money(data.owner.cash), "wallet", "sd-link", "wallet")}
          </section>
        </div>
        <section class="panel">
          <div class="sd-row sd-heading"><h2>Staff members <span class="sd-count"></span></h2>
            <label class="sd-search">${icon("search")}<input type="search" aria-label="Search staff by name, mobile or Discord ID" placeholder="Search name, mobile or Discord ID" autocomplete="off"></label>
          </div>
          <div class="sd-list"></div>
          <div class="sd-row sd-foot">${button("Refresh", "refresh", "sd-link", "reset")}${button("Payment history " + icon("arrow"), "history", "sd-link")}</div>
        </section>
        <section class="panel sd-history" tabindex="-1"><div class="sd-heading"><h2>Payment history</h2>
          <small>Salary and Ad Fund credits · IST</small></div><div class="sd-entries"></div>
          <div class="sd-next">${button("Load more", "more")}</div>
        </section>`;
        const parts = [data.net, data.salaries, data.adFund];
        page.querySelectorAll(".sd-bar i").forEach((el, i) => {
          el.hidden = parts[i] <= 0;
          el.style.flexGrow = Math.max(0, parts[i]);
        });
        const search = page.querySelector(".sd-search input");
        search.oninput = () => staffRows(search.value);
        staffRows("");
        historyRows();
      } catch (error) {
        page.innerHTML = `<p class="notice" role="alert">${esc(error.message)} ${button("Reload", "refresh")}</p>`;
      }
    }

    function staffRows(query) {
      const q = query.trim().toLowerCase();
      const digits = q.replace(/[\s()+.-]/g, "");
      const rows = data.staff.filter(p => !q || [p.name, p.role, p.userId].some(s => s?.toLowerCase().includes(q)) ||
        (digits && p.phone?.includes(digits)));
      page.querySelector(".sd-count").textContent = rows.length;
      page.querySelector(".sd-list").innerHTML = rows.length ? `<table class="sd-roster"><thead>
        <tr><th>Staff member</th><th>Mobile number</th><th>Usual salary</th><th>Last paid</th><th>Action</th></tr></thead>
        <tbody>${rows.map(p => `<tr data-id="${esc(p.userId)}">
          <td><button class="sd-profile" type="button" data-sd="profile">${person(p, p.unavailable ? "Account unavailable" : (p.source === "discord" ? "Discord player · " : "") + (p.role || "Staff"))}</button></td>
          <td>${esc(p.source === "discord" ? "Discord player" : phone(p.phone) || "—")}</td>
          <td><b>${p.salary ? money(p.salary) : "—"}</b></td>
          <td>${p.lastPaid ? `<span class="sd-date">${when(p.lastPaid.at)}</span>` : "Not paid yet"}</td>
          <td><div class="sd-actions">${p.unavailable ? "" : button("Pay salary", "pay", "sd-pay", "pay")}
            <button type="button" class="sd-mini" aria-label="Manage ${esc(p.name)}" data-sd="profile">${icon("more")}</button></div></td>
        </tr>`).join("")}</tbody></table>` :
        `<p class="empty">${data.staff.length ? "No matching staff. Try another name, number or Discord ID." : "No saved staff yet. Use Add staff to save a Gyro account or Discord player."}</p>`;
    }

    function historyRows() {
      page.querySelector(".sd-entries").innerHTML = data.history.length ?
        data.history.map(tx => `<article class="sd-entry">
          ${person(tx, tx.kind === "ad_fund" ? "Discord ID " + tx.userId : phone(tx.phone) || tx.userId)}
          <div><b class="${tx.kind === "ad_fund" ? "sd-purple" : "sd-gold"}">${tx.kind === "ad_fund" ? "Ad Fund" : "Salary"}</b>
          <small>${esc(tx.note)}</small></div>
          <small>${when(tx.at, true)}</small><b class="sd-positive">+${money(tx.amount)}</b>
        </article>`).join("") : '<p class="empty">No payments yet.</p>';
      page.querySelector(".sd-next").hidden = !data.hasMore;
    }

    async function more(target) {
      target.disabled = true;
      target.textContent = "Loading…";
      try {
        const next = await api("/salary/history?page=" + (historyPage + 1));
        if (!target.isConnected) return;
        data.history.push(...next.history);
        data.hasMore = next.hasMore;
        historyPage++;
        historyRows();
        target.textContent = "Load more";
      } catch (error) {
        target.textContent = "Could not load · Retry";
      } finally {
        target.disabled = false;
      }
    }

    function breakdown() {
      show("Profit breakdown", `<small>From 17 Dec 2026 onward · IST</small>
        <dl>${line("Match profit after prizes", money(data.gross))}
          ${line("Bonuses credited", money(-data.bonuses))}
          ${line("Staff salaries", money(-data.salaries))}
          ${line("Ad Fund", money(-data.adFund))}
          ${line("Net profit left", money(data.net), "sd-sum")}
        </dl><p>Each payment reduces profit once, when the wallet is credited. A later withdrawal only changes the wallet balance.</p>
        <div class="sd-actions">${button("Done", "close", "sd-ghost")}${button("Profit Analysis", "analysis", "primary")}</div>`);
    }

    function myWallet() {
      show("My wallet", person(data.owner) + `<dl>${line("Withdrawable now", money(data.owner.cash), "sd-sum")}</dl>
      <p>Open Gyro and sign in with the same Discord owner account to request a withdrawal.</p>
      <div class="sd-actions">${button("Done", "close", "sd-ghost")}${wallet}</div>`);
    }

    // Each dialog step gets a fresh form so detached or repeated submits are ignored.
    function show(heading, content, submit, back) {
      if (!desk.isConnected) return;
      dialog.innerHTML = `<header class="sd-row"><h2 id="sd-title" tabindex="-1">${heading}</h2>
        <button class="sd-mini" type="button" data-sd="close" aria-label="Close">${icon("close")}</button></header>
        <form autocomplete="off" novalidate>${content}<p class="sd-error" role="alert" hidden></p></form>`;
      if (back) dialog.querySelector('[data-sd="back"]').onclick = back;
      const form = dialog.querySelector("form");
      form.onsubmit = async event => {
        event.preventDefault();
        if (!submit || !form.isConnected || !dialog.open || busy) return;
        busy = true;
        const controls = dialog.querySelectorAll("button,input");
        controls.forEach(control => control.disabled = true);
        const button = form.querySelector("[type=submit]");
        const text = button.textContent;
        button.textContent = "Please wait…";
        const errorBox = form.querySelector(".sd-error");
        errorBox.hidden = true;
        try {
          await submit(form);
        } catch (error) {
          errorBox.textContent = error.message || "Please try again.";
          errorBox.hidden = false;
          errorBox.scrollIntoView({block: "nearest"});
        } finally {
          busy = false;
          controls.forEach(control => control.disabled = false);
          button.textContent = text;
        }
      };
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
      const first = form.querySelector("input");
      (first || dialog.querySelector("h2")).focus({preventScroll: true});
      first?.select();
      return form;
    }

    function lookup(add) {
      show(add ? "Add staff" : "Pay by number", `<label class="field">Registered Gyro mobile number
        <input name="phone" type="tel" maxlength="24" placeholder="Mobile number"></label>
        <small>Use + and the country code for numbers outside India.</small>
        ${add ? `<div class="sd-alt">${button("Find Discord player", "discord-find", "sd-ghost")}</div>` : ""}
        ${actions("Find account")}`, async form => {
          const phone = form.elements.phone.value.trim();
          if (!phone) throw new Error("Enter a registered mobile number.");
          const p = await post("lookup", {phone});
          if (add) {
            if (data.staff.some(row => row.userId === p.userId)) throw new Error(p.name + " is already saved.");
            editStaff(p, false);
          } else {
            const saved = data.staff.find(row => row.userId === p.userId);
            prepare(p, false, saved?.salary);
          }
        });
    }

    function discordFind() {
      show("Find Discord player", `<label class="field">Discord name or user ID
        <input name="query" type="search" maxlength="80" placeholder="Name, username or Discord ID"></label>
        <small>Searches members of the tournament Discord server. Bots are not listed.</small>
        <div class="sd-discord-results" aria-live="polite"></div>
        ${actions("Search players")}`, async form => {
          const query = form.elements.query.value.trim();
          if (query.length < 2) throw new Error("Enter at least two characters or paste the Discord ID.");
          const result = await api("/salary/discord-players?q=" + encodeURIComponent(query));
          const container = form.querySelector(".sd-discord-results");
          if (!result.players?.length) {
            container.innerHTML = '<p class="sd-picker-empty">No Discord players found. Check the name or ID and try again.</p>';
            return;
          }
          container.innerHTML = result.players.map(player => {
            const saved = data.staff.some(row => row.userId === player.userId);
            return `<button class="sd-discord-choice" type="button" data-sd="discord-choose"
              data-id="${esc(player.userId)}" data-name="${esc(player.name)}" data-username="${esc(player.username || "")}" ${saved ? "disabled" : ""}>
              <span><b>${esc(player.name)}</b><small>${esc(player.username ? "@" + player.username : "Discord player")} · ID ${esc(player.userId)}</small></span>
              <strong>${saved ? "Already saved" : "Select"}</strong></button>`;
          }).join("");
        });
    }

    function editStaff(p, edit) {
      show(edit ? "Edit staff member" : "Save staff member", person(p) +
        `<label class="field">Role or responsibility<input name="role" maxlength="32" value="${esc(p.role)}" placeholder="e.g. Match host"></label>
        ${input("Usual salary", p.salary)}
        <small>Optional. You can change this amount for each payment.</small>
        <p>Saving staff only creates a shortcut. It does not pay a salary or grant admin access.</p>
        ${actions(edit ? "Save changes" : "Save staff")}`, async form => {
          const value = form.elements.amount.value.trim();
          const salary = amount(value);
          if (value && !salary) throw new Error("Enter a positive whole-rupee amount or leave it blank.");
          const role = form.elements.role.value.trim();
          await post("staff", {userId: p.userId, phone: p.phone, source: p.source || "gyro", role, salary, edit});
          dialog.close();
          await load(p.name + (edit ? " updated." : " added to Staff members."));
        });
    }

    function profile(p) {
      show("Staff details", person(p, p.source === "discord" ? "Discord player · ID " + p.userId : p.phone ? phone(p.phone) : "Account unavailable") +
        `<dl>${line("Role", esc(p.role || "Staff"))}${line("Usual salary", p.salary ? money(p.salary) : "Not set")}
        ${line("Salary paid to date", money(p.paid), "sd-sum")}</dl>
        <div class="sd-tools" data-id="${esc(p.userId)}">
          ${p.unavailable ? "" : button("Pay salary", "pay", "primary", "pay") + button("Edit staff details", "edit", "", "edit")}
          ${button("Remove from staff", "remove", "sd-ghost", "trash")}
        </div>`);
    }

    function remove(p) {
      show("Remove from staff?", person(p, p.source === "discord" ? "Discord ID " + p.userId : phone(p.phone) || p.userId) +
        "<p>Only the saved shortcut will be removed. Payment records, wallet balances and profit stay unchanged.</p>" +
        actions("Remove staff", "danger"), async () => {
          await post("remove", {userId: p.userId});
          dialog.close();
          await load(p.name + " removed. Payment records kept.");
        });
    }

    function prepare(p, ads, value = p.salary, note = "") {
      const form = show(ads ? "Add to Ad Fund" : "Pay salary", person(p) +
        `<div class="sd-row sd-available">Net profit left <b>${money(data.net)}</b></div>
        ${input("Amount", value)}
        <label class="field">${ads ? "Campaign" : "Payment note"} (optional)
          <input name="note" maxlength="70" value="${esc(note)}" placeholder="${ads ? "e.g. Instagram ads" : "e.g. December salary"}">
        </label>
        <div class="sd-info"><div class="sd-row">Net profit after <b class="sd-after"></b></div>
          <p>${ads ? "The money goes to your Discord wallet. Sign in with the same Discord account to withdraw." : "The full salary goes into this staff member’s withdrawable balance. Existing withdrawal limits apply."}</p>
        </div>
        ${actions(ads ? "Review transfer" : "Review salary")}`, async form => {
          const value = amount(form.elements.amount.value.trim());
          if (!value) throw new Error("Enter a positive amount in whole rupees.");
          if (value > data.net) throw new Error("Amount exceeds the available net profit.");
          const note = form.elements.note.value.trim();
          const preview = await post("preview", {
            kind: ads ? "ad_fund" : "staff_salary", amount: value, note,
            ...(ads ? {} : {userId: p.userId, source: p.source || "gyro"})
          });
          if (preview.amount !== value || preview.userId !== p.userId || preview.kind !== (ads ? "ad_fund" : "staff_salary")) {
            throw new Error("Account or amount changed. Close and refresh before paying.");
          }
          confirm(preview, ads, () => prepare(p, ads, value, note));
        });
      if (!form) return;
      const update = () => {
        const after = data.net - amount(form.elements.amount.value.trim());
        const output = form.querySelector(".sd-after");
        output.classList.toggle("sd-negative", after < 0);
        output.textContent = money(after);
      };
      form.elements.amount.oninput = update;
      update();
    }

    function confirm(preview, ads, back) {
      const {cash, net, note, amount, lastPaid} = preview;
      show(ads ? "Confirm Ad Fund" : "Confirm salary", person(preview) +
        `<div class="sd-receipt"><strong class="sd-total sd-gold">${money(amount)}</strong>
          <small>${ads ? "Ad Fund" : "Salary"} · Withdrawable credit</small></div>
        <dl>${note ? line(ads ? "Campaign" : "Note", esc(note)) : ""}
          ${line("Withdrawable", money(cash) + " → " + money(cash + amount))}
          ${line("Net profit", money(net) + " → " + money(net - amount), "sd-sum")}
        </dl>
        ${lastPaid ? `<p class="notice">Last ${ads ? "transfer" : "salary"} · ${money(lastPaid.amount)} on ${when(lastPaid.at, true)} IST. This is an additional payment.</p>` : ""}
        <p>Check the account and amount. Confirming credits the wallet immediately.</p>
        ${actions(ads ? "Confirm transfer" : "Confirm salary", "primary", true)}`, async () => {
          let result;
          try {
            result = await post("pay", {...preview, confirmed: true});
            if (result?.amount !== amount || result.kind !== preview.kind) throw new Error("No valid receipt received.");
          } catch (error) {
            show("Check payment status", `<p role="alert">${esc(error.message)}</p>
              <p>Check payment history before trying again to avoid a duplicate payment.</p>
              <div class="sd-actions">${button("Close", "close")}${button("View history", "history", "primary")}</div>`);
            return load();
          }
          show(ads ? "Ad Fund transferred" : "Salary credited",
            `<div class="sd-receipt"><span class="sd-tick">${icon("tick")}</span>
              <strong class="sd-total">${money(amount)}</strong>
              <p>${ads ? "To request a withdrawal, sign in to Gyro with this Discord account." : "Credited to the staff member’s withdrawable balance. Existing withdrawal limits apply."}</p></div>
            <dl>${line("Account", esc(result.name))}${line("Withdrawable now", money(result.cash))}
              ${line("Net profit left", money(result.net))}${line("Date (IST)", when(result.at, true))}</dl>
            <div class="sd-actions">${button("Done", "close", "sd-ghost")}${ads ? wallet : button("View history", "history", "primary")}</div>`);
          return load();
        }, back);
    }

    dialog.oncancel = e => { if (busy) e.preventDefault(); };
    desk.onclick = event => {
      const target = event.target.closest("[data-sd]");
      if (!target || target.disabled) return;
      const id = target.closest("[data-id]")?.dataset.id;
      const p = id && data.staff.find(row => row.userId === id);
      switch (target.dataset.sd) {
        case "close": dialog.close(); break;
        case "refresh": return load();
        case "analysis": dialog.close(); return openAnalysis();
        case "breakdown": return breakdown();
        case "wallet": return myWallet();
        case "quick": return lookup(false);
        case "add": return lookup(true);
        case "discord-find": return discordFind();
        case "discord-choose": {
          const player = {userId: target.dataset.id, name: target.dataset.name,
            username: target.dataset.username, source: "discord", phone: "", role: "Staff", salary: 0};
          if (data.staff.some(row => row.userId === player.userId)) return;
          return editStaff(player, false);
        }
        case "profile": return profile(p);
        case "edit": return editStaff(p, true);
        case "remove": return remove(p);
        case "pay": return prepare(p, false);
        case "ads": return prepare(data.owner, true);
        case "more": return more(target);
        case "history":
          dialog.close();
          page.querySelector(".sd-history")?.focus();
      }
    };
    await load();
  };
})();
