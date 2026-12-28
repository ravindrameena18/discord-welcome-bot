// Kept separate from Tournament Close so this form cannot submit a full-refund command.
window.setupSelectiveRefund = function setupSelectiveRefund(root, api, escapeHtml) {
  "use strict";
  const money = n => "₹" + n.toLocaleString("en-IN");
  const find = selector => root.querySelector(selector);
  const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  const lock = icon('<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>');
  const tick = icon('<path d="m5 12 4 4L19 6"/>');
  const cross = icon('<path d="M6 6l12 12M6 18 18 6"/>');
  root.innerHTML = `
    <div class="panel refund-lookup">
      <div><h2>Cancel &amp; choose refunds</h2>
        <p>Choose who gets their entry fee back before cancelling the tournament.</p></div>
      <form>
        <label class="field">Tournament ID
          <input name="tournamentId" placeholder="Paste tournament ID" maxlength="64" required autocomplete="off" spellcheck="false">
        </label>
        <button class="button" type="submit">Load players</button>
      </form>
    </div>
    <div id="refund-message" role="status" hidden></div>
    <div id="refund-result"></div>`;
  const lookup = find("form"), input = lookup.elements.tournamentId;
  const message = find("#refund-message"), result = find("#refund-result");
  let roster, review, busy = false;
  const decisions = new Map();

  function reset() {
    roster = review = null;
    decisions.clear();
    result.replaceChildren();
    message.hidden = true;
  }
  input.oninput = reset;
  lookup.onsubmit = event => {
    event.preventDefault();
    if (!busy) { reset(); request("load"); }
  };

  async function request(step) {
    if (busy) return;
    const body = { tournamentId: input.value.trim() };
    if (step !== "load") {
      if (!roster || roster.entries.some(p => !decisions.has(p.userId))) return;
      body.rosterVersion = roster.rosterVersion;
      body.refundUserIds = roster.entries.filter(p => decisions.get(p.userId)).map(p => p.userId);
      if (step === "confirm") {
        if (!review?.confirmation || !find("#refund-verified").checked) return;
        body.confirmation = review.confirmation;
      }
    }
    busy = true;
    lookup.inert = result.inert = true;
    message.hidden = false;
    message.className = "muted";
    message.textContent = { load: "Loading players…", preview: "Checking entries…", confirm: "Cancelling tournament…" }[step];
    try {
      const data = await api("/campaigns/selective-refund", { method: "POST", body });
      if (!root.isConnected) return;
      message.hidden = true;
      if (step === "load") {
        roster = data;
        // Unapproved players may never have received room access.
        for (const p of roster.entries) if (p.status === "pending") decisions.set(p.userId, true);
        renderList();
      } else {
        renderReceipt(data, step === "confirm");
      }
    } catch (error) {
      reset();
      message.hidden = false;
      message.className = "notice";
      message.textContent = error.message + (step === "confirm" ? " Check the tournament status before trying again." : "");
    } finally {
      busy = false;
      lookup.inert = result.inert = false;
      if (!message.hidden) input.focus();
      else find(".refund-heading")?.focus();
    }
  }

  function player(p) {
    const slot = p.slotNumber ? "Slot " + p.slotNumber + " · " : "";
    return `<div class="refund-player"><b>${escapeHtml(p.name)}</b>
      <p>${slot}${p.gameUid ? "UID " + escapeHtml(p.gameUid) : "Account " + escapeHtml(p.userId)}${p.status === "pending" ? " · Pending approval" : ""}</p></div>`;
  }
  function renderList() {
    review = null;
    const entries = roster.entries;
    const team = roster.bookingSize > 1;
    result.innerHTML = `
      <section class="panel">
        <div class="refund-head">
          <div><h3 class="refund-heading" tabindex="-1">${escapeHtml(roster.name)}</h3>
            <p>${entries.length} paid ${entries.length === 1 ? "entry" : "entries"}${team ? " · Refunds go to the captain who paid" : ""}</p></div>
          <button type="button" class="button subtle" id="refund-all">Mark all for refund</button>
        </div>
        ${entries.length > 6 ? '<input class="search-input" type="search" aria-label="Find player" placeholder="Search by name or UID">' : ""}
        <div class="refund-rows">${entries.map((p, i) => `
          <div class="refund-row">
            ${player(p)}<strong>${money(p.amount)}</strong>
            <div class="refund-options" role="radiogroup" aria-label="${escapeHtml(p.name)} · ${escapeHtml(p.gameUid || p.userId)}">
              ${[true, false].map(refund => `<label><input type="radio" name="entry-${i}" value="${refund ? "refund" : "keep"}" ${decisions.get(p.userId) === refund ? "checked" : ""}>
                <span>${refund ? tick + "Refund" : cross + "No refund"}</span></label>`).join("")}
            </div>
          </div>`).join("")}</div>
        <p id="refund-empty" hidden>No matching players.</p>
      </section>
      <section class="panel refund-summary">
        <h3>Refund summary</h3>
        <div id="refund-totals" role="status" aria-atomic="true"></div>
        <button class="button primary" id="refund-preview" type="button">Review cancellation</button>
      </section>`;

    const rows = [...root.querySelectorAll(".refund-row")];
    const search = find("input[type=search]");
    if (search) search.oninput = () => {
      const query = search.value.trim().toLowerCase();
      rows.forEach((row, i) => {
        const p = entries[i];
        row.hidden = ![p.name, p.gameUid, p.userId].some(s => s.toLowerCase().includes(query));
      });
      find("#refund-empty").hidden = rows.some(row => !row.hidden);
      find("#refund-all").disabled = !!query;
    };
    rows.forEach((row, i) => {
      row.onchange = event => {
        decisions.set(entries[i].userId, event.target.value === "refund");
        update();
      };
    });
    find("#refund-all").onclick = () => {
      rows.forEach((row, i) => {
        row.querySelector('input[value=refund]').checked = true;
        decisions.set(entries[i].userId, true);
      });
      update();
    };
    find("#refund-preview").onclick = () => request("preview");
    function update() {
      const refunds = entries.filter(p => decisions.get(p.userId) === true);
      const retained = entries.filter(p => decisions.get(p.userId) === false);
      const sum = list => list.reduce((n, p) => n + p.amount, 0);
      const remaining = entries.length - decisions.size;
      find("#refund-totals").innerHTML = totals(refunds.length, sum(refunds), sum(retained), remaining);
      find("#refund-preview").disabled = remaining > 0;
    }
    update();
  }

  function totals(count, total, retained, remaining = 0) {
    return `<dl>
      <div><dt>Entry fees collected</dt><dd>${money(roster.entries.reduce((sum, p) => sum + p.amount, 0))}</dd></div>
      <div><dt>Locked refunds (${count})</dt><dd class="refund-yes">${money(total)}</dd></div>
      <div><dt>Withdrawable</dt><dd>₹0</dd></div>
      <div class="refund-profit"><dt>Match profit</dt><dd>${remaining ? "—" : money(retained)}</dd></div>
    </dl>
    <p class="refund-note">${lock}Refunds can only be used to enter tournaments.</p>
    ${remaining ? `<p class="refund-pending">Choose an option for ${remaining} more ${remaining === 1 ? "entry" : "entries"}.</p>` : ""}`;
  }

  function renderReceipt(data, done) {
    review = done ? null : data;
    const { refunds, retained, total, retainedTotal } = data;
    const group = (players, refund) => players.map(p => `
      <div class="refund-row">${player(p)}
        <strong class="${refund ? "refund-yes" : "refund-no"}">${refund ? "Locked refund" : "No refund"}</strong>
        <strong>${refund ? money(p.amount) : "₹0"}</strong>
      </div>`).join("");
    result.innerHTML = `
      <section class="panel refund-receipt">
        <div class="refund-head"><div><h3 class="refund-heading" tabindex="-1">${done ? "Tournament cancelled" : "Review cancellation"}</h3>
          <p>${escapeHtml(data.name)}</p></div></div>
        <div class="refund-rows">${group(refunds, true)}${group(retained, false)}</div>
      </section>
      <section class="panel refund-summary">
        <h3>${done ? "Final summary" : "Confirm refunds"}</h3>
        ${totals(refunds.length, total, retainedTotal)}
        ${done ? '<button type="button" class="button" id="refund-reset">Start over</button>' : `
          <label class="refund-check"><input type="checkbox" id="refund-verified">
            <span>I checked all entries. ${retained.length ? `No refund for ${retained.length} ${retained.length === 1 ? "entry" : "entries"}. ` : ""}This cannot be undone.</span></label>
          <button type="button" class="button primary" id="refund-confirm" disabled>Confirm cancellation</button>
          <button type="button" class="button subtle" id="refund-edit">Edit selection</button>`}
      </section>`;
    if (done) {
      find("#refund-reset").onclick = () => { reset(); input.value = ""; input.focus(); };
      return;
    }
    find("#refund-edit").onclick = () => { renderList(); find(".refund-heading").focus(); };
    find("#refund-verified").onchange = event => { find("#refund-confirm").disabled = !event.target.checked; };
    find("#refund-confirm").onclick = () => request("confirm");
  }
};
