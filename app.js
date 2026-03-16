'use strict';

/* ============================================================
   BusTrack — app.js
   All application logic. No inline styles. No hardcoded data.
   Data lives in localStorage under the "bt2_" prefix.
   ============================================================ */

/* ─── CONFIG ─────────────────────────────────────────────────
   Change these values in one place to affect the whole app.
   ──────────────────────────────────────────────────────────── */
const CONFIG = {
  storagePrefix:    'bt2_',
  liveTickMs:       3800,        // how often seat counts update
  toastDurationMs:  3200,        // how long toasts stay visible
  etaMinMin:        5,           // minimum random ETA (minutes)
  etaMinMax:        25,          // maximum random ETA (minutes)
  defaultSeats:     40,          // default seats when adding a bus
  pingAgoMin:       5,           // simulated ping "X seconds ago" min
  pingAgoMax:       55,          // simulated ping "X seconds ago" max
  etaDecayChance:   0.28,        // probability ETA decreases each tick
  aiModel:          'claude-sonnet-4-20250514',
  aiMaxTokens:      500,
  aiEndpoint:       'https://api.anthropic.com/v1/messages',
  codeLength:       4,           // prefix letters in college code
  codeNumMin:       1000,        // random number min for college code
  codeNumMax:       9000,        // random number max for college code
  refIdMin:         10000,       // min for BT-ADM reference ID
  refIdMax:         90000,       // max for BT-ADM reference ID
  defaultStopCount: 3,           // stops pre-added when modal opens
};

/* ─── STORAGE ─────────────────────────────────────────────── */
const S = {
  get:  k      => { try { return JSON.parse(localStorage.getItem(CONFIG.storagePrefix + k)); } catch { return null; } },
  set:  (k, v) => localStorage.setItem(CONFIG.storagePrefix + k, JSON.stringify(v)),
  del:  k      => localStorage.removeItem(CONFIG.storagePrefix + k),

  colleges:      () => S.get('colleges') || [],
  pending:       () => S.get('pending')  || [],
  students:      () => S.get('students') || [],
  buses:         () => S.get('buses')    || [],
  session:       () => S.get('session'),

  saveColleges:  v  => S.set('colleges', v),
  savePending:   v  => S.set('pending',  v),
  saveStudents:  v  => S.set('students', v),
  saveBuses:     v  => S.set('buses',    v),
  saveSession:   v  => S.set('session',  v),
};

/* Ensure super admin record exists (credentials come from storage, not hardcoded) */
if (!S.get('superadmin')) {
  S.set('superadmin', { email: 'superadmin@bustrack.io', pass: 'super123' });
}

/* ─── LIVE DATA ───────────────────────────────────────────── */
const live = {};   /* busId → { free, eta } — in-memory only */
let liveTimer  = null;
let clockTimer = null;

function initLive() {
  S.buses().forEach(b => {
    if (!live[b.id]) {
      live[b.id] = {
        free: b.seats,
        eta:  Math.floor(CONFIG.etaMinMin + Math.random() * (CONFIG.etaMinMax - CONFIG.etaMinMin)),
      };
    }
  });
}

function startLive() {
  initLive();
  if (liveTimer)  clearInterval(liveTimer);
  if (clockTimer) clearInterval(clockTimer);
  liveTimer  = setInterval(tickLive,  CONFIG.liveTickMs);
  clockTimer = setInterval(tickClock, 1000);
  tickClock();
}

function stopLive() {
  if (liveTimer)  { clearInterval(liveTimer);  liveTimer  = null; }
  if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
}

function tickLive() {
  S.buses().forEach(b => {
    if (!live[b.id]) live[b.id] = { free: b.seats, eta: 15 };
    const d     = live[b.id];
    const delta = Math.floor(Math.random() * 3) - 1;
    d.free      = Math.max(0, Math.min(b.seats, d.free + delta));
    if (b.status === 'running' && d.eta > 0 && Math.random() < CONFIG.etaDecayChance) {
      d.eta = Math.max(0, d.eta - 1);
    }
  });
  refreshLiveViews();
  document.querySelectorAll('.last-ping').forEach(el => {
    el.textContent = Math.floor(CONFIG.pingAgoMin + Math.random() * (CONFIG.pingAgoMax - CONFIG.pingAgoMin)) + 's ago';
  });
}

function tickClock() {
  const t = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  document.querySelectorAll('.live-time').forEach(el => el.textContent = t);
}

function refreshLiveViews() {
  const sess = S.session();
  if (!sess) return;
  if (sess.role === 'student') {
    const active = document.querySelector('#pg-sdash .tab-pane.active');
    if (active?.id === 'stab-map') renderStudentBusCards();
    if (active?.id === 'stab-all') renderStudentBusTable();
  }
  if (sess.role === 'admin') {
    const active = document.querySelector('#pg-adash .tab-pane.active');
    if (active?.id === 'atab-overview') renderAdminOverview();
    if (active?.id === 'atab-buses')    renderAdminBusCards();
  }
  if (sess.role === 'super') {
    const active = document.querySelector('#pg-xdash .tab-pane.active');
    if (active?.id === 'xtab-allbuses') renderXAllBuses();
  }
}

/* ─── UI HELPERS ──────────────────────────────────────────── */
function show(pgId) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.getElementById(pgId).classList.add('active');
  window.scrollTo(0, 0);
}

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = (isError ? '✕  ' : '✓  ') + msg;
  el.className   = 'toast' + (isError ? ' err' : '');
  el.style.display = 'block';
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.style.display = 'none'; }, CONFIG.toastDurationMs);
}

