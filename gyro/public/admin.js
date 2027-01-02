(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const state = { view: "overview", period: "today", kind: "all", paymentPeriod: "last90", paymentPage: 1, playersPage: 1, query: "", action: null, adminRole: null, campaignTab: "notify", campaignAudience: "all", campaignRecipients: new Map(), campaignSearchResults: [], campaignSearchQuery: "", campaignSearchTimer: null, campaignSearchSequence: 0, campaignSearchLoading: false };
  const notificationInbox = { items: [], unreadCount: 0, filter: "all", page: 1, hasMore: false, open: false, loading: false, pendingRefresh: null };
  let lastNotificationRefreshAt = 0;
  const viewTitles = { overview: "Overview", analysis: "Profit Analysis", salary: "Salary & Ad Fund", profit: "Match profit", analytics: "India Analytics", players: "Players", forgot: "Forget Password", deletions: "Delete Requests", roster: "Tournament Roster", payments: "Payments", security: "Security & blocks", audit: "Audit log", campaigns: "Campaigns" };
  const views = { overview: renderOverview, analysis: renderAnalysis, salary: renderSalary, profit: renderProfit, analytics: renderAnalytics, players: renderPlayers, forgot: renderForgotPassword, deletions: renderDeletions, roster: renderRoster, payments: renderPayments, security: renderSecurity, audit: renderAudit, campaigns: renderCampaigns };
  let playerDialogScrollY = 0;
  const playerDialog = $("#player-dialog");
  playerDialog.addEventListener("close", () => {
    document.body.classList.remove("player-dialog-scroll-lock");
    document.body.style.removeProperty("top");
    window.scrollTo(0, playerDialogScrollY);
  });
  playerDialog.addEventListener("click", event => {
    if (event.target === playerDialog) playerDialog.close();
  });

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }
  function currency(value) {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(value || 0));
  }
  function date(value, withTime = true) {
    if (!value) return "Not recorded";
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return "Not recorded";
    return parsed.toLocaleString("en-IN", withTime
      ? { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }
      : { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
  }
  const customRanges = {};
  const standardPeriods = { today: "Today", last7: "Last 7 days", last30: "Last 30 days", last90: "Last 90 days", lifetime: "Lifetime" };
  let periodKey;
  function validDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
    const date = new Date(value + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  function readPeriod(id, fallback) {
    if (!periodKey) return fallback;
    try {
      const saved = JSON.parse(localStorage.getItem(periodKey + id));
      if (typeof saved?.period !== "string") return fallback;
      const { period, from, to } = saved;
      if (id === "india-period") return ["1", "7", "30", "90", "0"].includes(period) ? period : fallback;
      if (Object.hasOwn(standardPeriods, period)) return period;
      if (period === "custom" && (id === "overview-period" || id === "payment-period" || id === "analysis-period")
          && validDate(from) && validDate(to) && from <= to) {
        customRanges[id] = { from, to };
        return period;
      }
    } catch { /* Storage may be blocked or contain invalid JSON. */ }
    return fallback;
  }
  function rememberPeriod(id, period) {
    if (!periodKey) return;
    try {
      localStorage.setItem(periodKey + id, JSON.stringify(periodParams(id, period)));
    } catch { /* Keep the selection in memory when storage is unavailable. */ }
  }
  function periodSelect(value, id) {
    const options = { ...standardPeriods, custom: "Customize" };
    const range = customRanges[id];
    const edit = value === "custom" ? `<button type="button" class="button subtle" data-edit-range="${id}">Edit dates · ${escapeHtml(range.from)} – ${escapeHtml(range.to)}</button>` : "";
    return `<select class="select" id="${id}" aria-label="Date range">${Object.entries(options).map(([key, label]) => `<option value="${key}" ${value === key ? "selected" : ""}>${label}</option>`).join("")}</select>${edit}`;
  }
  function periodParams(id, period) {
    return { period, ...(period === "custom" ? customRanges[id] : {}) };
  }
  function applyPeriod(id, value) {
    rememberPeriod(id, value);
    if (id === "analysis-period") {
      state.analysisPeriod = value;
      return safeLoad(renderAnalysis);
    }
    if (id === "payment-period") {
      state.paymentPeriod = value;
      state.paymentPage = 1;
      safeLoad(renderPayments);
    } else {
      state.period = value;
      safeLoad(renderOverview);
    }
  }
  function editDates(id) {
    const dialog = $("#range-dialog");
    const form = $("#range-form");
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const { from, to } = form.elements;
    from.value = customRanges[id]?.from || today;
    to.value = customRanges[id]?.to || today;
    to.setCustomValidity("");
    to.oninput = from.oninput = () => to.setCustomValidity("");
    form.onsubmit = event => {
      event.preventDefault();
      if (from.valueAsNumber > to.valueAsNumber) {
        to.setCustomValidity("End date must be on or after start date.");
        return to.reportValidity();
      }
      customRanges[id] = { from: from.value, to: to.value };
      dialog.close();
      applyPeriod(id, "custom");
    };
    dialog.showModal();
  }
  $("#range-cancel").onclick = () => $("#range-dialog").close();
  document.addEventListener("click", event => {
    const button = event.target.closest("[data-edit-range]");
    if (button) editDates(button.dataset.editRange);
  });
  function pageHead(title, description, controls = "") {
    return `<div class="page-head"><div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div><div class="controls">${controls}</div></div>`;
  }
  function kpi(label, value, foot, icon = "•", accent = false) {
    return `<article class="kpi"><div class="kpi-label">${escapeHtml(label)}<span class="kpi-icon">${escapeHtml(icon)}</span></div><div class="kpi-value ${accent ? "accent" : ""}">${escapeHtml(value)}</div><div class="kpi-foot">${escapeHtml(foot)}</div></article>`;
  }
  function metricSkeleton(wide = false) {
    return `<article class="kpi skeleton-kpi${wide ? " skeleton-kpi-wide" : ""}" aria-hidden="true"><div class="skeleton-line skeleton-label"></div><span class="skeleton-shape skeleton-icon"></span><div class="skeleton-line skeleton-value"></div><div class="skeleton-line skeleton-caption"></div></article>`;
  }
  function tableSkeleton(columns = 6, rows = 5) {
    const columnCount = Math.max(2, Math.min(8, columns));
    return `<div class="skeleton-table columns-${columnCount}" aria-hidden="true"><div class="skeleton-table-head">${Array.from({ length: columnCount }, () => `<span class="skeleton-shape"></span>`).join("")}</div>${Array.from({ length: rows }, () => `<div class="skeleton-table-row">${Array.from({ length: columnCount }, () => `<span class="skeleton-shape"></span>`).join("")}</div>`).join("")}</div>`;
  }
  function overviewSkeleton() {
    return `<div class="admin-skeleton" role="status" aria-label="Loading overview" aria-busy="true"><div class="kpis">${Array.from({ length: 4 }, () => metricSkeleton()).join("")}</div><div class="split-kpis">${Array.from({ length: 2 }, () => metricSkeleton(true)).join("")}</div><div class="kpis">${Array.from({ length: 4 }, () => metricSkeleton()).join("")}</div><section class="panel skeleton-info"><div class="panel-head"><div class="skeleton-line skeleton-label"></div></div><div class="skeleton-line skeleton-info-line"></div></section></div>`;
  }
  function paymentTotalKpi(label, total, count, statusLabel, periodLabel, variant) {
    return `<article class="kpi settlement-kpi ${variant}"><div class="kpi-label"><span>${escapeHtml(label)}</span><span class="period-badge">${escapeHtml(periodLabel)}</span></div><div class="kpi-value">${escapeHtml(total)}</div><div class="kpi-foot"><strong>${escapeHtml(count.toLocaleString("en-IN"))} ${escapeHtml(statusLabel)}</strong></div></article>`;
  }
  function showMessage(message, kind = "error") {
    const node = $("#global-message");
    node.textContent = message;
    node.className = "global-message" + (kind === "success" ? " success-message" : "");
    node.hidden = false;
    window.clearTimeout(showMessage.timer);
    showMessage.timer = window.setTimeout(() => { node.hidden = true; }, 7000);
  }
  let sessionVersion = 0;
  async function api(path, options = {}) {
    const version = sessionVersion;
    const method = (options.method || "GET").toUpperCase();
    const headers = { Accept: "application/json", ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(method !== "GET" && method !== "HEAD" ? { "X-Gyro-Request": "1" } : {}) };
    const response = await fetch("/gyro/api/admin" + path, {
      method, credentials: "same-origin", headers, redirect: "error",
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
    });
    if (version !== sessionVersion) throw new Error("Admin session changed.");
    if (response.status === 401) {
      if (path !== "/session") showLogin("expired");
      throw new Error("Admin session expired. Sign in again.");
    }
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (version !== sessionVersion) throw new Error("Admin session changed.");
    if (response.status === 403 && data.code === "ADMIN_ACCESS_REQUIRED") showLogin("not-authorized");
    if (!response.ok) throw new Error(data.error || "The request could not be completed.");
    return data;
  }
  const notificationTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });
  function updateNotificationBadge() {
    const count = notificationInbox.unreadCount;
    const badge = $("#admin-notification-count");
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.hidden = count < 1;
    $("#admin-notification-bell").setAttribute("aria-label", count ? `Notifications, ${count} unread` : "Notifications");
    $("#admin-notification-summary").textContent = count ? `${count} unread update${count === 1 ? "" : "s"}` : "You’re all caught up";
    $("#admin-notification-mark-all").disabled = count === 0;
  }
  function renderNotifications() {
    const list = $("#admin-notification-list");
    list.setAttribute("aria-busy", "false");
    const visible = notificationInbox.filter === "unread" ? notificationInbox.items.filter(item => !item.isRead) : notificationInbox.items;
    if (!visible.length) {
      list.replaceChildren(Object.assign(document.createElement("p"), { className: "notification-empty", textContent: notificationInbox.filter === "unread" ? "No unread notifications." : "No notifications yet." }));
    } else {
      list.replaceChildren(...visible.map(item => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "notification-item" + (item.isRead ? "" : " is-unread");
        button.dataset.adminNotificationId = item.id;
        button.dataset.adminNotificationTarget = ["payments", "overview"].includes(item.target) ? item.target : "overview";
        button.setAttribute("role", "listitem");
        const icon = item.type.includes("payment") ? "₹" : item.type.includes("entry") ? "✓" : "★";
        const iconClass = item.type.includes("reviewed") ? "notification-mark--success" : item.type.includes("entry") ? "notification-mark--event" : "";
        const mark = Object.assign(document.createElement("span"), { className: `notification-mark ${iconClass}`, textContent: icon });
        mark.setAttribute("aria-hidden", "true");
        const copy = Object.assign(document.createElement("span"), { className: "notification-copy" });
        copy.append(Object.assign(document.createElement("strong"), { textContent: item.title }), Object.assign(document.createElement("span"), { textContent: item.body }));
        const time = Object.assign(document.createElement("time"), { textContent: notificationTime.format(new Date(item.createdAt)) });
        time.dateTime = item.createdAt;
        copy.append(time);
        const dot = Object.assign(document.createElement("span"), { className: "notification-unread-dot" });
        dot.setAttribute("aria-hidden", "true");
        dot.hidden = item.isRead;
        button.append(mark, copy, dot);
        return button;
      }));
    }
    document.querySelectorAll("[data-admin-notification-filter]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.adminNotificationFilter === notificationInbox.filter)));
  }
  function renderAdminNotificationSkeleton() {
    const list = $("#admin-notification-list");
    list.setAttribute("aria-busy", "true");
    list.replaceChildren(...Array.from({ length: 3 }, () => {
      const row = document.createElement("div"); row.className = "notification-skeleton"; row.setAttribute("aria-hidden", "true");
      const mark = document.createElement("span"); mark.className = "notification-skeleton-mark";
      const copy = document.createElement("span"); copy.className = "notification-skeleton-copy";
      copy.append(document.createElement("i"), document.createElement("i"), document.createElement("i")); row.append(mark, copy); return row;
    }));
  }
  async function refreshNotifications({ page = 1, append = false, countOnly = false } = {}) {
    if (!state.adminRole) return;
    if (notificationInbox.loading) {
      notificationInbox.pendingRefresh = { page, append, countOnly };
      return;
    }
    notificationInbox.loading = true;
    if (!countOnly && !append && notificationInbox.items.length === 0) renderAdminNotificationSkeleton();
    try {
      const unread = !countOnly && notificationInbox.filter === "unread" ? "&unread=1" : "";
      const result = await api(`/notifications?limit=30&page=${countOnly ? 1 : page}${unread}`);
      notificationInbox.unreadCount = result.unreadCount;
      if (!countOnly) {
        notificationInbox.items = append ? notificationInbox.items.concat(result.items) : result.items;
        notificationInbox.page = page;
        notificationInbox.hasMore = result.hasMore;
        renderNotifications();
      }
      lastNotificationRefreshAt = Date.now();
      updateNotificationBadge();
    } catch (error) {
      if (!countOnly) {
        const list = $("#admin-notification-list");
        list.setAttribute("aria-busy", "false");
        list.replaceChildren(Object.assign(document.createElement("p"), { className: "notification-empty", textContent: error.message || "Notifications could not be loaded." }));
      }
    } finally {
      notificationInbox.loading = false;
      const pending = notificationInbox.pendingRefresh;
      notificationInbox.pendingRefresh = null;
      if (pending) queueMicrotask(() => void refreshNotifications(pending));
    }
  }
  async function safeLoad(work) {
    try { await work(); }
    catch (error) { if (!$("#login-panel").hidden) return; showMessage(error.message || "The request could not be completed."); }
  }
  const webAdminViews = new Set(["overview", "analysis", "analytics", "profit", "players", "roster", "security", "audit"]);
  function setView(name) {
    if (!views[name]) return;
    if (state.adminRole === "web_admin" && !webAdminViews.has(name)) return;
    state.view = name;
    document.querySelectorAll(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.view === name));
    $("#crumb").textContent = viewTitles[name];
    safeLoad(views[name]);
    $("#view-root").focus({ preventScroll: true });
  }
  function showLogin(status = "") {
    sessionVersion++;
    state.adminRole = null;
    state.action = null;
    state.campaignRecipients.clear();
    state.campaignSearchResults = [];
    state.campaignSearchSequence++;
    clearTimeout(state.campaignSearchTimer);
    notificationInbox.items = [];
    notificationInbox.pendingRefresh = null;
    notificationInbox.open = false;
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
    for (const id of ["#admin-name", "#player-title", "#player-details", "#dialog-copy", "#admin-notification-list", "#view-root"]) {
      $(id).replaceChildren();
    }
    $("#action-form").reset();
    $("#admin-app").hidden = true;
    $("#login-panel").hidden = false;
    const text = {
      expired: "Your admin session has expired. Please sign in again.",
      "not-owner": "This Discord account is not the current owner of Gyro’s configured server.",
      "not-authorized": "This Discord account needs the server owner account or the Web Admin role to sign in.",
      unavailable: "The server owner could not be verified. Check the bot connection and try again.",
      membership: "This Discord account could not be verified as a member of the configured server.",
      cancelled: "Discord sign-in was cancelled.",
      busy: "Discord is limiting sign-ins. Please wait a few minutes before retrying.",
      success: "Admin session unavailable. Check cookies and try again.",
      failed: "Discord sign-in did not complete. Please try again."
    }[status];
    const notice = $("#login-message");
    const retry = Number(new URLSearchParams(window.location.search).get("retry"));
    if (status === "busy" && retry > 0 && retry <= 86400) {
      notice.textContent = "Discord is limiting sign-ins. Try again after " + new Date(Date.now() + retry * 1000).toLocaleTimeString() + ".";
      notice.hidden = false;
    }
    else if (text) { notice.textContent = text; notice.hidden = false; }
    else { notice.textContent = ""; notice.hidden = true; }
    const url = new URL(window.location.href);
    url.searchParams.delete("login");
    url.searchParams.delete("retry");
    history.replaceState({}, "", url.pathname + url.hash);
  }
  function statusPill(status) {
    const className = status === "approved" || status === "paid" || status === "closed" ? "green" : status === "rejected" ? "red" : status === "review" || status === "ongoing" ? "blue" : "";
    const label = { open: "Upcoming", ongoing: "Ongoing", closed: "Closed" }[status] || status || "unknown";
    return `<span class="pill ${className}">${escapeHtml(label)}</span>`;
  }

  function renderSalary() {
    if (state.adminRole !== "owner") return;
    const root = document.createElement("div");
    $("#view-root").replaceChildren(root);
    return window.renderSalary({ root, api, esc: escapeHtml, openAnalysis: () => {
      state.analysisPeriod = "lifetime";
      setView("analysis");
    } });
  }
  function renderAnalysis() {
    const id = "analysis-period";
    const root = $("#view-root");
    root.innerHTML = pageHead("Profit Analysis", "Reporting from 17 Dec 2026 onward · IST", periodSelect(state.analysisPeriod, id)) +
      '<div id="analysis-report"></div>';
    return window.showProfitAnalysis($("#analysis-report"), api, escapeHtml, periodParams(id, state.analysisPeriod));
  }

  function profitSkeleton() {
    const line = width => `<span class="skeleton-line" style="width:${width}%"></span>`;
    const tile = `<div class="tile"><div>${line(42)}</div><strong>${line(55)}</strong><div>${line(64)}</div></div>`;
    const row = `<div class="line"><div>${line(65)}<small>${line(80)}</small></div>
      ${[55,35,38,32].map(width => `<div>${line(width)}</div>`).join("")}</div>`;
    return `<div class="profit-loading" role="status" aria-label="Loading match profit">
      <div class="cards">${tile.repeat(4)}</div>
      <div class="box"><div class="row"><h2>Entry fee breakdown</h2>${line(16)}</div>
        <div class="bar skeleton-shape"></div><div class="key">${line(20)}${line(15)}</div></div>
      <div class="box"><h2>Match details</h2>
        <div class="line head"><span>Tournament</span><span>Players</span><span>Entry fees</span><span>Winnings</span><span>Profit</span></div>
        ${row.repeat(5)}</div></div>`;
  }

  function renderAnalytics() {
    return window.showIndia($("#view-root"), api, state.analyticsDays, days => {
      state.analyticsDays = days;
      rememberPeriod("india-period", days);
    });
  }

  function renderProfit() {
    const root = $("#view-root");
    root.innerHTML = `<section class="profit-view"><div class="report"><div class="row"><div><h1>Match profit</h1><p>Entry fees collected minus winnings credited · From 17 Dec 2026 onward · IST</p></div><div id="periods" role="group" aria-label="Reporting period in IST"></div></div>

      <div id="results" aria-live="polite"></div>
      <footer>Reported by finish or cancellation date (IST). Entry fees include bonus funds and fees retained on cancellation. Cancelled matches do not add players or matches to the count. Winnings are wallet credits. Deposits, withdrawals and operating costs are excluded.</footer>
    </div></section>`;
    const output = $("#results");
    const periods = $("#periods");
    let request = 0;
    for (const [period, label] of Object.entries({today:"Today", last7:"7 days", last30:"30 days", last90:"90 days", lifetime:"Lifetime"})) {
      const button = document.createElement("button");
      button.textContent = label;
      button.dataset.period = period;
      button.onclick = () => {
        state.profitPeriod = period;
        rememberPeriod("profit-period", period);
        return load(period);
      };
      periods.append(button);
    }
    async function load(period) {
      const token = ++request;
      for (const btn of periods.children) btn.setAttribute("aria-pressed", btn.dataset.period === period);
      output.innerHTML = profitSkeleton();
      let matches;
      try {
        ({ matches } = await api("/match-profit?period=" + period));
      } catch (error) {
        if (token === request) output.textContent = "Could not load match profit. Select a period to retry.";
        return;
      }
      if (token !== request || !output.isConnected) return;
      if (!matches.length) {
        output.innerHTML = '<p class="box">No completed matches in this period.</p>';
        return;
      }
      const rs = n => (n < 0 ? "−" : "") + "₹" + Math.abs(n).toLocaleString("en-IN");
      const color = n => n < 0 ? "red" : "green";
      let players = 0, fees = 0, paid = 0;
      const matchCount = matches.filter(m => !m.cancelled).length;
      const detail = matches.map(({name, completedAt, bookings, players: count, fees: income, paid: win, cancelled}) => {
        const date = new Date(completedAt).toLocaleDateString("en-GB", {day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kolkata"});
        fees += income;
        if (cancelled) {
          const retained = income ? rs(income) : "—";
          return `<div class="line"><b>${escapeHtml(name)}<small>${date} · Tournament cancelled${income ? " · Fees retained" : ""}</small></b>
            <span>—</span><b data-label="Entry fees">${retained}</b><b data-label="Winnings">—</b>
            <b data-label="Profit" class="${income ? "green" : ""}">${retained}</b></div>`;
        }
        players += count;
        paid += win;
        return `<div class="line"><b>${escapeHtml(name)}<small>${date} · ${bookings} bookings</small></b>
          <span>${count} players</span><b data-label="Entry fees">${rs(income)}</b>
          <b data-label="Winnings" class="gold">${rs(win)}</b>
          <b data-label="Profit" class="${color(income-win)}">${rs(income-win)}</b></div>`;
      }).join("");
      const profit = fees - paid;
      const percent = amount => fees ? (100 * amount / fees).toLocaleString("en-IN", {maximumFractionDigits: 2}) + "%" : "";
      const share = amount => fees ? " · " + percent(amount) : "";
      const cards = [
        ["Players", players, matchCount === 1 ? "1 match" : matchCount + " matches"],
        ["Entry fees", rs(fees), "Collected"],
        ["Winnings", rs(paid), "Credited to wallets"],
        [profit < 0 ? "Match loss" : "Match profit", rs(profit), fees ? percent(profit) + " margin" : "No entry fees"]
      ];
      output.innerHTML = `<div class="cards">${cards.map(([label,value,note],i) =>
        `<div class="tile">${label}<strong class="${i===3 ? color(profit) : ""}">${value}</strong>${note}</div>`).join("")}</div>
        <div class="box"><div class="row"><h2>Entry fee breakdown</h2>
        <b><span class="red">${rs(fees)}</span> − ${rs(paid)} = <span class="${color(profit)}">${rs(profit)}</span></b></div>
        ${fees ? `<svg class="bar" width="100%" aria-hidden="true">
          <rect width="100%" height="100%" fill="#53e4af"/>
          <rect width="${Math.min(100,100*paid/fees)}%" height="100%" fill="#ff686f"/>
        </svg>` : ""}
        <div class="key"><span class="red">● Winnings ${rs(paid)}${share(paid)}</span>
        <span class="${color(profit)}">● ${profit<0?"Loss":"Profit"} <b>${rs(Math.abs(profit))}${share(Math.abs(profit))}</b></span></div></div>
        <div class="box"><h2>Match details</h2><div class="line head"><span>Tournament</span><span>Players</span><span>Entry fees</span><span>Winnings</span><span>Profit</span></div>${detail}</div>`;
    }
    return load(state.profitPeriod);
  }

  async function renderOverview() {
    const root = $("#view-root");
    root.innerHTML = pageHead("Overview", "Live Gyro accounts and wallet activity.", periodSelect(state.period, "overview-period")) + `<div id="overview-content">${overviewSkeleton()}</div>`;
    const target = $("#overview-content");
    const data = await api("/overview?" + new URLSearchParams(periodParams("overview-period", state.period)));
    if (!target.isConnected) return;
    target.innerHTML = `
      <div class="kpis">
        ${kpi("Players", data.playersTotal.toLocaleString("en-IN"), `${data.joined} joined in this range`, "P")}
        ${kpi("Verified email", data.verifiedEmails.toLocaleString("en-IN"), "Gyro accounts", "✓")}
        ${kpi("Waiting deposits", data.waitingDeposits, "Need payment review", "↓", true)}
        ${kpi("Waiting withdrawals", data.waitingWithdrawals, "Need payout review", "↑", true)}
      </div>
      <div class="split-kpis">
        ${kpi("Deposits received", currency(data.depositsReceived.amount), `${data.depositsReceived.count} approved · selected range`, "↓", true)}
        ${kpi("Withdrawals paid", currency(data.withdrawalsPaid.amount), `${data.withdrawalsPaid.count} marked paid · selected range`, "↑", true)}
      </div>
      <div class="kpis">
        ${kpi("Duplicate UTRs", data.duplicateReferences, "Matching deposit references", "!")}
        ${kpi("Reviewed today", data.reviewedToday, "Payment decisions", "✓")}
        ${kpi("Joined in range", data.joined, "Gyro account creation dates", "+")}
        ${kpi("Date range", state.period === "custom" ? "Custom" : data.periodLabel, state.period === "custom" ? data.periodLabel + " · IST" : "India Standard Time", "◷")}
      </div>
      ${kpi("Website visitors · " + data.periodLabel, data.visitors?.total ?? "—", "Sum of daily unique browsers on the download page · IST", "◎", true)}
      <section class="panel"><div class="panel-head"><div><div class="panel-title">What this dashboard records</div><div class="panel-sub">Only data present in Gyro’s server records is shown.</div></div></div>
        <div class="small-note"><strong>IP privacy:</strong> Gyro keeps only each player’s latest sign-in IP and replaces it on their next sign-in. Existing players’ IPs appear after they sign in again. Discord-only users may not have app email or mobile details. Websites cannot read a device MAC address.</div>
      </section>`;
  }

  function renderCampaignPlayerResults() {
    const root = $("#campaign-player-results");
    if (!root) return;
    if (!state.campaignSearchQuery) {
      root.innerHTML = `<div class="campaign-picker-empty">Type a player name, username, or handle to search.</div>`;
      return;
    }
    if (state.campaignSearchLoading) {
      root.innerHTML = `<div class="campaign-picker-empty">Searching players…</div>`;
      return;
    }
    const matches = state.campaignSearchResults;
    const available = matches.filter(player => !state.campaignRecipients.has(String(player.id)));
    if (!matches.length) {
      root.innerHTML = `<div class="campaign-picker-empty">No matching Gyro accounts.</div>`;
      return;
    }
    if (!available.length) {
      root.innerHTML = `<div class="campaign-picker-empty">These players are already selected.</div>`;
      return;
    }
    root.innerHTML = available.map(player => {
      const name = player.name || player.username || "Gyro player";
      const handle = player.handle || player.username || "";
      const username = player.username && player.username !== handle ? player.username : "";
      const detail = [handle ? "@" + handle : "", username ? "username: " + username : ""].filter(Boolean).join(" · ");
      return `<button class="campaign-player-option" type="button" role="option" aria-selected="false" data-campaign-player-add="${escapeHtml(player.id)}" ${state.campaignRecipients.size >= 100 ? "disabled" : ""}><span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(detail)}</small></span><span class="campaign-player-add-label">Add</span></button>`;
    }).join("");
  }

  function renderCampaignRecipientPicker() {
    const picker = $("#campaign-recipient-picker");
    if (!picker) return;
    const tournament = state.campaignAudience === "tournament";
    $("#campaign-tournament").hidden = !tournament;
    const idInput = $("#campaign-tournament input");
    idInput.disabled = !tournament;
    idInput.required = tournament;
    picker.hidden = state.campaignAudience !== "selected";
    const recipients = [...state.campaignRecipients.values()];
    const chips = $("#campaign-recipient-chips");
    if (chips) chips.innerHTML = recipients.map(player => {
      const name = player.name || player.username || "Gyro player";
      const handle = player.handle || player.username || "";
      return `<span class="campaign-recipient-chip"><span>${escapeHtml(name)}${handle ? ` · @${escapeHtml(handle)}` : ""}</span><button type="button" data-campaign-recipient-remove="${escapeHtml(player.id)}" aria-label="Remove ${escapeHtml(name)}">×</button></span>`;
    }).join("");
    const count = $("#campaign-recipient-count");
    if (count) count.textContent = recipients.length + " / 100 selected";
    const submit = $("#campaign-notify-submit");
    if (submit) {
      submit.textContent = state.campaignAudience === "all"
        ? "Send to all players"
        : tournament ? "Send to tournament players"
        : "Send to " + recipients.length + " selected player" + (recipients.length === 1 ? "" : "s");
      submit.disabled = state.campaignAudience === "selected" && recipients.length === 0;
    }
    renderCampaignPlayerResults();
  }

  function scheduleCampaignPlayerSearch(value, delay = 250) {
    if (state.campaignSearchTimer) window.clearTimeout(state.campaignSearchTimer);
    state.campaignSearchSequence += 1;
    const sequence = state.campaignSearchSequence;
    const query = String(value || "").trim().slice(0, 80);
    state.campaignSearchQuery = query;
    state.campaignSearchResults = [];
    state.campaignSearchLoading = Boolean(query);
    renderCampaignPlayerResults();
    if (!query) return;
    state.campaignSearchTimer = window.setTimeout(async () => {
      try {
        const result = await api("/campaigns/players?q=" + encodeURIComponent(query));
        if (sequence !== state.campaignSearchSequence) return;
        state.campaignSearchResults = result.players || [];
      } catch (error) {
        if (sequence === state.campaignSearchSequence && $("#login-panel").hidden) {
          showMessage(error.message || "Players could not be searched.");
        }
      } finally {
        if (sequence === state.campaignSearchSequence) {
          state.campaignSearchLoading = false;
          state.campaignSearchTimer = null;
          renderCampaignPlayerResults();
        }
      }
    }, delay);
  }

  function addCampaignRecipient(id) {
    const player = state.campaignSearchResults.find(item => String(item.id) === String(id));
    if (!player || state.campaignRecipients.has(String(player.id))) return;
    if (state.campaignRecipients.size >= 100) {
      showMessage("Select up to 100 players per notification.");
      return;
    }
    state.campaignRecipients.set(String(player.id), player);
    renderCampaignRecipientPicker();
  }

  function setupDeduction() {
    const lookup = $("#deduct-lookup"), form = $("#deduct-form");
    const phone = lookup.elements.phone, find = lookup.querySelector("button");
    const amount = form.elements.amount, reason = form.elements.reason;
    const preview = form.querySelector("output"), confirm = form.querySelector('[type="button"]');
    const review = form.querySelector('[type="submit"]'), status = $("#deduct-status");
    const endpoint = "/campaigns/wallet-deduction";
    let snapshot, pending;
    function resetPreview() {
      pending = null;
      preview.textContent = "";
      confirm.hidden = true;
      review.hidden = false;
    }
    function clear() {
      snapshot = null;
      form.hidden = true;
      form.reset();
      status.textContent = "";
      resetPreview();
    }
    phone.oninput = clear;
    lookup.onsubmit = async event => {
      event.preventDefault();
      if (find.disabled) return;
      clear();
      find.disabled = phone.disabled = true;
      try {
        const result = await api(endpoint+"/lookup",{method:"POST",body:{phone:phone.value}});
        if (!form.isConnected) return;
        snapshot = {...result, number:phone.value};
        status.textContent = result.name+" · "+result.phone+" · Total "+currency(result.total)+
          " (Bonus "+currency(result.bonus)+" · Locked "+currency(result.locked)+" · Withdrawable "+currency(result.cash)+")";
        if (result.total === 0) {
          status.textContent += " · Nothing to deduct.";
          return;
        }
        form.hidden = false;
        amount.max = String(result.total);
        amount.focus();
      } catch (error) { showMessage(error.message); }
      finally { find.disabled = phone.disabled = false; }
    };
    form.oninput = resetPreview;
    form.onsubmit = event => {
      event.preventDefault();
      if (!snapshot || snapshot.number !== phone.value || confirm.disabled) return;
      const value = amount.valueAsNumber;
      if (!Number.isSafeInteger(value) || value < 1 || value > snapshot.total || reason.value.trim().length < 3)
        return showMessage("Enter a valid amount and a reason of at least 3 characters.");
      const bonus = Math.min(value,snapshot.bonus);
      const locked = Math.min(value-bonus,snapshot.locked);
      const {number,nonce,token,expires} = snapshot;
      pending = {phone:number,nonce,token,expires,amount:value,reason:reason.value.trim(),confirmed:true};
      preview.textContent = "Deduct "+currency(value)+" from "+snapshot.name+"? Bonus "+currency(bonus)+
        " · Locked "+currency(locked)+" · Withdrawable "+currency(value-bonus-locked)+
        " · Remaining "+currency(snapshot.total-value)+" · History label: Cut Staff";
      review.hidden = true;
      confirm.hidden = false;
      confirm.textContent = "Confirm deduction of "+currency(value);
    };
    confirm.onclick = async () => {
      if (!pending || confirm.disabled || pending.phone !== phone.value ||
          pending.amount !== amount.valueAsNumber || pending.reason !== reason.value.trim()) return;
      confirm.disabled = find.disabled = phone.disabled = amount.disabled = reason.disabled = true;
      try {
        const result = await api(endpoint,{method:"POST",body:pending});
        clear();
        lookup.reset();
        status.textContent = "Deducted "+currency(result.amount)+" · Remaining "+currency(result.remaining);
      } catch (error) {
        clear();
        showMessage(error.message+" Check wallet history before retrying.");
      } finally {
        confirm.disabled = find.disabled = phone.disabled = amount.disabled = reason.disabled = false;
      }
    };
  }


  async function renderCampaigns() {
    const root = $("#view-root");
    const deductActive = state.campaignTab === "deduct";
    const closeActive = state.campaignTab === "close";
    const selectiveActive = state.campaignTab === "selective";
    const codesActive = state.campaignTab === "codes", bonusActive = state.campaignTab === "bonus";
    const notifyActive = state.campaignTab === "notify";
    root.innerHTML = pageHead("Campaigns", "Manage notifications, rewards, tournament cancellations and refunds.") + `
      <div class="campaign-tabs" role="tablist" aria-label="Campaign tools">
        <button class="campaign-tab ${notifyActive ? "active" : ""}" type="button" role="tab" aria-selected="${notifyActive}" data-campaign-tab="notify">Send notification</button>
        <button class="campaign-tab ${codesActive ? "active" : ""}" type="button" role="tab" aria-selected="${codesActive}" data-campaign-tab="codes">Redeem codes</button>
        <button class="campaign-tab ${bonusActive ? "active" : ""}" type="button" role="tab" aria-selected="${bonusActive}" data-campaign-tab="bonus">Tournament Bonus</button>
        <button class="campaign-tab ${closeActive ? "active" : ""}" type="button" role="tab" aria-selected="${closeActive}" data-campaign-tab="close">Tournament Close</button>
        <button class="campaign-tab ${selectiveActive ? "active" : ""}" type="button" role="tab" aria-selected="${selectiveActive}" data-campaign-tab="selective">Selective Refund</button>
        <button class="campaign-tab ${deductActive ? "active" : ""}" type="button" role="tab" aria-selected="${deductActive}" data-campaign-tab="deduct">Wallet Deduction</button>
      </div>
      <section class="panel campaign-panel" ${deductActive ? "" : "hidden"}>
        <div class="panel-head"><div><div class="panel-title">Wallet Deduction</div>
          <div class="panel-sub">Only the owner can deduct funds. Players see “Cut Staff” in wallet history.</div></div></div>
        <form id="deduct-lookup" class="campaign-form campaign-code-form">
          <label class="field">Registered mobile number<input name="phone" type="tel" required maxlength="24" placeholder="Number with country code" autocomplete="off"></label>
          <button class="button primary">Find wallet</button>
          <output id="deduct-status" aria-live="polite"></output>
        </form>
        <form id="deduct-form" class="campaign-form campaign-code-form" hidden>
          <label class="field">Amount to deduct (₹)<input type="number" name="amount" required min="1" step="1"></label>
          <label class="field">Reason for audit log<input name="reason" minlength="3" maxlength="200" required></label>
          <button class="button primary" type="submit">Preview deduction</button>
          <output aria-live="polite"></output>
          <button class="button danger" type="button" hidden>Confirm deduction</button>
        </form>
      </section>
      <div class="panel campaign-panel" ${closeActive ? "" : "hidden"}>
        <div class="panel-head"><div><div class="panel-title">Tournament Close</div>
          <div class="panel-sub">Refund all paid entries as locked tournament credit. To choose who gets a refund, use Selective Refund.</div></div></div>
        <form id="close-form" class="campaign-form campaign-code-form">
          <label class="field">Tournament ID<input name="tournamentId" required maxlength="64" placeholder="Paste tournament ID"></label>
          <button class="button primary" type="submit">Preview refunds</button>
          <output aria-live="polite"></output>
          <button class="button primary" type="button" hidden>Confirm cancellation</button>
        </form>
      </div>
      <section id="selective-refund" ${selectiveActive ? "" : "hidden"}></section>
      <div class="panel campaign-panel" ${bonusActive ? "" : "hidden"}>
        <div class="panel-head"><div><div class="panel-title">Tournament Bonus</div>
          <div class="panel-sub">Each approved player gets one locked bonus per tournament. Players can spend it on entry fees only. Pending and rejected entries are excluded.</div></div></div>
        <form id="bonus-form" class="campaign-form campaign-code-form">
          <label class="field">Tournament ID<input name="tournamentId" required maxlength="64" placeholder="Paste tournament ID"></label>
          <label class="field">Bonus per player (&#8377;)<input type="number" name="amount" min="1" max="10000" required placeholder="10"></label>
          <button class="button primary" type="submit">Preview bonus</button>
          <output aria-live="polite"></output>
        </form>
      </div>
      <section class="panel campaign-panel" ${notifyActive ? "" : "hidden"}>
        <div class="panel-head"><div><div class="panel-title">Send a notification</div><div class="panel-sub">This message appears in players’ Gyro notification bell. Background push depends on their device permission.</div></div></div>
        <form id="campaign-notify-form" class="campaign-form">
          <label class="field">Notification title<input name="title" maxlength="100" required placeholder="Example: Weekend tournament is live"></label>
          <label class="field">Message<textarea name="body" rows="4" maxlength="240" required placeholder="Write the update. Emojis are supported."></textarea><span class="field-hint">Up to 240 characters. Shown in the app inbox and push alert.</span></label>
          <fieldset class="campaign-audience"><legend>Send to</legend>
            <label class="campaign-audience-choice"><input type="radio" name="audience" value="all" checked><span>All players</span></label>
            <label class="campaign-audience-choice"><input type="radio" name="audience" value="selected"><span>Selected players</span></label>
            <label class="campaign-audience-choice"><input type="radio" name="audience" value="tournament"><span>Tournament ID</span></label>
          </fieldset>
          <div class="campaign-recipient-picker" id="campaign-tournament" hidden>
            <label class="field">Tournament ID<input name="tournamentId" maxlength="64" autocomplete="off" placeholder="Paste the ID used in Tournament Roster" disabled></label>
            <div class="campaign-picker-note">Only approved players in this tournament will receive the message.</div>
          </div>
          <div class="campaign-recipient-picker" id="campaign-recipient-picker" ${state.campaignAudience === "selected" ? "" : "hidden"}>
            <label class="field" for="campaign-player-search">Find players<input id="campaign-player-search" type="search" maxlength="80" autocomplete="off" aria-controls="campaign-player-results" aria-autocomplete="list" placeholder="Search by name, username, or handle"></label>
            <div class="campaign-picker-note">Select up to 100 Gyro accounts. Device pop-ups depend on each player’s notification settings.</div>
            <div class="campaign-player-results" id="campaign-player-results" role="listbox" aria-label="Matching Gyro players"><div class="campaign-picker-empty">Type a player name, username, or handle to search.</div></div>
            <div class="campaign-recipient-chips" id="campaign-recipient-chips" role="list" aria-label="Selected players"></div>
            <div class="campaign-recipient-count" id="campaign-recipient-count">0 / 100 selected</div>
          </div>
          <button class="button primary" id="campaign-notify-submit" type="submit">Send to all players</button>
        </form>
        <section class="panel campaign-history-panel">
          <div class="panel-head"><div><div class="panel-title">Sent notification history</div><div class="panel-sub">Remove a campaign message from player inboxes. Device notifications already delivered cannot be recalled.</div></div><button class="button small" type="button" id="campaign-notifications-refresh">Refresh</button></div>
          <div id="campaign-notifications-table" class="table-scroll"><div class="notification-history-skeleton" aria-hidden="true"><i></i><i></i><i></i></div></div>
        </section>
      </section>
      <section class="campaign-panel" ${codesActive ? "" : "hidden"}>
        <section class="panel">
          <div class="panel-head"><div><div class="panel-title">Create redeem code</div><div class="panel-sub">The reward goes into locked tournament bonus funds and can be used once per Gyro account.</div></div></div>
          <form id="campaign-code-form" class="campaign-form campaign-code-form">
            <label class="field">Code (optional)<input name="code" maxlength="24" minlength="4" pattern="[A-Za-z0-9]{4,24}" autocomplete="off" placeholder="Leave blank to generate one"></label>
            <label class="field">Bonus amount (₹)<input name="bonusAmount" type="number" min="1" max="10000" step="1" required value="5"></label>
            <label class="field">Total uses<input name="maxUses" type="number" min="1" max="1000000" step="1" placeholder="Unlimited"></label>
            <label class="field">Expiry (optional)<input name="expiresAt" type="datetime-local"></label>
            <button class="button primary" type="submit">Create redeem code</button>
          </form>
        </section>
        <section class="panel">
          <div class="panel-head"><div><div class="panel-title">Redeem codes</div><div class="panel-sub">Players can redeem each code once. You can disable a code at any time.</div></div><button class="button small" type="button" id="campaign-refresh">Refresh</button></div>
          <div id="campaign-codes-table" class="table-scroll"><div class="empty">Loading codes…</div></div>
        </section>
      </section>`;
    if (deductActive) return setupDeduction();
    if (selectiveActive) return window.setupSelectiveRefund($("#selective-refund"), api, escapeHtml);
    if (closeActive) {
      const form = $("#close-form"), output = form.querySelector("output");
      const [preview, confirm] = form.querySelectorAll("button");
      const input = form.elements.tournamentId;
      let confirmation;
      form.oninput = () => {
        confirmation = undefined;
        confirm.hidden = true;
        output.replaceChildren();
      };
      async function submit(token) {
        if (preview.disabled) return;
        input.disabled = preview.disabled = confirm.disabled = true;
        const body = { tournamentId: input.value.trim(), confirmation: token };
        form.oninput();
        output.textContent = token ? "Cancelling…" : "Checking entries…";
        try {
          const result = await api("/campaigns/tournament-close", { method: "POST", body });
          confirmation = result.confirmation;
          output.textContent = (confirmation ? "Review " : "Tournament cancelled · ") + result.name +
            " · " + result.count + " refunds · " + currency(result.total) + " locked · ₹0 withdrawable";
          for (const refund of result.refunds) {
            const line = document.createElement("div");
            line.textContent = refund.name + " · " + currency(refund.amount);
            output.append(line);
          }
          confirm.hidden = !confirmation;
          confirm.textContent = "Confirm cancellation & refund " + currency(result.total);
        } catch (error) {
          output.textContent = error.message;
        } finally {
          input.disabled = preview.disabled = confirm.disabled = false;
        }
      }
      form.onsubmit = event => { event.preventDefault(); return submit(); };
      confirm.onclick = () => { if (confirmation) return submit(confirmation); };
      return;
    }
    if (bonusActive) {
      const form = $("#bonus-form"), submit = form.querySelector("button"), output = form.querySelector("output");
      let confirmation;
      form.oninput = () => {
        confirmation = undefined;
        submit.textContent = "Preview bonus";
        output.textContent = "";
      };
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        const body = { tournamentId: form.elements.tournamentId.value.trim(), amount: Number(form.elements.amount.value), confirmation };
        for (const field of form.elements) field.disabled = true;
        try {
          const result = await api("/campaigns/tournament-bonus", { method: "POST", body });
          confirmation = result.confirmation;
          output.textContent = (confirmation ? "Review " : "Credited ") + result.name + " · " + result.count + " players × " + currency(result.amount) + " = " + currency(result.total) + " · Already credited and skipped " + result.skipped;
          submit.textContent = confirmation ? "Confirm credit of " + currency(result.total) : "Preview bonus";
        } catch (error) {
          form.oninput();
          output.textContent = error.message;
        } finally {
          for (const field of form.elements) field.disabled = false;
        }
      };
      return;
    }
    const audienceFields = $("#campaign-notify-form")?.elements?.audience;
    if (audienceFields) audienceFields.value = state.campaignAudience;
    renderCampaignRecipientPicker();
    if (codesActive) await loadCampaignCodes();
    else await loadCampaignNotifications();
  }

  async function loadCampaignNotifications() {
    const root = $("#campaign-notifications-table");
    if (!root) return;
    root.innerHTML = `<div class="notification-history-skeleton" aria-hidden="true"><i></i><i></i><i></i></div>`;
    const data = await api("/campaigns/notifications");
    const notifications = data.notifications || [];
    if (!notifications.length) { root.innerHTML = `<div class="empty">No campaign notifications sent yet.</div>`; return; }
    root.innerHTML = `<table><thead><tr><th>Sent</th><th>Title and message</th><th>Action</th></tr></thead><tbody>${notifications.map(item => `<tr><td>${escapeHtml(date(item.createdAt))}</td><td><span class="campaign-history-audience">${item.audience === "selected" ? "Selected · " + escapeHtml(item.recipientCount) + " players" : "All players"}</span><strong>${escapeHtml(item.title)}</strong><div class="campaign-history-body">${escapeHtml(item.body)}</div></td><td><button class="button small danger" type="button" data-campaign-notification-delete="${escapeHtml(item.id)}">Delete</button></td></tr>`).join("")}</tbody></table>`;
  }

  async function loadCampaignCodes() {
    const root = $("#campaign-codes-table");
    if (!root) return;
    const data = await api("/campaigns/codes");
    const codes = data.codes || [];
    if (!codes.length) { root.innerHTML = `<div class="empty">No redeem codes yet.</div>`; return; }
    root.innerHTML = `<table><thead><tr><th>Code</th><th>Bonus</th><th>Uses</th><th>Expiry</th><th>Status</th><th>Action</th></tr></thead><tbody>${codes.map(code => {
      const expired = code.expiresAt && new Date(code.expiresAt) <= new Date();
      const exhausted = code.maxUses !== null && code.usedCount >= code.maxUses;
      const status = !code.enabled ? "Paused" : expired ? "Expired" : exhausted ? "Used up" : "Active";
      const pill = status === "Active" ? "green" : status === "Paused" ? "red" : "";
      return `<tr><td><code class="campaign-code">${escapeHtml(code.code)}</code></td><td>${escapeHtml(currency(code.bonusAmount))}</td><td>${escapeHtml(code.usedCount)} / ${escapeHtml(code.maxUses ?? "∞")}</td><td>${escapeHtml(code.expiresAt ? date(code.expiresAt) : "Never")}</td><td><span class="pill ${pill}">${status}</span></td><td>${code.enabled && !expired && !exhausted ? `<button class="button small danger" type="button" data-campaign-disable="${escapeHtml(code.id)}">Disable</button>` : "—"}</td></tr>`;
    }).join("")}</tbody></table>`;
  }

  async function refreshCampaignCodes(button) {
    if (button.disabled) return;
    const label = button.textContent;
    const root = $("#campaign-codes-table");
    button.disabled = true;
    button.textContent = "Refreshing…";
    root.setAttribute("aria-busy", "true");
    root.innerHTML = tableSkeleton(6, 3);
    try {
      await loadCampaignCodes();
      showMessage("Redeem codes refreshed.", "success");
    } catch (error) {
      root.innerHTML = `<div class="empty">${escapeHtml(error.message || "Redeem codes could not be refreshed.")}</div>`;
      throw error;
    } finally {
      root.setAttribute("aria-busy", "false");
      button.disabled = false;
      button.textContent = label;
    }
  }

  async function submitCampaignNotification(form) {
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const fields = new FormData(form);
      const payload = {
        title: fields.get("title"),
        body: fields.get("body"),
        audience: state.campaignAudience
      };
      if (state.campaignAudience === "selected") {
        payload.recipientIds = [...state.campaignRecipients.keys()];
        if (!payload.recipientIds.length) {
          showMessage("Select at least one player to send this notification.");
          return;
        }
      }
      if (state.campaignAudience === "tournament") {
        payload.tournamentId = fields.get("tournamentId").trim();
        if (!payload.tournamentId) return showMessage("Enter a tournament ID.", "error");
      }
      const result = await api("/campaigns/notify", { method: "POST", body: payload });
      if (result.partial) {
        const retryIds = new Set(result.retryRecipientIds || []);
        state.campaignRecipients = new Map([...state.campaignRecipients].filter(([id]) => retryIds.has(id)));
      }
      if (!result.partial || !state.campaignRecipients.size) {
        form.reset();
        state.campaignAudience = payload.audience === "tournament" ? "tournament" : "all";
        form.elements.audience.value = state.campaignAudience;
        if (payload.tournamentId) form.elements.tournamentId.value = payload.tournamentId;
        state.campaignRecipients.clear();
      }
      state.campaignSearchSequence += 1;
      if (state.campaignSearchTimer) window.clearTimeout(state.campaignSearchTimer);
      state.campaignSearchTimer = null;
      state.campaignSearchResults = [];
      state.campaignSearchQuery = "";
      state.campaignSearchLoading = false;
      const searchInput = $("#campaign-player-search");
      if (searchInput) searchInput.value = "";
      showMessage(result.message, result.partial ? "error" : "success");
      await loadCampaignNotifications();
    } finally {
      if (submit.isConnected) renderCampaignRecipientPicker();
      else submit.disabled = false;
    }
  }

  async function submitCampaignCode(form) {
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const payload = Object.fromEntries(new FormData(form));
      const result = await api("/campaigns/codes", { method: "POST", body: payload });
      form.reset();
      form.elements.bonusAmount.value = "5";
      showMessage(`${result.message} Code: ${result.code.code}`, "success");
      await loadCampaignCodes();
    } finally { submit.disabled = false; }
  }

  function teamRosterCards(tournament, players) {
    // The API sends each booking captain-first. Names can repeat and pending teams have no slots.
    const teams = [];
    for (const player of players) {
      if (player.isCaptain || !teams.length) teams.push([]);
      teams[teams.length - 1].push(player);
    }
    const format = tournament.bookingSize === 4 ? "Squad" : "Duo";
    return '<div class="roster-teams">' + teams.map(members => {
      const captain = members[0];
      const title = captain.name || captain.gameName || "Captain";
      return `<article class="roster-team">
        <header>
          <div class="roster-number">${format}<b>${captain.teamNumber ? String(captain.teamNumber).padStart(2, "0") : "—"}</b></div>
          <div><h3>${escapeHtml(title)}</h3>
            <div class="panel-sub">Captain${captain.phone ? " · " + escapeHtml(captain.phone) : ""} · ${members.length}/${tournament.bookingSize} players</div>
          </div>
          ${statusPill(captain.status)}
        </header>
        <table aria-label="${format} · ${escapeHtml(title)}">
          <thead><tr><th scope="col">Slot</th><th scope="col">Gaming name</th><th scope="col">Gaming UID</th></tr></thead>
          <tbody>${members.map(player => `<tr>
            <td>${player.slot ? "#" + player.slot : "—"}</td>
            <td>${escapeHtml(player.gameName || "Not recorded")}${player.isCaptain ? "<small>Captain</small>" : ""}</td>
            <td class="mono">${escapeHtml(player.gameUid || "Not recorded")}</td>
          </tr>`).join("")}</tbody>
        </table>
      </article>`;
    }).join("") + "</div>";
  }

  function individualRosterTable(players) {
    return `<div class="table-scroll"><table class="roster-table" aria-label="Tournament registrations">
      <thead><tr><th scope="col">Real name</th><th scope="col">Mobile number</th><th scope="col">Gaming name</th><th scope="col">Gaming UID</th><th scope="col">Registration</th></tr></thead>
      <tbody>${players.map(player => `<tr>
        <td>${escapeHtml(player.name || "Not recorded")}</td>
        <td class="mono">${escapeHtml(player.phone || "Not recorded")}</td>
        <td>${escapeHtml(player.gameName || "Not recorded")}</td>
        <td class="mono">${escapeHtml(player.gameUid || "Not recorded")}</td>
        <td>${statusPill(player.status)}</td>
      </tr>`).join("")}</tbody></table></div>`;
  }

  function renderRoster() {
    $("#view-root").innerHTML = pageHead("Tournament Roster", "Look up registrations by tournament ID.") + `
      <section class="panel">
        <form id="roster-search" class="roster-search">
          <label for="roster-tournament-id">Tournament ID</label>
          <div class="roster-search-controls">
            <input id="roster-tournament-id" name="tournamentId" class="search-input" type="text" maxlength="64" required
              autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search">
            <button class="button primary" type="submit">Search</button>
          </div>
          <p id="roster-message" class="muted" role="status">Use the ID from the tournament announcement.</p>
        </form>
      </section>
      <div id="roster-results"></div>`;

    const form = $("#roster-search");
    const input = $("#roster-tournament-id");
    const result = $("#roster-results");
    const status = $("#roster-message");
    const submit = form.querySelector("button");
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const tournamentId = input.value.trim();
      if (!tournamentId) {
        result.replaceChildren();
        status.textContent = "Enter a tournament ID.";
        input.focus();
        return;
      }
      input.value = tournamentId;
      submit.disabled = input.readOnly = true;
      status.textContent = "Loading tournament roster…";
      result.setAttribute("aria-busy", "true");
      result.innerHTML = `<section class="panel">${tableSkeleton(5, 4)}</section>`;
      try {
        const { tournament, players } = await api("/tournaments/" + encodeURIComponent(tournamentId) + "/roster");
        if (!result.isConnected) return;
        const team = tournament.bookingSize > 1;
        const approved = players.filter(player => player.status === "approved");
        const count = team
          ? approved.filter(p => p.isCaptain).length + " / " + Math.floor(tournament.capacity / tournament.bookingSize) +
            " teams approved · " + approved.length + " / " + tournament.capacity + " players approved"
          : `${players.length} registered player${players.length === 1 ? "" : "s"}`;
        status.textContent = team
          ? `Capacity: ${Math.floor(tournament.capacity / tournament.bookingSize)} teams × ${tournament.bookingSize} players · ${players.length} players listed · ${players.filter(p => p.status === "pending").length} pending · ${players.filter(p => p.status === "rejected").length} rejected`
          : count;
        result.innerHTML = `<section class="panel">
          <div class="panel-head"><div><h2 class="panel-title roster-title">${escapeHtml(tournament.name)}</h2>
            <div class="panel-sub">${escapeHtml(date(tournament.startsAt))} · ${statusPill(tournament.status)}</div></div>
            <div class="muted">${count}</div></div>
          ${players.length ? `<div class="panel-head roster-filter"><label>Find player <input class="search-input" type="search" placeholder="Gaming name or UID"></label><span role="status"></span></div>
          ${team ? teamRosterCards(tournament, players) : individualRosterTable(players)}`
          : '<div class="empty">No registrations for this tournament.</div>'}
        </section>`;
        const search = result.querySelector("input[type=search]");
        const records = result.querySelectorAll("tbody tr");
        const cards = result.querySelectorAll(".roster-team");
        search?.addEventListener("input", () => {
          const query = search.value.trim().toLowerCase();
          let matches = 0;
          records.forEach((row, index) => {
            const player = players[index];
            const hit = [player.gameName, player.gameUid, player.name].some(value => String(value || "").toLowerCase().includes(query));
            row.hidden = !team && !hit;
            row.classList.toggle("roster-hit", team && !!query && hit);
            if (hit) matches++;
          });
          // Keep the captain and other members visible when a teammate is found.
          cards.forEach(card => { card.hidden = !!query && !card.querySelector(".roster-hit"); });
          result.querySelector(".roster-filter span").textContent = query ? matches + " of " + players.length + " players matched" : "";
        });
      } catch (error) {
        result.replaceChildren();
        status.textContent = error.message || "The roster could not be loaded.";
      } finally {
        submit.disabled = input.readOnly = false;
        result.setAttribute("aria-busy", "false");
      }
    });
  }

  function renderForgotPassword() {
    const root = $("#view-root");
    root.innerHTML = pageHead("Forget Password","Verify the player’s identity before resetting their password. No OTP is sent.") +
      `<section class="panel campaign-panel">
        <div class="panel-head"><div><div class="panel-title">Find a mobile account</div>
        <div class="panel-sub">Discord sign-in is managed by Discord.</div></div></div>
        <form id="reset-lookup" class="campaign-form campaign-code-form">
          <label class="field">Registered mobile number<input type="tel" name="phone" autocomplete="off" required maxlength="24" placeholder="Number with country code"></label>
          <button class="button primary">Find player</button>
        </form>
        <div id="reset-review" hidden>
          <div class="panel-head"><div><div class="panel-title" id="reset-name"></div>
          <div class="panel-sub">Use a unique password. All signed-in devices will be logged out. Ask the player to change it after signing in.</div></div></div>
          <form id="reset-password" class="campaign-form campaign-code-form" method="post">
            <label class="field">New password<input name="password" type="password" minlength="10" maxlength="128" autocomplete="new-password" placeholder="10–128 characters" required></label>
            <label class="field">Confirm password<input name="confirm" type="password" minlength="10" maxlength="128" autocomplete="new-password" required></label>
            <button class="button danger">Reset password</button>
          </form>
        </div>
      </section>`;
    const search = $("#reset-lookup"), form = $("#reset-password"), review = $("#reset-review");
    const phone = search.elements.phone, find = search.querySelector("button"), reset = form.querySelector("button");
    let match;
    function clearMatch() {
      match = null;
      review.hidden = true;
      form.reset();
    }
    phone.oninput = clearMatch;
    search.onsubmit = async event => {
      event.preventDefault();
      if (find.disabled) return;
      clearMatch();
      find.disabled = phone.disabled = true;
      try {
        const result = await api("/forgot-password/lookup",{method:"POST",body:{phone:phone.value}});
        if (!search.isConnected) return;
        match = {phone:phone.value,token:result.token,expires:result.expires};
        $("#reset-name").textContent = result.name + " · " + result.phone;
        review.hidden = false;
        form.elements.password.focus();
      } catch (error) { showMessage(error.message); }
      finally { find.disabled = phone.disabled = false; }
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (!match || reset.disabled || phone.value !== match.phone) return;
      const password = form.elements.password.value, confirm = form.elements.confirm.value;
      if (password !== confirm) return showMessage("Passwords do not match.");
      find.disabled = phone.disabled = reset.disabled = true;
      try {
        await api("/forgot-password/reset",{method:"POST",body:{...match,password,confirm}});
        clearMatch();
        search.reset();
        showMessage("Password reset. The player can sign in with the new password.", "success");
      } catch (error) {
        clearMatch();
        showMessage(error.message);
      } finally { find.disabled = phone.disabled = reset.disabled = false; }
    };
  }


  async function renderDeletions() {
    const root = $("#view-root");
    root.innerHTML = pageHead("Delete Requests", "Only the owner can approve permanent deletion.",
      '<button class="button" id="refresh-deletions">Refresh</button>') +
      '<section class="panel" id="deletion-list"><div class="panel-head">Loading requests…</div></section>';
    const list = $("#deletion-list");
    $("#refresh-deletions").onclick = () => safeLoad(renderDeletions);
    const {requests} = await api("/delete-requests");
    if (!list.isConnected) return;
    list.innerHTML = '<div class="panel-head"><strong>Pending requests · '+requests.length+'</strong></div>';
    for (const item of requests) {
      const row = document.createElement("section");
      row.className = "panel-head";
      row.innerHTML = '<div><strong>'+escapeHtml(item.name)+'</strong><span class="secondary">'+escapeHtml(item.userId)+' · '+escapeHtml(date(item.requested))+'</span>'+
        '<p>Withdrawable '+currency(item.cash)+' · Locked '+currency(item.locked)+' · Bonus '+currency(item.bonus)+'</p>'+
        '<span class="secondary">'+item.pending+' pending transactions · '+item.entries+' active tournaments</span></div>'+
        '<details><summary class="button danger">Review deletion</summary><form>'+
        '<p>This permanently deletes this player’s account, wallet, payments, entries and chats. No refund is issued. Check outstanding payments first.</p>'+
        '<label class="field">Type DELETE to approve<input required pattern="DELETE" maxlength="6" autocomplete="off"></label>'+
        '<button type="submit" class="button danger">Approve &amp; delete permanently</button></form></details>';
      row.querySelector("form").onsubmit = async event => {
        event.preventDefault();
        const submit = row.querySelector("button");
        submit.disabled = true;
        try {
          await api("/delete-requests/"+encodeURIComponent(item.id)+"/approve", {method:"POST",
            body:{word:row.querySelector("input").value,confirmation:item.confirmation}});
          if (list.isConnected) {
            await safeLoad(renderDeletions);
            showMessage("Player account deleted.", "success");
          }
        } catch (error) {
          showMessage(error.message);
          submit.disabled = false;
        }
      };
      list.append(row);
    }
  }


  async function renderPlayers() {
    const root = $("#view-root");
    root.innerHTML = pageHead("Players", "Search Gyro accounts and wallet-linked Discord members.", `<input id="player-search" class="search-input" type="search" maxlength="80" value="${escapeHtml(state.query)}" placeholder="Name, email, phone or ID"><button id="player-search-button" class="button primary">Search</button>`) + `<section class="panel"><div class="panel-head"><div><div class="panel-title">Player records</div><div class="panel-sub">Email and mobile are masked in this list. Open a profile to reveal them; that access is logged.</div></div><div id="player-count" class="muted"></div></div><div id="player-table" class="table-scroll">${tableSkeleton(6, 5)}</div><div id="player-pagination" class="panel-head"></div></section>
      <div class="small-note"><strong>IP privacy:</strong> only the latest sign-in IP is stored and replaced on the next sign-in. Existing players’ IPs appear after they sign in again. MAC address is unavailable to websites.</div>`;
    await loadPlayers(state.playersPage);
  }
  async function loadPlayers(page = 1) {
    const query = new URLSearchParams({ page: String(page) });
    if (state.query) query.set("q", state.query);
    $("#player-table").innerHTML = tableSkeleton(6, 5);
    const data = await api("/players?" + query.toString());
    $("#player-count").textContent = `${data.total.toLocaleString("en-IN")} records`;
    state.playersPage = data.page;
    const table = data.players.length ? `<table class="players-table"><thead><tr><th>Player</th><th>Joined</th><th>Email / mobile</th><th>Latest IP</th><th>Wallet</th><th>Account actions</th><th>Profile</th></tr></thead><tbody>${data.players.map(player => `
      <tr><td><div class="player-cell"><span class="avatar">${escapeHtml(player.name.split(/\s+/).map(x => x[0]).slice(0,2).join("").toUpperCase())}</span><div><span class="player-name">${escapeHtml(player.name)}</span><span class="secondary">${escapeHtml(player.id)}${player.handle ? " · @" + escapeHtml(player.handle) : ""}</span></div></div></td>
      <td>${escapeHtml(date(player.joinedAt, false))}<span class="secondary">${escapeHtml(player.joinedSource)}</span></td>
      <td>${escapeHtml(player.email || "Unavailable")}<span class="secondary">${escapeHtml(player.phone || "Unavailable")}</span></td>
      <td><span class="mono">${escapeHtml(player.ip || "—")}</span>${player.sharedIpAccounts > 1 ? `<span class="pill red shared-ip-flag" title="${escapeHtml(player.sharedIpAccounts)} Gyro accounts currently share this latest sign-in IP">⚑ Shared IP · ${escapeHtml(player.sharedIpAccounts)} accounts</span>` : ""}</td>
      <td>${escapeHtml(currency((player.wallet?.balance || 0) + (player.wallet?.lockedBalance || 0) + (player.wallet?.bonusBalance || 0)))}</td>
      <td><div class="player-row-actions"><span class="pill ${player.accountBlocked ? "red" : "green"}">${player.accountBlocked ? "Account blocked" : "Account active"}</span>${player.accountBlocked
        ? `<button class="button small success" data-unblock-player="${escapeHtml(player.id)}" data-player-row-action>Unblock</button>`
        : `<button class="button small danger" data-block-player="${escapeHtml(player.id)}" data-player-row-action>Block</button>`}
        <button class="button small subtle" data-block-ip="${escapeHtml(player.ip || "")}" data-player-row-ip ${player.ip ? `title="Temporarily block ${escapeHtml(player.ip)}"` : "disabled title=\"No active-session IP recorded\""}>Block IP</button></div></td>
      <td><button class="button small" data-player-id="${escapeHtml(player.id)}">Details</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty">No player records matched this search.</div>`;
    $("#player-table").innerHTML = table;
    const pages = Math.max(1, Math.ceil(data.total / data.limit));
    $("#player-pagination").innerHTML = `<span class="muted">Showing ${data.total ? (data.page - 1) * data.limit + 1 : 0}–${Math.min(data.page * data.limit, data.total)} of ${data.total}</span><span class="controls"><button class="button small" data-player-page="${data.page - 1}" ${data.page <= 1 ? "disabled" : ""}>Previous</button><span class="muted">${data.page} / ${pages}</span><button class="button small" data-player-page="${data.page + 1}" ${data.page >= pages ? "disabled" : ""}>Next</button></span>`;
  }

  async function openPlayer(id) {
    const data = await api("/players/" + encodeURIComponent(id));
    $("#player-title").textContent = data.name;
    const fields = [
      ["Player ID", data.id], ["Handle", data.handle ? "@" + data.handle : "Not available"],
      ["Account type", data.provider], ["Joined", date(data.joinedAt)], ["Join source", data.joinedSource],
      ["Last seen", date(data.lastSeenAt)], ["Email", data.email || "Unavailable"], ["Email status", data.email ? (data.emailVerified ? "Verified" : "Pending") : "Not linked"],
      ["Mobile", data.phone || "Unavailable"], ["Latest sign-in IP", data.lastIp || "—"],
      ["Device MAC", "Unavailable to websites"], ["Available wallet", currency(data.wallet.balance)],
      ["Locked wallet", currency(data.wallet.lockedBalance)], ["Bonus wallet", currency(data.wallet.bonusBalance)],
      ["Referral code used", data.referralCodeUsed || "—"]
    ];
    $("#player-details").innerHTML = `<div class="details-grid">${fields.map(([label,value]) => `<div class="detail"><span class="detail-label">${escapeHtml(label)}</span><span class="detail-value">${escapeHtml(value)}</span></div>`).join("")}</div>
      <div class="panel"><div class="panel-head"><div><div class="panel-title">Recent wallet activity</div><div class="panel-sub">Deposits show UTR and any locked offer bonus · withdrawals show UPI ID · referral rewards show the invited player</div></div></div><div class="table-scroll">${data.activity.length ? `<table><thead><tr><th>Type</th><th>Amount</th><th>UTR / UPI ID / player</th><th>Status</th><th>Date</th></tr></thead><tbody>${data.activity.map(item => `<tr><td>${escapeHtml(item.kind === "staff_deduction" ? "Cut Staff" : item.kind === "referral_reward" ? "Referral invite" : item.kind.replaceAll("_", " "))}</td><td>${escapeHtml((item.kind === "staff_deduction" ? "−" : "") + currency(item.amount) + (item.kind === "deposit" && item.bonusAmount > 0 ? ` + ${currency(item.bonusAmount)} bonus` : ""))}</td><td class="mono">${escapeHtml(item.reference || "—")}</td><td>${statusPill(item.status)}</td><td>${escapeHtml(date(item.createdAt))}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">No wallet activity recorded.</div>`}</div></div>
      ${data.accountBlockReason ? `<p class="privacy-note">Block reason: ${escapeHtml(data.accountBlockReason)}</p>` : ""}
      <p class="privacy-note">Opening a player profile is recorded in the admin audit log. Only the latest sign-in IP is retained and replaced at the next sign-in.</p>`;
    if (!playerDialog.open) {
      playerDialogScrollY = window.scrollY;
      document.body.style.top = `-${playerDialogScrollY}px`;
      document.body.classList.add("player-dialog-scroll-lock");
      playerDialog.showModal();
    }
  }

  function showCorrection(p,offers){
   if(state.adminRole!=='owner'||document.getElementById('fix'))return
   const dlg=document.createElement('dialog')
   dlg.id='fix'
   dlg.setAttribute('aria-labelledby','fix-title')
   dlg.onclose=()=>dlg.remove()
   document.body.append(dlg)
   const line=(key,value,cl='')=>'<div class="line '+cl+'"><span>'+key+'</span><b>'+value+'</b></div>'
   const id=p.id
   const title='<small>OWNER ONLY</small><h2 id="fix-title">Correct deposit</h2><p>'+escapeHtml(p.playerName)+' · '+escapeHtml(id)+' · UTR '+escapeHtml(p.reference)+'</p>'
   dlg.innerHTML=title+'<div class="box">'+line('Approved deposit','₹'+p.amount)+line('Offer bonus credited','₹'+p.bonus)+'</div><label>Actual amount received (₹)<input id="actual" inputmode="numeric" placeholder="Enter bank amount"></label><div id="calc" aria-live="polite"></div><label>Reason<input id="reason" maxlength="120" placeholder="Why is this amount changing?"></label><label class="check"><input type="checkbox" id="verified">I checked this UTR in the bank statement.</label><footer><button class="button" id="cancel">Cancel</button><button class="button primary" id="apply" disabled></button></footer>'
   const get=k=>dlg.querySelector('#'+k)
   const verified=get('verified'),apply=get('apply')
   const render=()=>{
    const raw=get('actual').value.trim(),n=Number(raw)
    const valid=/^[1-9][0-9]*$/.test(raw)&&n<p.amount
    const newBonus=Math.min(p.bonus,offers[n]||0)
    const cut=p.amount-n,extra=p.bonus-newBonus,ok=valid
    get('calc').innerHTML=valid?'<div class="box">'+line('Excess deposit','−₹'+cut,'cut')+line('Bonus reversal',extra?'−₹'+extra:'₹0','cut')+line('Credit kept for this deposit','₹'+(n+newBonus),'net')+'</div>'+'<p class="note">Wallet only. No bank transfer. Winnings and referral rewards stay unchanged. Spent credit is checked on submit.</p>':'<p class="note bad">Enter a positive whole amount below ₹'+p.amount+'.</p>'
    apply.textContent=ok?'Deduct ₹'+(cut+extra):'Unavailable'
    apply.disabled=!ok||!verified.checked||get('reason').value.trim().length<5
    return {n,newBonus,cut,extra}
   }
   dlg.oninput=e=>{if(e.target!==verified)verified.checked=false;render()}
   get('cancel').onclick=()=>dlg.close()
   const error=elementForError()
   function elementForError(){
    const node=document.createElement('p')
    node.className='note bad'
    node.setAttribute('role','alert')
    dlg.querySelector('footer').before(node)
    return node
   }
   dlg.oncancel=null
   apply.onclick=async()=>{
    const {n,cut,extra}=render()
    if(apply.disabled)return
    const reason=get('reason').value.trim()
    dlg.oninput=null
    dlg.oncancel=e=>e.preventDefault()
    dlg.querySelectorAll('input,button').forEach(node=>node.disabled=true)
    apply.textContent='Checking…'
    try{
     const result=await api('/payments/'+encodeURIComponent(id)+'/correct',{method:'POST',body:{
      amount:n,expectedAmount:p.amount,expectedBonus:p.bonus,deduction:cut+extra,confirmed:true,reason
     }})
     dlg.innerHTML=title+'<h3>Deposit corrected</h3><div class="box">'+line('Wallet deduction','−₹'+result.deduction,'cut')+line('Corrected deposit','₹'+result.amount)+line('Remaining bonus','₹'+result.bonusAmount)+'</div><button class="button primary">Done</button>'
     dlg.querySelector('button').onclick=()=>dlg.close()
    }catch(err){
     error.textContent=err.message+' Check payment history before retrying.'
     get('cancel').disabled=false
     get('cancel').textContent='Close'
     apply.hidden=true
    }finally{
     dlg.oncancel=null
     if(document.querySelector('#payments-table'))safeLoad(renderPayments)
    }
   }
   render()
   dlg.showModal()
  }
  async function renderPayments() {
    const root = $("#view-root");
    const readOnly = state.adminRole === "web_admin";
    const kindOptions = `<select id="payment-kind" class="select" aria-label="Payment type"><option value="all" ${state.kind === "all" ? "selected" : ""}>All requests</option><option value="deposit" ${state.kind === "deposit" ? "selected" : ""}>Deposits</option><option value="withdrawal" ${state.kind === "withdrawal" ? "selected" : ""}>Withdrawals</option></select>`;
    root.innerHTML = pageHead(readOnly ? "Payments · read only" : "Payment review", readOnly ? "View deposits, withdrawals, UTRs and UPI IDs. Only the server owner can approve, reject, or mark requests paid." : "Review UTRs and withdrawal UPI IDs. Payouts are sent manually outside Gyro.", `${kindOptions}${periodSelect(state.paymentPeriod, "payment-period")}`) + `<div id="payment-summary" class="kpis admin-skeleton" role="status" aria-label="Loading payment summary" aria-busy="true">${Array.from({ length: 4 }, () => metricSkeleton()).join("")}</div><section class="panel"><div class="panel-head"><div><div class="panel-title">Payment requests</div><div class="panel-sub">${readOnly ? "Read-only access · payment decisions are reserved for the server owner." : "Approved deposits can be corrected once. Every decision needs a reason and confirmation."}</div></div><div id="payment-count" class="muted"></div></div><div id="payments-table" class="table-scroll">${tableSkeleton(8, 5)}</div><div id="payments-pagination" class="panel-head"></div></section>
      <div class="small-note"><strong>Withdrawal safety:</strong> “Mark paid” only records that you have already sent the money yourself. This dashboard never sends a bank or UPI transfer.</div>`;
    const query = new URLSearchParams({ kind: state.kind, ...periodParams("payment-period", state.paymentPeriod), page: String(state.paymentPage) });
    const target = $("#payment-summary");
    const data = await api("/payments?" + query.toString());
    if (!target.isConnected) return;
    const rows = data.payments;
    const summary = data.summary;
    $("#payment-summary").removeAttribute("role");
    $("#payment-summary").removeAttribute("aria-label");
    $("#payment-summary").removeAttribute("aria-busy");
    $("#payment-summary").innerHTML = `
      ${kpi("Pending deposits", summary.pendingDeposits.toLocaleString("en-IN"), "Waiting for review", "↓", true)}
      ${kpi("Pending withdrawals", summary.pendingWithdrawals.toLocaleString("en-IN"), "Waiting for review", "↑", true)}
      ${paymentTotalKpi("Deposits received", currency(summary.deposits.amount), summary.deposits.count, "approved", state.paymentPeriod === "custom" ? "Custom" : summary.periodLabel, "settlement-kpi--deposit")}
      ${paymentTotalKpi("Withdrawals paid", currency(summary.withdrawals.amount), summary.withdrawals.count, "paid", state.paymentPeriod === "custom" ? "Custom" : summary.periodLabel, "settlement-kpi--withdrawal")}`;
    $("#payment-count").textContent = `${data.total.toLocaleString("en-IN")} requests`;
    $("#payments-table").innerHTML = rows.length ? `<table><thead><tr><th>Request</th><th>Type</th><th>Player</th><th>Amount</th><th>UTR / UPI ID</th><th>Submitted</th><th>Status</th><th>Action</th></tr></thead><tbody>${rows.map(payment => {
      let actions = "";
      if (!readOnly && payment.kind === "deposit" && payment.status === "approved") {
        if (payment.correctedFrom) actions = "Corrected from " + currency(payment.correctedFrom);
        else if (payment.reference && payment.reviewedAt && payment.amount > 1)
          actions = '<button class="button primary small" data-fix="'+escapeHtml(payment.id)+'">Correct amount</button>';
      }
      if (payment.status === "pending") {
        const lockedAction = readOnly ? ` disabled aria-disabled="true" title="Only the server owner can review payments"` : "";
        actions = payment.kind === "deposit"
          ? `<button class="button small success" data-payment-id="${escapeHtml(payment.id)}" data-kind="deposit" data-decision="approve"${lockedAction}>Approve</button> <button class="button small danger" data-payment-id="${escapeHtml(payment.id)}" data-kind="deposit" data-decision="reject"${lockedAction}>Reject</button>`
          : `<button class="button small success" data-payment-id="${escapeHtml(payment.id)}" data-kind="withdrawal" data-decision="paid"${lockedAction}>Mark paid</button> <button class="button small danger" data-payment-id="${escapeHtml(payment.id)}" data-kind="withdrawal" data-decision="reject"${lockedAction}>Reject</button>`;
      }
      const proof = payment.proofUrl ? `<a class="button small" href="${escapeHtml(payment.proofUrl)}" target="_blank" rel="noopener noreferrer">View proof</a>` : "";
      const ownerOnlyNote = readOnly && payment.status === "pending" ? `<span class="owner-only-note">Owner only</span>` : "";
      return `<tr><td class="mono">${escapeHtml(payment.id)}</td><td>${escapeHtml(payment.kind)}</td><td>${escapeHtml(payment.playerName)}<span class="secondary">${escapeHtml(payment.playerId)}</span></td><td><b>${escapeHtml(currency(payment.amount))}</b></td><td class="mono">${escapeHtml(payment.reference || "Not provided")}<span class="secondary">${escapeHtml(payment.referenceLabel)}</span></td><td>${escapeHtml(date(payment.submittedAt))}</td><td>${statusPill(payment.status)}${payment.reviewReason ? `<span class="secondary">${escapeHtml(payment.reviewReason)}</span>` : ""}</td><td><div class="controls">${proof}${actions}${ownerOnlyNote}</div></td></tr>`;
    }).join("")}</tbody></table>` : `<div class="empty">No payment requests found for these filters.</div>`;
    $("#payments-table").onclick = event => {
      const button=event.target.closest("[data-fix]");
      const payment=button && rows.find(row=>row.id===button.dataset.fix);
      if(payment)showCorrection(payment,data.offers);
    };
    const pages = Math.max(1, Math.ceil(data.total / data.limit));
    $("#payments-pagination").innerHTML = `<span class="muted">Showing ${data.total ? (data.page - 1) * data.limit + 1 : 0}–${Math.min(data.page * data.limit, data.total)} of ${data.total}</span><span class="controls"><button class="button small" data-payment-page="${data.page - 1}" ${data.page <= 1 ? "disabled" : ""}>Previous</button><span class="muted">${data.page} / ${pages}</span><button class="button small" data-payment-page="${data.page + 1}" ${data.page >= pages ? "disabled" : ""}>Next</button></span>`;
  }

  async function renderSecurity() {
    const root = $("#view-root");
    root.innerHTML = pageHead("Security & blocks", "Temporary IP blocks for the current Gyro server.", `<button id="add-block" class="button primary">Block an IP</button>`) + `<section class="panel"><div class="panel-head"><div><div class="panel-title">Active IP blocks</div><div class="panel-sub">A shared, mobile, VPN or changing IP can affect other people. Blocks expire automatically.</div></div></div><div id="blocks-table" class="table-scroll">${tableSkeleton(6, 4)}</div></section>
      <div class="small-note"><strong>IP source:</strong> Render’s trusted ingress IP header is validated before use. If no trusted address is present, the dashboard will not infer one. A website cannot read MAC addresses.</div>`;
    const data = await api("/ip-blocks");
    $("#blocks-table").innerHTML = data.blocks.length ? `<table><thead><tr><th>IP address</th><th>Reason</th><th>Blocked by</th><th>Started</th><th>Expires</th><th>Action</th></tr></thead><tbody>${data.blocks.map(block => `<tr><td class="mono">${escapeHtml(block.ip)}</td><td>${escapeHtml(block.reason)}</td><td class="mono">${escapeHtml(block.createdBy)}</td><td>${escapeHtml(date(block.createdAt))}</td><td>${escapeHtml(date(block.expiresAt))}</td><td><button class="button small danger" data-unblock-ip="${escapeHtml(block.ip)}">Unblock</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty">There are no active IP blocks.</div>`;
  }

  async function renderAudit() {
    const root = $("#view-root");
    root.innerHTML = pageHead("Audit log", "Recent admin sign-ins, profile views, payment reviews and security changes.") + `<section class="panel"><div id="audit-table" class="table-scroll">${tableSkeleton(6, 6)}</div></section>`;
    const data = await api("/audit");
    $("#audit-table").innerHTML = data.entries.length ? `<table><thead><tr><th>Time</th><th>Admin</th><th>Action</th><th>Target</th><th>Reason</th><th>IP</th></tr></thead><tbody>${data.entries.map(entry => `<tr><td>${escapeHtml(date(entry.createdAt))}</td><td class="mono">${escapeHtml(entry.actorId)}</td><td>${escapeHtml(entry.action)}</td><td class="mono">${escapeHtml(entry.targetId || "—")}</td><td>${escapeHtml(entry.reason || "—")}</td><td class="mono">${escapeHtml(entry.ip || "Not recorded")}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">No admin audit entries yet.</div>`;
  }

  function openAction(action) {
    state.action = action;
    const dialog = $("#action-dialog");
    const reason = $("#action-reason");
    const confirm = $("#action-confirm");
    const reasonField = reason.closest(".field");
    const confirmRow = confirm.closest(".confirm-row");
    const duration = $("#duration-wrap");
    const ipField = $("#block-ip-wrap");
    duration.hidden = true;
    ipField.hidden = true;
    reasonField.hidden = false;
    confirmRow.hidden = false;
    reason.required = true;
    confirm.required = true;
    $("#dialog-title").textContent = "Confirm action";
    $("#dialog-copy").textContent = "This action will be recorded in the audit log.";
    $("#confirm-copy").textContent = "I have checked and confirm this action.";
    $("#action-submit").textContent = "Confirm";
    confirm.checked = false;
    reason.value = "";
    $("#action-reason-caption").textContent = "Reason";
    $("#action-reason-hint").hidden = true;
    reason.maxLength = 300;
    reason.placeholder = "Write a short reason (5–300 characters)";
    if (action.type === "payment") {
      $("#dialog-title").textContent = `${action.decision === "reject" ? "Reject" : action.decision === "approve" ? "Approve" : "Mark withdrawal paid"} request`;
      $("#dialog-copy").textContent = action.decision === "paid"
        ? "Continue only after you have sent the payout yourself outside Gyro. This dashboard does not transfer money."
        : action.kind === "deposit" && action.decision === "approve"
          ? "Check the deposit proof and UTR first. Approval credits the amount to the player’s locked tournament wallet."
          : action.kind === "withdrawal"
            ? "Rejecting the request returns the held amount to the player’s wallet."
            : "Check the deposit proof before rejecting this request.";
      $("#confirm-copy").textContent = action.decision === "paid" ? "I sent the payout manually." : "I checked the payment details and understand this decision is final.";
      $("#action-submit").textContent = action.decision === "reject" ? "Reject request" : action.decision === "paid" ? "Mark paid" : "Approve deposit";
    } else if (action.type === "block") {
      $("#dialog-title").textContent = "Block IP temporarily";
      $("#dialog-copy").textContent = "A notice will be sent to every active Gyro player using this IP before the network block. If any notice cannot be delivered, the IP will not be blocked. Shared or mobile IPs may affect other people.";
      $("#confirm-copy").textContent = "I understand this can affect anyone sharing the IP, and the notice is sent first.";
      $("#action-reason-caption").textContent = "Message to affected players";
      $("#action-reason-hint").textContent = "This message is sent before the IP block. Maximum 178 characters.";
      $("#action-reason-hint").hidden = false;
      reason.maxLength = 178;
      reason.placeholder = "Explain why access from this IP is being blocked";
      duration.hidden = false;
      ipField.hidden = false;
      $("#block-ip-input").value = action.ip || "";
      $("#action-submit").textContent = "Send notice & block IP";
    } else if (action.type === "player-block") {
      $("#dialog-title").textContent = "Block player account";
      $("#dialog-copy").textContent = `Gyro will try to send a notice to ${action.userId} first. The account will be blocked even if no push device can receive it. Blocking stops this account from using Gyro and revokes its active sessions.`;
      $("#confirm-copy").textContent = "I confirm this account should be blocked.";
      $("#action-reason-caption").textContent = "Message to player";
      $("#action-reason-hint").textContent = "Gyro will try to send this notice before the block. Maximum 180 characters.";
      $("#action-reason-hint").hidden = false;
      reason.maxLength = 180;
      reason.placeholder = "Explain why this account is being blocked";
      $("#action-submit").textContent = "Send notice & block";
    } else if (action.type === "player-unblock") {
      $("#dialog-title").textContent = "Unblock player account";
      $("#dialog-copy").textContent = `Remove the account block for ${action.userId}? They will be able to sign in again.`;
      reasonField.hidden = true;
      confirmRow.hidden = true;
      reason.required = false;
      confirm.required = false;
      $("#action-submit").textContent = "Unblock player";
    } else {
      $("#dialog-title").textContent = "Remove IP block";
      $("#dialog-copy").textContent = `Remove the active block for ${action.ip}? This will let requests from that address use Gyro again.`;
      $("#confirm-copy").textContent = "I confirm this IP block should be removed.";
      $("#action-submit").textContent = "Unblock IP";
    }
    dialog.showModal();
  }

  async function submitAction() {
    const action = state.action;
    const reason = $("#action-reason").value.trim();
    if (!action) return;
    if (action.type !== "player-unblock" && !$("#action-confirm").checked) { showMessage("Tick the confirmation box to continue."); return; }
    if (action.type !== "player-unblock" && (reason.length < 5 || reason.length > 300)) { showMessage("Enter a reason from 5 to 300 characters."); return; }
    let result;
    if (action.type === "payment") {
      result = await api("/payments/" + encodeURIComponent(action.id) + "/review", { method: "POST", body: { decision: action.decision, reason, confirmed: true } });
    } else if (action.type === "block") {
      const ip = $("#block-ip-input").value.trim();
      result = await api("/ip-blocks", { method: "POST", body: { ip, reason, duration: $("#block-duration").value } });
    } else if (action.type === "player-block") {
      result = await api("/players/" + encodeURIComponent(action.userId) + "/block", { method: "POST", body: { reason } });
    } else if (action.type === "player-unblock") {
      result = await api("/players/" + encodeURIComponent(action.userId) + "/block", { method: "DELETE", body: { reason } });
    } else {
      result = await api("/ip-blocks/" + encodeURIComponent(action.ip), { method: "DELETE", body: { reason } });
    }
    $("#action-dialog").close();
    showMessage(result?.warning ? `${result.message} ${result.warning}` : result?.message || "Action saved and recorded.", "success");
    if (action.type === "player-block" || action.type === "player-unblock") {
      if (action.fromRow) await loadPlayers(state.playersPage);
      else await openPlayer(action.userId);
    }
    else await views[state.view]();
  }

  document.addEventListener("click", event => {
    const search = event.target.closest("#player-search-button");
    if (search) {
      const input = $("#player-search");
      if (!input) return;
      state.query = input.value.trim();
      state.playersPage = 1;
      return safeLoad(() => loadPlayers(1));
    }
    const addCampaignPlayer = event.target.closest("[data-campaign-player-add]");
    if (addCampaignPlayer) return addCampaignRecipient(addCampaignPlayer.dataset.campaignPlayerAdd);
    const removeCampaignPlayer = event.target.closest("[data-campaign-recipient-remove]");
    if (removeCampaignPlayer) {
      state.campaignRecipients.delete(removeCampaignPlayer.dataset.campaignRecipientRemove);
      return renderCampaignRecipientPicker();
    }
    const nav = event.target.closest("[data-view]");
    if (nav) return setView(nav.dataset.view);
    const campaignTab = event.target.closest("[data-campaign-tab]");
    if (campaignTab) { state.campaignTab = campaignTab.dataset.campaignTab; return safeLoad(renderCampaigns); }
    if (event.target.closest("#campaign-notifications-refresh")) return safeLoad(loadCampaignNotifications);
    const deleteCampaignNotification = event.target.closest("[data-campaign-notification-delete]");
    if (deleteCampaignNotification) return safeLoad(async () => {
      if (!window.confirm("Delete this notification from player inboxes? Already delivered device pop-ups cannot be recalled.")) return;
      const result = await api(`/campaigns/notifications/${encodeURIComponent(deleteCampaignNotification.dataset.campaignNotificationDelete)}`, { method: "DELETE", body: {} });
      showMessage(result.message, "success");
      await loadCampaignNotifications();
    });
    const campaignRefresh = event.target.closest("#campaign-refresh");
    if (campaignRefresh) return safeLoad(() => refreshCampaignCodes(campaignRefresh));
    const disableCampaign = event.target.closest("[data-campaign-disable]");
    if (disableCampaign) return safeLoad(async () => {
      if (!window.confirm("Disable this redeem code? Players will no longer be able to use it.")) return;
      const result = await api(`/campaigns/codes/${encodeURIComponent(disableCampaign.dataset.campaignDisable)}/disable`, { method: "POST", body: {} });
      showMessage(result.message, "success");
      await loadCampaignCodes();
    });
    const detail = event.target.closest("[data-player-id]");
    if (detail) return safeLoad(() => openPlayer(detail.dataset.playerId));
    const page = event.target.closest("[data-player-page]");
    if (page && !page.disabled) return safeLoad(() => loadPlayers(Number(page.dataset.playerPage)));
    const paymentPage = event.target.closest("[data-payment-page]");
    if (paymentPage && !paymentPage.disabled) { state.paymentPage = Number(paymentPage.dataset.paymentPage); return safeLoad(renderPayments); }
    const review = event.target.closest("[data-payment-id]");
    if (review) return openAction({ type: "payment", id: review.dataset.paymentId, kind: review.dataset.kind, decision: review.dataset.decision });
    const block = event.target.closest("[data-block-ip]");
    if (block) {
      if ($("#player-dialog").open) $("#player-dialog").close();
      return openAction({ type: "block", ip: block.dataset.blockIp });
    }
    const blockPlayer = event.target.closest("[data-block-player]");
    if (blockPlayer) return openAction({ type: "player-block", userId: blockPlayer.dataset.blockPlayer, fromRow: blockPlayer.hasAttribute("data-player-row-action") });
    const unblockPlayer = event.target.closest("[data-unblock-player]");
    if (unblockPlayer) return openAction({ type: "player-unblock", userId: unblockPlayer.dataset.unblockPlayer, fromRow: unblockPlayer.hasAttribute("data-player-row-action") });
    const unblock = event.target.closest("[data-unblock-ip]");
    if (unblock) return openAction({ type: "unblock", ip: unblock.dataset.unblockIp });
    if (event.target.closest("#add-block")) return openAction({ type: "block", ip: "" });
    if (event.target.closest("[data-close-dialog]")) $("#action-dialog").close();
    if (event.target.closest("[data-close-player]")) $("#player-dialog").close();
  });
  document.addEventListener("input", event => {
    if (event.target.id === "campaign-player-search") scheduleCampaignPlayerSearch(event.target.value);
  });
  document.addEventListener("change", event => {
    const { id, value } = event.target;
    if (id === "overview-period" || id === "payment-period" || id === "analysis-period") {
      if (value !== "custom") return applyPeriod(id, value);
      event.target.value = id === "analysis-period" ? state.analysisPeriod : id === "payment-period" ? state.paymentPeriod : state.period;
      return editDates(id);
    }
    if (event.target.id === "payment-kind") { state.kind = event.target.value; state.paymentPage = 1; safeLoad(renderPayments); }
    if (event.target.name === "audience" && event.target.closest("#campaign-notify-form")) {
      state.campaignAudience = event.target.value;
      renderCampaignRecipientPicker();
    }
  });
  document.addEventListener("submit", event => {
    if (event.target.id === "action-form") {
      event.preventDefault();
      safeLoad(submitAction);
    }
    if (event.target.id === "campaign-notify-form") {
      event.preventDefault();
      safeLoad(() => submitCampaignNotification(event.target));
    }
    if (event.target.id === "campaign-code-form") {
      event.preventDefault();
      safeLoad(() => submitCampaignCode(event.target));
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target.id === "campaign-player-search") {
      event.preventDefault();
      scheduleCampaignPlayerSearch(event.target.value, 0);
    }
    if (event.key === "Enter" && event.target.id === "player-search") {
      event.preventDefault();
      $("#player-search-button").click();
    }
    if (event.key === "Escape" && notificationInbox.open) {
      notificationInbox.open = false;
      $("#admin-notification-panel").hidden = true;
      $("#admin-notification-bell").setAttribute("aria-expanded", "false");
    }
  });
  function closeAdminNotifications() {
    if (!notificationInbox.open) return;
    notificationInbox.open = false;
    $("#admin-notification-panel").hidden = true;
    $("#admin-notification-bell").setAttribute("aria-expanded", "false");
  }
  document.addEventListener("pointerdown", event => {
    if (!(event.target instanceof Element)) return;
    if (!( $("#admin-notification-panel").contains(event.target) || $("#admin-notification-bell").contains(event.target) )) closeAdminNotifications();
  }, true);
  document.addEventListener("scroll", event => {
    if (!$("#admin-notification-panel").contains(event.target)) closeAdminNotifications();
  }, { capture: true, passive: true });
  $("#admin-notification-bell").addEventListener("click", () => {
    notificationInbox.open = !notificationInbox.open;
    $("#admin-notification-panel").hidden = !notificationInbox.open;
    $("#admin-notification-bell").setAttribute("aria-expanded", String(notificationInbox.open));
    if (notificationInbox.open) void refreshNotifications();
  });
  $("#admin-notification-close").addEventListener("click", () => {
    notificationInbox.open = false;
    $("#admin-notification-panel").hidden = true;
    $("#admin-notification-bell").setAttribute("aria-expanded", "false");
  });
  document.querySelectorAll("[data-admin-notification-filter]").forEach(button => button.addEventListener("click", () => {
    notificationInbox.filter = button.dataset.adminNotificationFilter;
    notificationInbox.page = 1;
    renderNotifications();
    void refreshNotifications();
  }));
  $("#admin-notification-mark-all").addEventListener("click", () => safeLoad(async () => {
    await api("/notifications/read-all", { method: "POST", body: {} });
    notificationInbox.items = notificationInbox.items.map(item => ({ ...item, isRead: true }));
    notificationInbox.unreadCount = 0;
    renderNotifications();
    updateNotificationBadge();
  }));
  $("#admin-notification-list").addEventListener("scroll", event => {
    const list = event.currentTarget;
    if (!notificationInbox.open || notificationInbox.loading || !notificationInbox.hasMore) return;
    if (list.scrollTop > 0 && list.scrollHeight - list.scrollTop - list.clientHeight <= 160) {
        void refreshNotifications({ page: notificationInbox.page + 1, append: true });
    }
}, { passive: true });
  $("#admin-notification-list").addEventListener("click", event => {
    const button = event.target.closest("[data-admin-notification-id]");
    if (!button) return;
    void safeLoad(async () => {
      const item = notificationInbox.items.find(entry => entry.id === button.dataset.adminNotificationId);
      if (!item) return;
      if (!item.isRead) await api(`/notifications/${encodeURIComponent(item.id)}/read`, { method: "POST", body: {} });
      item.isRead = true;
      notificationInbox.unreadCount = Math.max(0, notificationInbox.unreadCount - (button.classList.contains("is-unread") ? 1 : 0));
      renderNotifications();
      updateNotificationBadge();
      notificationInbox.open = false;
      $("#admin-notification-panel").hidden = true;
      $("#admin-notification-bell").setAttribute("aria-expanded", "false");
      setView(button.dataset.adminNotificationTarget);
    });
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.adminRole) void refreshNotifications({ countOnly: !notificationInbox.open });
  });
  window.addEventListener("focus", () => {
    if (state.adminRole) void refreshNotifications({ countOnly: !notificationInbox.open });
  });
  setInterval(() => {
    if (!document.hidden && state.adminRole && Date.now() - lastNotificationRefreshAt >= 45000) {
      void refreshNotifications({ countOnly: !notificationInbox.open });
    }
  }, 10000);
  $("#logout").addEventListener("click", () => safeLoad(async () => {
    await api("/logout", { method: "POST", body: {} });
    showLogin("");
  }));

  (async () => {
    try {
      const session = await api("/session");
      if (!["owner", "web_admin"].includes(session.admin.role)) throw new Error("Admin role is unavailable.");
      state.adminRole = session.admin.role;
      periodKey = session.admin.id ? `gyro.admin.${session.admin.id}.` : null;
      state.period = readPeriod("overview-period", state.period);
      state.paymentPeriod = readPeriod("payment-period", state.paymentPeriod);
      state.analysisPeriod = readPeriod("analysis-period", state.adminRole === "web_admin" ? "lifetime" : "today");
      state.profitPeriod = readPeriod("profit-period", "last7");
      state.analyticsDays = readPeriod("india-period", "30");
      const webAdmin = state.adminRole === "web_admin";
      $("#admin-name").textContent = session.admin.name;
      $("#admin-role-badge").textContent = webAdmin ? "Web Admin" : "Owner";
      $("#admin-role-badge").hidden = false;
      document.querySelectorAll(".nav-item").forEach(button => { button.hidden = webAdmin && !webAdminViews.has(button.dataset.view); });
      $("#login-panel").hidden = true;
      $("#admin-app").hidden = false;
      setView(!webAdmin && window.location.hash === "#salary" ? "salary" : "overview");
      updateNotificationBadge();
      void refreshNotifications({ countOnly: true });
    } catch {
      const query = new URLSearchParams(window.location.search);
      const status = query.get("login") || "";
      showLogin(status);
    }
  })();
})();
