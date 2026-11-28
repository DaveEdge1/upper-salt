/* Permit alerts tab (app only). Signs in to the River Permits server, lists and edits this river's
   alerts, shows dates open right now, and registers the phone for push notifications.
   Server API: river_permits/server (routes/mobile-auth.js, mobile-permits.js, devices.js).
   On the website this file does nothing, so the tab never appears there. */
(() => {
  "use strict";
  if (!window.RTPNative) return;

  const API = "https://157-230-171-5.sslip.io";
  const AUTH_KEY = "rtp-auth";       // { access, refresh, email }
  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const iso = d => d.toISOString().slice(0, 10);
  const today = () => iso(new Date());
  const addMonths = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setMonth(d.getMonth() + n); return iso(d); };
  const nice = s => new Date(`${s}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const short = s => new Date(`${s}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

  // ---------- session ----------
  let auth = null;
  try { auth = JSON.parse(localStorage.getItem(AUTH_KEY)); } catch (e) { auth = null; }
  const save = a => { auth = a; try { a ? localStorage.setItem(AUTH_KEY, JSON.stringify(a)) : localStorage.removeItem(AUTH_KEY); } catch (e) { /* no storage */ } };

  class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

  async function call(path, { method = "GET", body, retry = true } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (auth?.access) headers.Authorization = `Bearer ${auth.access}`;
    let r;
    try {
      r = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {
      throw new ApiError("Can't reach the alerts server. Check your signal and try again.", 0);
    }
    if (r.status === 401 && retry && auth?.refresh) {
      const ok = await refresh();
      if (ok) return call(path, { method, body, retry: false });
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 401 && path !== "/api/auth/mobile/login") { save(null); render(); }
      throw new ApiError(data.error || data.message || `Server error (${r.status})`, r.status);
    }
    return data;
  }

  async function refresh() {
    try {
      const r = await fetch(`${API}/api/auth/mobile/refresh`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: auth.refresh }),
      });
      if (!r.ok) return false;
      const d = await r.json();
      save({ ...auth, access: d.accessToken, refresh: d.refreshToken || auth.refresh });
      return true;
    } catch (e) { return false; }
  }

  // push: register once per app launch, after sign-in
  let push = null;   // null = not tried, else { ok, reason }
  async function registerPush() {
    if (push?.ok || !auth?.access) return;
    try { push = await RTPNative.registerPush(API, auth.access); }
    catch (e) { push = { ok: false, reason: String(e) }; }
    paintPush();
  }

  // ---------- view ----------
  let root = null, river = null, permitId = null;
  let permits = [], open = null, loadErr = null;

  function render() {
    if (!root) return;
    if (!auth) return renderSignIn();
    root.innerHTML = `
      <div class="al-who"><span>Signed in as <strong>${esc(auth.email)}</strong></span>
        <button type="button" class="al-link" id="al-signout">Sign out</button></div>
      <p class="note al-push" id="al-push"></p>
      <div class="al-grid">
        <div>
          <h3>Your alerts</h3>
          <div id="al-list"><p class="note">Loading…</p></div>
          <h3>Add dates to watch</h3>
          <form class="card al-form" id="al-add">
            <div class="al-row">
              <label>First launch date <input type="date" name="start" required></label>
              <label>Last launch date <input type="date" name="end" required></label>
            </div>
            <label>Party size <input type="number" name="size" min="1" max="50" value="1" inputmode="numeric"></label>
            <button type="submit" class="al-btn">Watch these dates</button>
            <p class="al-err" role="alert" hidden></p>
          </form>
        </div>
        <div>
          <div class="al-head"><h3>Open right now</h3>
            <button type="button" class="al-link" id="al-recheck">Check again</button></div>
          <div id="al-open"><p class="note">Checking Recreation.gov…</p></div>
        </div>
      </div>`;
    const f = $("#al-add", root);
    f.start.min = f.end.min = today();
    f.start.value = today();
    f.end.value = addMonths(today(), 3);
    f.start.addEventListener("change", () => { f.end.min = f.start.value; if (f.end.value < f.start.value) f.end.value = f.start.value; });
    f.addEventListener("submit", e => { e.preventDefault(); addAlert(f); });
    $("#al-signout", root).addEventListener("click", signOut);
    $("#al-recheck", root).addEventListener("click", () => loadOpen());
    paintPush();
    loadAll();
  }

  function renderSignIn(msg) {
    root.innerHTML = `
      <form class="card al-form al-signin" id="al-signin">
        <h4>Sign in to set up alerts</h4>
        <label>Email <input type="email" name="email" autocomplete="username" autocapitalize="off" required></label>
        <label>Password <input type="password" name="password" autocomplete="current-password" required></label>
        <button type="submit" class="al-btn">Sign in</button>
        <p class="al-err" role="alert" ${msg ? "" : "hidden"}>${esc(msg || "")}</p>
        <p class="note">Accounts are set up by the River Permits admin. Ask them for one.</p>
      </form>`;
    const f = $("#al-signin", root);
    f.addEventListener("submit", async e => {
      e.preventDefault();
      const btn = $("button", f), err = $(".al-err", f);
      btn.disabled = true; btn.textContent = "Signing in…"; err.hidden = true;
      try {
        const d = await call("/api/auth/mobile/login", { method: "POST", body: { email: f.email.value.trim(), password: f.password.value }, retry: false });
        save({ access: d.accessToken, refresh: d.refreshToken, email: d.user?.email || f.email.value.trim() });
        render();
        registerPush();
      } catch (ex) {
        err.textContent = ex.message; err.hidden = false;
        btn.disabled = false; btn.textContent = "Sign in";
      }
    });
  }

  function paintPush() {
    const el = root && $("#al-push", root);
    if (!el) return;
    if (!push) el.textContent = "Setting up notifications on this phone…";
    else if (push.ok) el.textContent = "Notifications are on for this phone.";
    else if (push.reason === "permission denied") el.textContent = "Notifications are blocked for this app. Turn them on in your phone's Settings > Apps > River Trip Planner > Notifications, or alerts can't reach you.";
    else el.textContent = `Notifications aren't set up on this phone (${push.reason || "unknown error"}).`;
  }

  async function signOut() {
    const refreshToken = auth?.refresh;
    save(null); push = null; permits = []; open = null;
    render();
    if (refreshToken) fetch(`${API}/api/auth/mobile/logout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken }) }).catch(() => {});
  }

  async function loadAll() {
    await loadList();
    loadOpen();
  }

  async function loadList() {
    try {
      const d = await call("/api/mobile/permits");
      permits = (d.permits || []).filter(p => String(p.facilityId ?? p.facility_id) === permitId);
      loadErr = null;
    } catch (e) { loadErr = e.message; }
    paintList();
  }

  function paintList() {
    const el = root && $("#al-list", root);
    if (!el) return;
    if (loadErr) { el.innerHTML = `<p class="al-err">${esc(loadErr)}</p>`; return; }
    if (!permits.length) { el.innerHTML = `<p class="note">No alerts for this river yet. Add the dates you could launch below.</p>`; return; }
    const t = today();
    el.innerHTML = permits.map(p => {
      const s = p.startDate ?? p.start_date, e = p.endDate ?? p.end_date, on = p.enabled === 1 || p.enabled === true;
      const past = e < t;
      return `<div class="card al-item${on && !past ? "" : " al-off"}" data-id="${esc(p.id)}">
        <div><strong>${esc(short(s))} – ${esc(short(e))}</strong>
          <div class="note">Party of ${esc(p.partySize ?? p.party_size ?? 1)}${past ? " · these dates have passed" : on ? " · watching" : " · paused"}</div></div>
        <div class="al-actions">
          ${past ? "" : `<button type="button" class="al-link" data-act="toggle">${on ? "Pause" : "Resume"}</button>`}
          <button type="button" class="al-link al-danger" data-act="delete">Delete</button>
        </div></div>`;
    }).join("");
    el.querySelectorAll(".al-item").forEach(card => card.addEventListener("click", async ev => {
      const act = ev.target.dataset?.act;
      if (!act) return;
      const id = card.dataset.id;
      ev.target.disabled = true;
      try {
        if (act === "toggle") await call(`/api/mobile/permits/${encodeURIComponent(id)}/toggle`, { method: "PATCH" });
        if (act === "delete") {
          if (!confirm("Delete this alert?")) { ev.target.disabled = false; return; }
          await call(`/api/mobile/permits/${encodeURIComponent(id)}`, { method: "DELETE" });
        }
        await loadList();
        loadOpen();
      } catch (e) { alert(e.message); ev.target.disabled = false; }
    }));
  }

  async function addAlert(f) {
    const btn = $("button", f), err = $(".al-err", f);
    err.hidden = true;
    if (f.end.value < f.start.value) { err.textContent = "The last date is before the first."; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      await call("/api/mobile/permits", { method: "POST", body: {
        name: river.name, facilityId: permitId, startDate: f.start.value, endDate: f.end.value,
        partySize: Math.max(1, Math.min(50, parseInt(f.size.value, 10) || 1)), enabled: true,
      } });
      await loadList();
      loadOpen();
      registerPush();
    } catch (e) { err.textContent = e.message; err.hidden = false; }
    btn.disabled = false; btn.textContent = "Watch these dates";
  }

  async function loadOpen() {
    const el = root && $("#al-open", root);
    if (!el) return;
    const t = today();
    if (!permits.some(p => (p.endDate ?? p.end_date) >= t)) {
      el.innerHTML = `<p class="note">Add dates to watch and the open ones show up here.</p>`;
      return;
    }
    el.innerHTML = `<p class="note">Checking Recreation.gov…</p>`;
    try {
      const d = await call(`/api/mobile/permits/availability?facilityId=${encodeURIComponent(permitId)}`);
      const rows = (d.rivers || []).flatMap(r => r.permits || []);
      const seen = new Set();
      open = rows.filter(r => r.date >= t && !seen.has(`${r.date}|${r.division_id}`) && seen.add(`${r.date}|${r.division_id}`))
        .sort((a, b) => a.date.localeCompare(b.date));
      const url = river.permit?.recgov_url || `https://www.recreation.gov/permits/${permitId}`;
      el.innerHTML = open.length
        ? `<ul class="plain al-open">${open.map(r => `<li><strong>${esc(nice(r.date))}</strong>
              <span class="note">${esc(r.division_name || "")}${r.remaining ? ` · ${esc(r.remaining)} left` : ""}</span></li>`).join("")}</ul>
           <p><a class="al-btn al-book" href="${esc(url)}" target="_blank" rel="noopener">Book on Recreation.gov</a></p>`
        : `<p class="note">Nothing open on your dates right now. You'll get a notification when that changes.</p>`;
      el.insertAdjacentHTML("beforeend", `<p class="note">Checked ${esc(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}.</p>`);
    } catch (e) {
      el.innerHTML = `<p class="al-err">${esc(e.message)}</p>`;
    }
  }

  window.RTPAlerts = {
    mount(el, r) {
      root = el; river = r; permitId = String(r.permit.recgov_permit_id);
      render();
      registerPush();
    },
  };
})();