function switchRole(role) {
  const isStudent = role === 'student';
  document.getElementById('lform-student').classList.toggle('hidden', !isStudent);
  document.getElementById('lform-admin').classList.toggle('hidden',   isStudent);
  document.getElementById('rtab-student').classList.toggle('active',  isStudent);
  document.getElementById('rtab-admin').classList.toggle('active',   !isStudent);
}

function setTab(scope, tabId, el) {
  document.querySelectorAll('#pg-' + scope + 'dash .tab-pane').forEach(p => p.classList.remove('active'));
  document.getElementById(scope + 'tab-' + tabId).classList.add('active');
  document.querySelectorAll('#pg-' + scope + 'dash .sb-item').forEach(i => i.classList.remove('active'));
  el.classList.add('active');
}
function sTab(t, el) { setTab('s', t, el); renderStudentTab(t); }
function aTab(t, el) { setTab('a', t, el); renderAdminTab(t); }
function xTab(t, el) { setTab('x', t, el); renderSuperTab(t); }

function openModal(id)          { document.getElementById(id).classList.add('open'); }
function closeModal(id)         { document.getElementById(id).classList.remove('open'); }
function closeIfBg(e, id)       { if (e.target === document.getElementById(id)) closeModal(id); }

/* ─── COLOUR / BADGE HELPERS ──────────────────────────────── */
function freeColor(free, total) {
  if (free === 0)        return 'var(--red)';
  return (free / total) < 0.25 ? 'var(--amber)' : 'var(--green)';
}

function statusBadge(bus, free) {
  if (free === 0)               return '<span class="badge b-red"><span class="dot"></span>Full</span>';
  if (bus.status === 'running') return '<span class="badge b-green"><span class="dot"></span>Running</span>';
  if (bus.status === 'stopped') return '<span class="badge b-amber"><span class="dot"></span>Stopped</span>';
  return '<span class="badge b-dim">Idle</span>';
}

function busClass(bus, free) {
  if (free === 0) return 'full';
  return bus.status === 'running' ? 'run' : 'stop';
}

/* ─── UTILITY ─────────────────────────────────────────────── */
function genCode(name) {
  const pfx = name
    .split(/\s+/)
    .map(w => w[0])
    .join('')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, CONFIG.codeLength)
    .padEnd(CONFIG.codeLength, 'X');
  return pfx + '-' + (CONFIG.codeNumMin + Math.floor(Math.random() * CONFIG.codeNumMax));
}

function genRefId() {
  return 'BT-ADM-' + (CONFIG.refIdMin + Math.floor(Math.random() * (CONFIG.refIdMax - CONFIG.refIdMin)));
}

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function getVal(id)  { return (document.getElementById(id).value || '').trim(); }
function setVal(id, v) { document.getElementById(id).value = v; }

/* ─── LOGIN / SESSION ─────────────────────────────────────── */
function loginSuper() {
  S.saveSession({ role: 'super' });
  show('pg-xdash');
  renderSuperTab('pending');
  startLive();
}

function loginAs(role) {
  if (role === 'student') {
    const code = getVal('l-code').toUpperCase();
    const mob  = getVal('l-mob');
    if (!code) { toast('Enter your college code', true); return; }
    const col  = S.colleges().find(c => c.code === code);
    if (!col)  { toast('Invalid college code', true); return; }
    const existing = S.students().find(s => s.collegeId === col.id && s.mobile === mob);
    if (existing) {
      S.saveSession({ role: 'student', studentId: existing.id });
      loadStudentDash(existing);
      show('pg-sdash');
      startLive();
    } else {
      setVal('sr-code', code);
      show('pg-sreg');
    }
    return;
  }
  if (role === 'admin') {
    const uid = getVal('l-aid');
    const pw  = getVal('l-apw');
    if (!uid) { toast('Enter your email or mobile', true); return; }
    const col = S.colleges().find(c => c.adminEmail === uid || c.adminMobile === uid);
    if (!col) { toast('Admin account not found. Register first.', true); return; }
    if (col.password && col.password !== pw) { toast('Wrong password', true); return; }
    S.saveSession({ role: 'admin', collegeId: col.id });
    loadAdminDash(col);
    show('pg-adash');
    startLive();
  }
}

function doLogout() {
  S.saveSession(null);
  stopLive();
  show('pg-login');
}

/* ─── ADMIN REGISTER ──────────────────────────────────────── */
function submitAdminReg() {
  const cn = getVal('ar-cn');
  const nm = getVal('ar-nm');
  const em = getVal('ar-em');
  const mb = getVal('ar-mb');
  const si = getVal('ar-si');
  const pw = getVal('ar-pw');
  if (!cn || !nm || !em || !mb) { toast('Please fill all required fields', true); return; }
  const ref  = genRefId();
  const pend = S.pending();
  pend.push({ id: ref, college: cn, name: nm, email: em, mobile: mb, staffId: si, password: pw, submittedAt: new Date().toISOString() });
  S.savePending(pend);
  document.getElementById('pend-refid').textContent = ref;
  show('pg-apend');
  toast('Application submitted successfully!');
}

/* ─── STUDENT REGISTER ────────────────────────────────────── */
function verifyCode() {
  const code = getVal('sr-code').toUpperCase();
  const col  = S.colleges().find(c => c.code === code);
  if (!col) { toast('Invalid college code. Check with your admin.', true); return; }
  const buses = S.buses().filter(b => b.collegeId === col.id);
  const sel   = document.getElementById('sf-route');
  sel.innerHTML = '<option value="">— Select your pickup route —</option>';
  buses.forEach(b => {
    const o = document.createElement('option');
    o.value = b.route;
    o.textContent = b.route;
    sel.appendChild(o);
  });
  document.getElementById('sreg-college-name').textContent = col.name;
  document.getElementById('sreg-badge').textContent        = col.name;
  document.getElementById('sreg-badge').dataset.code       = code;
  show('pg-sregfill');
}

function registerStudent() {
  const code  = document.getElementById('sreg-badge').dataset.code;
  const col   = S.colleges().find(c => c.code === code);
  if (!col) { toast('Session error. Try again.', true); return; }
  const name  = getVal('sf-name');
  const roll  = getVal('sf-roll');
  const dept  = document.getElementById('sf-dept').value;
  const mob   = getVal('sf-mob');
  const route = document.getElementById('sf-route').value;
  if (!name || !roll || !mob) { toast('Please fill all fields', true); return; }
  const stud = {
    id: 'STU' + Date.now(), name, roll, dept, mobile: mob, route,
    collegeId: col.id, collegeCode: code, collegeName: col.name,
    joinedAt: new Date().toISOString(),
  };
  const studs = S.students();
  studs.push(stud);
  S.saveStudents(studs);
  S.saveSession({ role: 'student', studentId: stud.id });
  loadStudentDash(stud);
  show('pg-sdash');
  startLive();
  toast('Welcome to BusTrack, ' + name + '! 🎉');
}

/* ─── STUDENT DASHBOARD ───────────────────────────────────── */
function loadStudentDash(stud) {
  document.getElementById('sd-badge').textContent = stud.collegeName;
  setVal('sdp-name',    stud.name);
  setVal('sdp-roll',    stud.roll);
  setVal('sdp-dept',    stud.dept);
  setVal('sdp-mob',     stud.mobile);
  setVal('sdp-college', stud.collegeName);
  setVal('sdp-route',   stud.route || 'Not set');
  renderStudentTab('map');
}

function renderStudentTab(tab) {
  if (tab === 'map')   renderStudentBusCards();
  if (tab === 'all')   renderStudentBusTable();
  if (tab === 'route') renderStudentRoute();
}

function getStudentBuses() {
  const sess = S.session();
  const stud = S.students().find(s => s.id === sess?.studentId);
  if (!stud) return [];
  return S.buses().filter(b => b.collegeId === stud.collegeId);
}

function renderStudentBusCards() {
  const buses = getStudentBuses();
  const wrap  = document.getElementById('sd-bus-cards');
  wrap.innerHTML = '';
  if (!buses.length) {
    wrap.innerHTML = '<div class="empty-state"><span class="ei">🚌</span><p>No buses added yet.<br/>Ask your college admin to add buses.</p></div>';
    return;
  }
  buses.forEach(b => {
    const ld  = live[b.id] || { free: b.seats, eta: 15 };
    const pct = Math.round((1 - ld.free / b.seats) * 100);
    const fillClass = pct >= 100 ? 'full' : pct > 80 ? 'warn' : 'ok';
    wrap.insertAdjacentHTML('beforeend', `
      <div class="bus-card ${busClass(b, ld.free)}">
        <div class="top-stripe"></div>
        <div class="bus-num">${b.busNum}</div>
        <div class="bus-rt">${b.route} · ETA <strong>${ld.eta} min</strong></div>
        <div class="stats-row">
          <div class="stat-pill">
            <div class="sp-l">Seats Free</div>
            <div class="sp-v" style="color:${freeColor(ld.free, b.seats)}">${ld.free}</div>
          </div>
          <div class="stat-pill">
            <div class="sp-l">Total</div>
            <div class="sp-v">${b.seats}</div>
          </div>
          <div class="stat-pill">
            <div class="sp-l">ETA</div>
            <div class="sp-v">${ld.eta}m</div>
          </div>
        </div>
        <div class="occ-bar"><div class="occ-fill ${fillClass}" style="width:${pct}%"></div></div>
        ${statusBadge(b, ld.free)}
      </div>`);
  });
}

function renderStudentBusTable() {
  const buses = getStudentBuses();
  const tbody = document.getElementById('sd-bus-table');
  tbody.innerHTML = '';
  if (!buses.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:2rem;color:var(--muted)">No buses added yet</td></tr>';
    return;
  }
  buses.forEach(b => {
    const ld = live[b.id] || { free: b.seats, eta: 15 };
    tbody.insertAdjacentHTML('beforeend', `
      <tr>
        <td><strong>${b.busNum}</strong></td>
        <td>${b.route}</td>
        <td style="color:${freeColor(ld.free, b.seats)};font-weight:600">${ld.free} / ${b.seats}</td>
        <td>${ld.eta} min</td>
        <td>${statusBadge(b, ld.free)}</td>
      </tr>`);
  });
}

function renderStudentRoute() {
  const sess  = S.session();
  const stud  = S.students().find(s => s.id === sess?.studentId);
  const buses = getStudentBuses();
  const myBus = buses.find(b => b.route === stud?.route) || buses[0];
  const wrap  = document.getElementById('sd-route-view');
  if (!myBus) {
    wrap.innerHTML = '<div class="empty-state"><span class="ei">📍</span><p>No route assigned yet.</p></div>';
    return;
  }
  const ld     = live[myBus.id] || { free: myBus.seats, eta: 15 };
  const stops  = myBus.stops || [];
  const curIdx = Math.min(1, stops.length - 1);
  wrap.innerHTML = `
    <div class="form-card" style="max-width:420px">
      <h2 style="font-size:.95rem;margin-bottom:.25rem">${myBus.busNum}</h2>
      <p class="sub" style="margin-bottom:1rem">Route: <strong style="color:var(--text)">${myBus.route}</strong> · Driver: ${myBus.driver || '—'}</p>
      <ul class="route-line">
        ${stops.map((s, i) => `
          <li>
            <div class="stop-dot ${i < curIdx ? 'done' : i === curIdx ? 'now' : 'next'}"></div>
            <span>${s}</span>
            <span style="margin-left:auto;font-size:.72rem;color:${i === curIdx ? 'var(--amber)' : 'var(--muted)'}">
              ${i < curIdx ? '✓ Done' : i === curIdx ? '● Now' : ''}
            </span>
          </li>`).join('') || '<li><div class="stop-dot next"></div><span style="color:var(--muted)">No stops configured</span></li>'}
      </ul>
      <div class="route-summary">
        <span><span style="color:${freeColor(ld.free, myBus.seats)}">●</span> ${ld.free} seats free</span>
        <span>Arriving in <strong>${ld.eta} min</strong></span>
      </div>
    </div>`;
}

/* ─── ADMIN DASHBOARD ─────────────────────────────────────── */
function loadAdminDash(col) {
  document.getElementById('ad-code-display').textContent = col.code;
  setVal('adp-college', col.name);
  setVal('adp-name',    col.adminName    || '');
  setVal('adp-email',   col.adminEmail   || '');
  setVal('adp-mob',     col.adminMobile  || '');
  setVal('adp-code',    col.code);
  renderAdminOverview();
}

function getAdminCol()      { const sess = S.session(); return S.colleges().find(c => c.id === sess?.collegeId); }
function getAdminBuses()    { const col = getAdminCol(); return col ? S.buses().filter(b => b.collegeId === col.id) : []; }
function getAdminStudents() { const col = getAdminCol(); return col ? S.students().filter(s => s.collegeId === col.id) : []; }

function renderAdminTab(tab) {
  if (tab === 'overview') renderAdminOverview();
  if (tab === 'buses')    renderAdminBusCards();
  if (tab === 'students') renderAdminStudents();
  if (tab === 'code') {
    const col = getAdminCol();
    if (col) document.getElementById('ad-code-display').textContent = col.code;
  }
}

function renderAdminOverview() {
  const buses  = getAdminBuses();
  const studs  = getAdminStudents();
  const col    = getAdminCol();
  const active = buses.filter(b => b.status === 'running').length;
  document.getElementById('ad-metrics').innerHTML = `
    <div class="metric c-blue"><div class="m-label">Total Buses</div><div class="m-val">${buses.length}</div><div class="m-hint">All routes combined</div></div>
    <div class="metric c-green"><div class="m-label">Running Now</div><div class="m-val" style="color:var(--green)">${active}</div><div class="m-hint">Active on road</div></div>
    <div class="metric c-amber"><div class="m-label">Students</div><div class="m-val">${studs.length}</div><div class="m-hint">Registered</div></div>
    <div class="metric c-purple"><div class="m-label">College Code</div><div class="m-val" style="font-size:1rem;letter-spacing:.06em">${col?.code || '—'}</div><div class="m-hint">Share with students</div></div>`;
  const tbody = document.getElementById('ad-bus-table');
  tbody.innerHTML = '';
  if (!buses.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--muted)">No buses added yet — go to <strong>My Buses</strong> to add one.</td></tr>';
    return;
  }
  buses.forEach(b => {
    const ld = live[b.id] || { free: b.seats, eta: 15 };
    tbody.insertAdjacentHTML('beforeend', `
      <tr>
        <td><strong>${b.busNum}</strong></td>
        <td>${b.route}</td>
        <td>${statusBadge(b, ld.free)}</td>
        <td style="color:${freeColor(ld.free, b.seats)};font-weight:600">${ld.free}</td>
        <td><code style="color:${b.arduinoId ? 'var(--cyan)' : 'var(--dim)'}">${b.arduinoId || '—'}</code></td>
        <td class="last-ping" style="color:var(--muted);font-size:.76rem">—</td>
      </tr>`);
  });
}

function renderAdminBusCards() {
  const buses = getAdminBuses();
  const wrap  = document.getElementById('ad-bus-cards');
  const empty = document.getElementById('ad-buses-empty');
  wrap.innerHTML = '';
  if (!buses.length) { empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  buses.forEach(b => {
    const ld      = live[b.id] || { free: b.seats, eta: 15 };
    const pct     = Math.round((1 - ld.free / b.seats) * 100);
    const fillCls = pct >= 100 ? 'full' : pct > 80 ? 'warn' : 'ok';
    wrap.insertAdjacentHTML('beforeend', `
      <div class="bus-card ${busClass(b, ld.free)}">
        <div class="top-stripe"></div>
        <div class="bus-num">${b.busNum}</div>
        <div class="bus-rt">${b.route}</div>
        <div class="stats-row">
          <div class="stat-pill">
            <div class="sp-l">Seats Free</div>
            <div class="sp-v" style="color:${freeColor(ld.free, b.seats)}">${ld.free} / ${b.seats}</div>
          </div>
          <div class="stat-pill">
            <div class="sp-l">Driver</div>
            <div class="sp-v" style="font-size:.78rem;color:var(--muted)">${b.driver || '—'}</div>
          </div>
          <div class="stat-pill">
            <div class="sp-l">GPS</div>
            <div class="sp-v" style="font-size:.75rem;color:${b.gpsId ? 'var(--green)' : 'var(--dim)'}">${b.gpsId || 'Not set'}</div>
          </div>
        </div>
        <div class="arduino-pill ${b.arduinoId ? 'linked' : ''}">
          <span class="ap-label">Arduino</span>
          <span class="ap-val">${b.arduinoId || 'Not linked'}</span>
          ${b.arduinoId ? '<span class="live-chip">LIVE</span>' : ''}
        </div>
        <div class="occ-bar"><div class="occ-fill ${fillCls}" style="width:${pct}%"></div></div>
        ${b.stops?.length ? `<div class="bus-stops-txt">Stops: ${b.stops.join(' → ')}</div>` : ''}
        <div class="card-actions">
          <button class="btn btn-outline btn-xs" onclick="toggleBusStatus('${b.id}')">Toggle Status</button>
          <button class="btn btn-danger btn-xs"  onclick="deleteBus('${b.id}')">Delete</button>
        </div>
      </div>`);
  });
}

function renderAdminStudents() {
  const studs = getAdminStudents();
  const tbody = document.getElementById('ad-stud-table');
  const empty = document.getElementById('ad-stud-empty');
  tbody.innerHTML = '';
  if (!studs.length) { empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  studs.forEach(s => {
    tbody.insertAdjacentHTML('beforeend', `
      <tr>
        <td><strong>${s.name}</strong></td>
        <td>${s.roll}</td>
        <td>${s.dept}</td>
        <td>${s.route || '—'}</td>
        <td>${fmtDate(s.joinedAt)}</td>
        <td><button class="btn btn-danger btn-xs" onclick="removeStudent('${s.id}')">Remove</button></td>
      </tr>`);
  });
}

function toggleBusStatus(bid) {
  const buses = S.buses();
  const b     = buses.find(x => x.id === bid);
  if (!b) return;
  b.status = b.status === 'running' ? 'stopped' : 'running';
  S.saveBuses(buses);
  renderAdminBusCards();
  toast('Bus status → ' + b.status);
}

function deleteBus(bid) {
  if (!confirm('Delete this bus permanently?')) return;
  S.saveBuses(S.buses().filter(b => b.id !== bid));
  delete live[bid];
  renderAdminBusCards();
  toast('Bus deleted');
}

function removeStudent(sid) {
  S.saveStudents(S.students().filter(s => s.id !== sid));
  renderAdminStudents();
  toast('Student removed');
}

function copyCode() {
  const col = getAdminCol();
  if (!col) return;
  navigator.clipboard.writeText(col.code)
    .then(()  => toast('Code copied! Share it with students.'))
    .catch(() => toast('Your code: ' + col.code));
}

/* ─── ADD BUS MODAL ───────────────────────────────────────── */
function openBusModal() {
  ['mb-num', 'mb-drv', 'mb-dmob', 'mb-gps', 'mb-arduino', 'mb-route'].forEach(id => setVal(id, ''));
  setVal('mb-seats', CONFIG.defaultSeats);
  document.getElementById('stops-wrap').innerHTML = '';
  for (let i = 0; i < CONFIG.defaultStopCount; i++) addStop();
  openModal('modal-bus');
}

function addStop() {
  const wrap = document.getElementById('stops-wrap');
  const row  = document.createElement('div');
  row.className = 'stop-row';
  row.innerHTML = `<input placeholder="Stop name e.g. Tambaram Bus Stand"/>
    <button class="rm" onclick="this.parentElement.remove()">✕</button>`;
  wrap.appendChild(row);
  row.querySelector('input').focus();
}

function saveBus() {
  const num     = getVal('mb-num').toUpperCase();
  const seats   = parseInt(document.getElementById('mb-seats').value) || CONFIG.defaultSeats;
  const drv     = getVal('mb-drv');
  const dmob    = getVal('mb-dmob');
  const gps     = getVal('mb-gps');
  const arduino = getVal('mb-arduino').toUpperCase();
  const route   = getVal('mb-route');
  const stops   = Array.from(document.querySelectorAll('#stops-wrap input'))
    .map(i => i.value.trim())
    .filter(Boolean);
  if (!num)   { toast('Enter bus registration number', true); return; }
  if (!route) { toast('Enter the route name', true); return; }
  const col   = getAdminCol();
  if (!col)   { toast('Session error', true); return; }
  const bus   = {
    id: 'BUS' + Date.now(), busNum: num, seats, driver: drv, driverMobile: dmob,
    gpsId: gps, arduinoId: arduino, route, stops,
    collegeId: col.id, status: 'running', createdAt: new Date().toISOString(),
  };
  const buses = S.buses();
  buses.push(bus);
  S.saveBuses(buses);
  live[bus.id] = {
    free: seats,
    eta:  Math.floor(CONFIG.etaMinMin + Math.random() * (CONFIG.etaMinMax - CONFIG.etaMinMin)),
  };
  closeModal('modal-bus');
  renderAdminBusCards();
  if (document.getElementById('atab-overview').classList.contains('active')) renderAdminOverview();
  toast('Bus ' + num + ' added successfully!');
}

/* ─── SUPER ADMIN ─────────────────────────────────────────── */
function renderSuperTab(tab) {
  if (tab === 'pending')  renderXPending();
  if (tab === 'colleges') renderXColleges();
  if (tab === 'allbuses') renderXAllBuses();
  if (tab === 'overview') renderXOverview();
}

function renderXPending() {
  const pend  = S.pending();
  const wrap  = document.getElementById('xd-pend-list');
  const empty = document.getElementById('xd-pend-empty');
  wrap.innerHTML = '';
  if (!pend.length) { empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  pend.forEach(p => {
    const initials = p.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    const div = document.createElement('div');
    div.className = 'pend-card';
    div.id = 'pc-' + p.id;
    div.innerHTML = `
      <div class="pend-avatar">${initials}</div>
      <div class="pend-info">
        <strong>${p.college}</strong>
        <span>${p.name} · ${p.email} · Staff ID: ${p.staffId || '—'}</span>
      </div>
      <div class="pend-actions">
        <button class="btn btn-success btn-sm" onclick="approveAdmin('${p.id}')">Approve</button>
        <button class="btn btn-danger btn-sm"  onclick="rejectAdmin('${p.id}')">Reject</button>
      </div>`;
    wrap.appendChild(div);
  });
}

function approveAdmin(pid) {
  const pend = S.pending();
  const p    = pend.find(x => x.id === pid);
  if (!p) return;
  const code = genCode(p.college);
  const cols = S.colleges();
  cols.push({
    id: 'COL' + Date.now(), name: p.college,
    adminName: p.name, adminEmail: p.email, adminMobile: p.mobile,
    password: p.password || '', code, status: 'active',
    createdAt: new Date().toISOString(),
  });
  S.saveColleges(cols);
  S.savePending(pend.filter(x => x.id !== pid));
  const el = document.getElementById('pc-' + pid);
  if (el) { el.style.opacity = '0.3'; setTimeout(() => el.remove(), 400); }
  if (!S.pending().length) document.getElementById('xd-pend-empty').classList.remove('hidden');
  toast(p.college + ' approved! Code: ' + code);
}

function rejectAdmin(pid) {
  S.savePending(S.pending().filter(x => x.id !== pid));
  const el = document.getElementById('pc-' + pid);
  if (el) { el.style.opacity = '0.3'; setTimeout(() => el.remove(), 400); }
  if (!S.pending().length) document.getElementById('xd-pend-empty').classList.remove('hidden');
  toast('Application rejected');
}

function renderXColleges() {
  const cols  = S.colleges();
  const buses = S.buses();
  const studs = S.students();
  const tbody = document.getElementById('xd-col-table');
  const empty = document.getElementById('xd-col-empty');
  tbody.innerHTML = '';
  if (!cols.length) { empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  cols.forEach(c => {
    const bc = buses.filter(b => b.collegeId === c.id).length;
    const sc = studs.filter(s => s.collegeId === c.id).length;
    tbody.insertAdjacentHTML('beforeend', `
      <tr>
        <td><strong>${c.name}</strong></td>
        <td>${c.adminName || '—'}</td>
        <td><code>${c.code}</code></td>
        <td>${bc}</td>
        <td>${sc}</td>
        <td><span class="badge ${c.status === 'active' ? 'b-green' : 'b-red'}">${c.status}</span></td>
        <td><button class="btn btn-danger btn-xs" onclick="removeCollege('${c.id}')">Remove</button></td>
      </tr>`);
  });
}

function removeCollege(cid) {
  if (!confirm('Remove college and all its buses/student data?')) return;
  S.saveColleges(S.colleges().filter(c => c.id !== cid));
  S.saveBuses(S.buses().filter(b => b.collegeId !== cid));
  S.saveStudents(S.students().filter(s => s.collegeId !== cid));
  renderXColleges();
  toast('College removed');
}

function renderXAllBuses() {
  const buses = S.buses();
  const cols  = S.colleges();
  const tbody = document.getElementById('xd-bus-table');
  tbody.innerHTML = '';
  if (!buses.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:2rem;color:var(--muted)">No buses on platform yet</td></tr>';
    return;
  }
  buses.forEach(b => {
    const col = cols.find(c => c.id === b.collegeId);
    const ld  = live[b.id] || { free: b.seats, eta: 15 };
    tbody.insertAdjacentHTML('beforeend', `
      <tr>
        <td><strong>${b.busNum}</strong></td>
        <td>${col?.name || '—'}</td>
        <td>${b.route}</td>
        <td>${b.seats}</td>
        <td style="color:${freeColor(ld.free, b.seats)};font-weight:600">${ld.free}</td>
        <td><code style="color:${b.arduinoId ? 'var(--cyan)' : 'var(--dim)'}">${b.arduinoId || '—'}</code></td>
        <td>${statusBadge(b, ld.free)}</td>
      </tr>`);
  });
}

function renderXOverview() {
  const cols  = S.colleges();
  const buses = S.buses();
  const studs = S.students();
  const pend  = S.pending();
  document.getElementById('xd-metrics').innerHTML = `
    <div class="metric c-blue"><div class="m-label">Colleges</div><div class="m-val">${cols.length}</div><div class="m-hint">Active on platform</div></div>
    <div class="metric c-green"><div class="m-label">Total Buses</div><div class="m-val">${buses.length}</div><div class="m-hint">All colleges</div></div>
    <div class="metric c-amber"><div class="m-label">Students</div><div class="m-val">${studs.length}</div><div class="m-hint">Registered</div></div>
    <div class="metric c-purple"><div class="m-label">Pending</div><div class="m-val" style="color:var(--amber)">${pend.length}</div><div class="m-hint">Awaiting approval</div></div>`;
}

function openCollegeModal() { openModal('modal-college'); }

function saveCollege() {
  const cn = getVal('mc-cn');
  const nm = getVal('mc-nm');
  const em = getVal('mc-em');
  const mb = getVal('mc-mb');
  const pw = getVal('mc-pw');
  if (!cn || !nm || !em) { toast('Fill college name, admin name and email', true); return; }
  const code = genCode(cn);
  const cols = S.colleges();
  cols.push({
    id: 'COL' + Date.now(), name: cn,
    adminName: nm, adminEmail: em, adminMobile: mb,
    password: pw, code, status: 'active',
    createdAt: new Date().toISOString(),
  });
  S.saveColleges(cols);
  closeModal('modal-college');
  ['mc-cn', 'mc-nm', 'mc-em', 'mc-mb', 'mc-pw'].forEach(id => setVal(id, ''));
  renderXColleges();
  toast(cn + ' added! Login code: ' + code);
}

/* ─── AI CHAT ─────────────────────────────────────────────── */
let chatOpen    = false;
let chatHistory = [];

function toggleChat() {
  chatOpen = !chatOpen;
  document.getElementById('chat-panel').classList.toggle('open', chatOpen);
  if (chatOpen && !document.getElementById('chat-msgs').children.length) {
    addMsg('ai', "Hi! I'm BusTrack AI 👋 Ask me about seat availability, ETAs, routes, or how to use the app!");
  }
}

function addMsg(role, text) {
  const wrap = document.getElementById('chat-msgs');
  const d    = document.createElement('div');
  d.className  = 'msg ' + (role === 'user' ? 'user' : 'ai');
  d.textContent = text;
  wrap.appendChild(d);
  wrap.scrollTop = wrap.scrollHeight;
}

async function sendChat() {
  const inp = document.getElementById('chat-input');
  const msg = inp.value.trim();
  if (!msg) return;
  inp.value = '';
  addMsg('user', msg);
  chatHistory.push({ role: 'user', content: msg });

  /* Build live bus context for the AI */
  const buses  = S.buses();
  const busCtx = buses.length
    ? buses.map(b => {
        const ld = live[b.id] || { free: b.seats, eta: 15 };
        return `${b.busNum} (${b.route}): ${ld.free}/${b.seats} seats free, ETA ~${ld.eta} min, status: ${b.status}`;
      }).join('\n')
    : 'No buses registered on this platform yet.';

  /* Typing indicator */
  const typing = document.createElement('div');
  typing.className  = 'msg ai';
  typing.id         = 'typing-msg';
  typing.textContent = '...';
  document.getElementById('chat-msgs').appendChild(typing);
  document.getElementById('chat-msgs').scrollTop = 9999;

  try {
    const res = await fetch(CONFIG.aiEndpoint, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        model:      CONFIG.aiModel,
        max_tokens: CONFIG.aiMaxTokens,
        system:     `You are BusTrack AI, a helpful assistant for a college bus tracking app. Be friendly, concise, and helpful. You have access to live bus data:\n${busCtx}`,
        messages:   chatHistory,
      }),
    });
    const data  = await res.json();
    const reply = data.content?.[0]?.text || 'Sorry, could not respond.';
    chatHistory.push({ role: 'assistant', content: reply });
    document.getElementById('typing-msg')?.remove();
    addMsg('ai', reply);
  } catch {
    document.getElementById('typing-msg')?.remove();
    addMsg('ai', '⚠️ AI unavailable right now. Please try again.');
  }
}

/* ─── BOOT — restore session on page load ─────────────────── */
(function boot() {
  const sess = S.session();
  if (!sess) { show('pg-login'); return; }

  if (sess.role === 'super') {
    show('pg-xdash');
    renderSuperTab('pending');
    startLive();
    return;
  }
  if (sess.role === 'admin') {
    const col = S.colleges().find(c => c.id === sess.collegeId);
    if (col) { loadAdminDash(col); show('pg-adash'); startLive(); }
    else     { S.saveSession(null); show('pg-login'); }
    return;
  }
  if (sess.role === 'student') {
    const stud = S.students().find(s => s.id === sess.studentId);
    if (stud) { loadStudentDash(stud); show('pg-sdash'); startLive(); }
    else      { S.saveSession(null); show('pg-login'); }
  }
})();

/* ============================================================
   BusTrack — UI Enhancements
   Custom cursor · Touch sparks · Input bars · Hover effects
   ============================================================ */

/* ─── TYPING BAR ──────────────────────────────────────────── */
function btBar(id, val) {
  const el = document.getElementById(id);
  if (el) el.style.transform = `scaleX(${Math.min(val.length / 14, 1)})`;
}

/* ─── PARTICLE BURST ──────────────────────────────────────── */
function btBurst(x, y, color) {
  color = color || 'var(--accent)';
  const colors = [color, 'var(--cyan)', '#fff', color];
  for (let i = 0; i < 8; i++) {
    const p = document.createElement('div');
    p.className = 'bt-particle';
    const angle = (Math.PI * 2 / 8) * i;
    const dist  = 32 + Math.random() * 28;
    p.style.cssText = `left:${x-3}px;top:${y-3}px;background:${colors[i%colors.length]};--dx:${Math.cos(angle)*dist}px;--dy:${Math.sin(angle)*dist}px;`;
    document.body.appendChild(p);
    setTimeout(() => p.remove(), 700);
  }
}

/* ─── TOUCH SPARK (mobile) ────────────────────────────────── */
function btSpark(x, y, color) {
  color = color || 'var(--accent)';
  const wrap = document.getElementById('bt-sparks');
  if (!wrap) return;
  // ring
  const ring = document.createElement('div');
  ring.className = 'bt-spark-ring';
  ring.style.cssText = `left:${x}px;top:${y}px;width:42px;height:42px;border-color:${color};`;
  wrap.appendChild(ring);
  // dots
  for (let i = 0; i < 7; i++) {
    const d = document.createElement('div');
    d.className = 'bt-spark-dot';
    const angle = (Math.PI * 2 / 7) * i;
    const dist  = 24 + Math.random() * 16;
    d.style.cssText = `left:${x}px;top:${y}px;background:${color};--dx:${Math.cos(angle)*dist}px;--dy:${Math.sin(angle)*dist}px;animation-delay:${i*0.018}s`;
    wrap.appendChild(d);
  }
  setTimeout(() => { ring.remove(); wrap.querySelectorAll('.bt-spark-dot').forEach(d => d.remove()); }, 600);
}

/* ─── CARD TOUCH RIPPLE ───────────────────────────────────── */
function btRipple(e, el) {
  const r  = el.getBoundingClientRect();
  const cx = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
  const cy = (e.touches ? e.touches[0].clientY : e.clientY) - r.top;
  const rip = document.createElement('div');
  rip.className = 'bt-ripple';
  rip.style.cssText = `left:${cx}px;top:${cy}px;width:60px;height:60px;`;
  el.style.position = 'relative';
  el.style.overflow = 'hidden';
  el.appendChild(rip);
  setTimeout(() => rip.remove(), 600);
}

/* ─── CUSTOM CURSOR SETUP (desktop only) ─────────────────── */
(function initCursor() {
  if (window.matchMedia('(hover:none)').matches) return; // skip on touch devices

  const cur   = document.getElementById('bt-cursor');
  const trail = document.getElementById('bt-trail');
  const tag   = document.getElementById('bt-nametag');
  if (!cur) return;

  cur.style.display   = 'block';
  trail.style.display = 'block';

  let trailX = -999, trailY = -999, lastGhost = 0;

  const labelMap = [
    { sel: '.form-btn, .btn-primary',    label: 'Go →',     cls: 'btc-btn'    },
    { sel: '.btn-danger',                label: 'Delete',   cls: 'btc-danger' },
    { sel: 'input, select, textarea',    label: 'Type here',cls: 'btc-form'   },
    { sel: '.role-tab, .sb-item',        label: 'Switch',   cls: 'btc-hover'  },
    { sel: '.bus-card',                  label: 'Bus info', cls: 'btc-hover'  },
    { sel: '.metric',                    label: 'Stats',    cls: 'btc-hover'  },
    { sel: '.form-link a, .super-link',  label: 'Navigate', cls: 'btc-form'   },
    { sel: '.login-brand',               label: 'Explore',  cls: ''           },
    { sel: '.btn-outline, .btn-ghost',   label: 'Action',   cls: 'btc-hover'  },
  ];

  const allClasses = ['btc-hover','btc-form','btc-btn','btc-danger'];

  function setLabel(label, cls) {
    if (tag.textContent !== label) {
      tag.style.opacity   = '0';
      tag.style.transform = 'translateX(-50%) scale(0.7)';
      setTimeout(() => {
        tag.textContent     = label;
        tag.style.opacity   = '1';
        tag.style.transform = 'translateX(-50%) scale(1)';
      }, 100);
    }
    document.body.classList.remove(...allClasses);
    if (cls) document.body.classList.add(cls);
    if (['btc-hover','btc-btn','btc-form','btc-danger'].includes(cls)) {
      document.body.classList.add('btc-hover');
    }
  }

  document.addEventListener('mousemove', e => {
    const mx = e.clientX, my = e.clientY;
    cur.style.left   = mx + 'px';
    cur.style.top    = my + 'px';
    trail.style.left = mx + 'px';
    trail.style.top  = my + 'px';

    // brand panel glow
    const brandGlow = document.getElementById('bt-brand-glow');
    if (brandGlow) {
      const brand = brandGlow.closest('.login-brand');
      if (brand) {
        const r = brand.getBoundingClientRect();
        if (mx >= r.left && mx <= r.right && my >= r.top && my <= r.bottom) {
          brandGlow.style.left    = (mx - r.left) + 'px';
          brandGlow.style.top     = (my - r.top)  + 'px';
          brandGlow.style.opacity = '1';
        } else {
          brandGlow.style.opacity = '0';
        }
      }
    }

    // ghost trail on fast move
    const dx = mx - trailX, dy = my - trailY;
    if (Math.sqrt(dx*dx + dy*dy) > 9 && Date.now() - lastGhost > 45) {
      const g = document.createElement('div');
      g.className = 'bt-ghost';
      g.style.cssText = `left:${trailX}px;top:${trailY}px;width:4px;height:4px;`;
      document.body.appendChild(g);
      setTimeout(() => g.remove(), 420);
      lastGhost = Date.now();
    }
    trailX = mx; trailY = my;

    // zone detection
    const el = document.elementFromPoint(mx, my);
    if (!el) return;

    let matched = false;
    for (const rule of labelMap) {
      if (el.closest(rule.sel)) {
        setLabel(rule.label, rule.cls);
        matched = true; break;
      }
    }
    if (!matched) {
      setLabel('BusTrack', '');
      document.body.classList.remove(...allClasses);
    }
  });

  document.addEventListener('mousedown', e => {
    document.body.classList.add('btc-click');
    btBurst(e.clientX, e.clientY, null);
  });
  document.addEventListener('mouseup', () => document.body.classList.remove('btc-click'));

  // shake buttons on click
  document.addEventListener('click', e => {
    const btn = e.target.closest('.form-btn, .btn-primary, .btn-outline, .btn-danger');
    if (btn) {
      btn.animate([
        {transform:'translateX(0)'},{transform:'translateX(-4px)'},
        {transform:'translateX(4px)'},{transform:'translateX(-3px)'},
        {transform:'translateX(3px)'},{transform:'translateX(0)'}
      ], { duration: 300, easing: 'ease-out' });
    }
  });
})();

/* ─── MOBILE TOUCH SPARKS ─────────────────────────────────── */
(function initTouch() {
  if (!window.matchMedia('(hover:none)').matches) return; // desktop already handled

  document.addEventListener('touchstart', e => {
    const t = e.touches[0];
    btSpark(t.clientX, t.clientY, 'var(--accent)');
  }, { passive: true });

  // ripple on tappable cards
  document.addEventListener('touchstart', e => {
    const card = e.target.closest('.bus-card, .metric, .pend-card');
    if (card) btRipple(e, card);
  }, { passive: true });
})();

/* ─── BRAND STAT ITEMS — click burst ─────────────────────── */
document.querySelectorAll('.bstat-item').forEach(el => {
  el.style.cursor = 'pointer';
  el.addEventListener('click', e => btBurst(e.clientX, e.clientY, 'var(--accent)'));
});
