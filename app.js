'use strict';
// Sit-Up & Push-Up Timer — beep every N seconds, count goes up by 1 at each beep, Stop when you can't keep up.
// All data stays on the device (localStorage). Export/Import JSON for backups.

const KEY = 'situp-timer-v1';
const VERSION = '5 · Squats';
const PRESETS = [3, 4, 5, 6, 7, 8, 10, 12, 15];
const DEFAULT_SETTINGS = { exercise: 'situp', thresholds: { situp: 5, pushup: 5, squat: 5 }, readySecs: 5, volume: 0.9, accentEvery: 10, pitch: 880 };
// Each exercise has its own interval, history, bests and streak.
const EX = {
  situp: { name: 'Sit-ups', one: 'sit-up', many: 'sit-ups' },
  pushup: { name: 'Push-ups', one: 'push-up', many: 'push-ups' },
  squat: { name: 'Squats', one: 'squat', many: 'squats' },
};

// ---------- storage ----------
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY)) || {};
    const st = { ...DEFAULT_SETTINGS, ...(d.settings || {}) };
    // migrate v1 (sit-ups only): one global threshold, sessions without an exercise
    st.thresholds = { ...DEFAULT_SETTINGS.thresholds, ...(st.thresholds || {}) };
    if (typeof st.threshold === 'number') { st.thresholds.situp = st.threshold; delete st.threshold; }
    if (!EX[st.exercise]) st.exercise = 'situp';
    const sessions = (Array.isArray(d.sessions) ? d.sessions : []).map((x) => ({ exercise: 'situp', ...x }));
    return { sessions, settings: st };
  } catch { return { sessions: [], settings: structuredClone(DEFAULT_SETTINGS) }; }
}
let db = load();
function save() { localStorage.setItem(KEY, JSON.stringify(db)); }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// ---------- helpers ----------
const $ = (s) => document.querySelector(s);
const app = $('#app');
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const daysBetween = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400000);
const fmtDay = (k, opts = { month: 'short', day: 'numeric' }) => parseDay(k).toLocaleDateString(undefined, opts);
const fmtDur = (s) => { s = Math.round(s); const m = Math.floor(s / 60); return m ? `${m}:${pad(s % 60)}` : `${s}s`; };
const fmtSecs = (t) => `${+t}s`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2200); }

const curEx = () => db.settings.exercise;
const ex = (k = curEx()) => EX[k] || EX.situp;
const curThr = () => db.settings.thresholds[curEx()];
const mine = (e = curEx()) => db.sessions.filter((s) => s.exercise === e);
const sessionsFor = (thr, e = curEx()) => mine(e).filter((s) => s.threshold === thr).sort((a, b) => a.startedAt - b.startedAt);
const best = (list) => list.reduce((m, s) => (!m || s.count > m.count ? s : m), null);
const todays = () => mine().filter((s) => s.date === dayKey());
function dailyBest(list) { // [{date, count}] best per day, sorted
  const m = new Map();
  for (const s of list) if (!m.has(s.date) || m.get(s.date) < s.count) m.set(s.date, s.count);
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, count]) => ({ date, count }));
}
function streak() { // consecutive days with a session, ending today (or yesterday if today not done yet)
  const days = new Set(mine().map((s) => s.date));
  const d = new Date(); if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0; while (days.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null; }
function trend(list) { // avg of daily bests in last 7 days vs the 7 days before
  const db_ = dailyBest(list), today = dayKey();
  const recent = db_.filter((p) => daysBetween(p.date, today) < 7).map((p) => p.count);
  const prev = db_.filter((p) => { const d = daysBetween(p.date, today); return d >= 7 && d < 14; }).map((p) => p.count);
  return { recent: avg(recent), prev: avg(prev) };
}
function usedThresholds() { return [...new Set(mine().map((s) => s.threshold))].sort((a, b) => a - b); }

// ---------- audio ----------
let ctx = null, master = null;
function audio() {
  if (!ctx) {
    // Safari 17+: play even when the ring/silent switch is on
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    ctx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (ctx.state !== 'running') ctx.resume();
  // iOS unlock: play a silent buffer inside the tap
  const b = ctx.createBuffer(1, 1, 22050), src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.start(0);
  return ctx;
}
function newMaster() { master = ctx.createGain(); master.gain.value = 1; master.connect(ctx.destination); return master; }
function killMaster() { if (master) { try { master.gain.setValueAtTime(0, ctx.currentTime); master.disconnect(); } catch {} master = null; } }
function tone(t, freq, dur, vol, out = master || ctx.destination) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'sine'; o.frequency.value = freq;
  const v = Math.max(0.0002, vol);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.03);
}
function beep(t, kind) {
  const { volume: v, pitch: p } = db.settings;
  if (kind === 'ready') tone(t, p / 2, 0.12, v * 0.6);
  else if (kind === 'go') { tone(t, p * 1.5, 0.35, v); }
  else if (kind === 'accent') { tone(t, p * 1.5, 0.12, v); tone(t + 0.15, p * 1.5, 0.15, v); }
  else tone(t, p, 0.16, v);
}

// ---------- wake lock (keep screen on during a session) ----------
let wake = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) { wake = await navigator.wakeLock.request('screen'); }
    else if (!on && wake) { await wake.release(); wake = null; }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (run && document.visibilityState === 'visible') { keepAwake(true); if (ctx) ctx.resume(); } });

// ---------- views ----------
let view = 'home', histThr = null, run = null, lastSaved = null;
function go(v) { view = v; render(); window.scrollTo(0, 0); }
function render() { ({ home, run: runView, done, history, settings, help })[view](); }

function home() {
  const s = db.settings, thr = curThr(), E = ex();
  const list = sessionsFor(thr), pb = best(list), last = list[list.length - 1];
  const t = todays(), doneToday = t.length > 0, tBest = best(t);
  const st = streak();
  const custom = !PRESETS.includes(thr);
  app.innerHTML = `
    <div class="row spread"><div><h1>Rep Timer</h1><div class="muted small">${new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div></div>
      <div style="text-align:right"><div class="num" style="font-size:24px;font-weight:700">🔥 ${st}</div><div class="tiny muted">day streak</div></div></div>

    ${exSwitch()}

    <div class="card status ${doneToday ? 'done' : ''}"><span class="dot"></span><div>
      ${doneToday ? `<b>Done today</b> — ${tBest.count} ${tBest.count === 1 ? E.one : E.many} at ${fmtSecs(tBest.threshold)}${t.length > 1 ? ` <span class="muted small">(${t.length} sessions)</span>` : ''}`
                  : `<b>Not done yet today</b> <span class="muted small">— one session a day</span>`}
    </div></div>

    <h2>Beep every</h2>
    <div class="chips">
      ${PRESETS.map((p) => `<button class="chip ${p === thr ? 'on' : ''}" data-thr="${p}">${p}s</button>`).join('')}
      <button class="chip ${custom ? 'on' : ''}" data-thr="custom">${custom ? fmtSecs(thr) : 'Other…'}</button>
    </div>

    <div class="stats" style="margin-top:14px">
      <div class="stat"><div class="v">${pb ? pb.count : '—'}</div><div class="l">Best at ${fmtSecs(thr)}${pb ? ` · ${fmtDay(pb.date)}` : ''}</div></div>
      <div class="stat"><div class="v">${last ? last.count : '—'}</div><div class="l">Last at ${fmtSecs(thr)}${last ? ` · ${fmtDay(last.date)}` : ''}</div></div>
    </div>

    <div style="margin:18px 0 8px"><button class="primary big" id="start">Start · beep every ${fmtSecs(thr)}</button></div>
    <p class="tiny muted" style="text-align:center">Do one ${E.one} between beeps. Count goes up at each beep. Tap <b>Stop</b> when you can't keep up — the session is saved.</p>

    ${list.length ? `<div class="card chart"><div class="row spread"><b>Progress at ${fmtSecs(thr)}</b><span class="tiny muted">best per day</span></div>${chart(dailyBest(list).slice(-30))}</div>` : ''}

    ${!db.sessions.length ? `<button class="card newhere" id="help2"><b>New here?</b> <span class="muted">Read how it works and how your progress is saved ›</span></button>` : ''}
    <div class="tabs"><button class="ghost" id="hist"><span class="ti">📈</span>History</button><button class="ghost" id="help"><span class="ti">❓</span>How to use</button><button class="ghost" id="set"><span class="ti">⚙︎</span>Settings</button></div>`;

  app.querySelectorAll('[data-thr]').forEach((b) => b.onclick = () => {
    let v = b.dataset.thr;
    if (v === 'custom') {
      const ans = prompt('Seconds between beeps (1–60, decimals ok, e.g. 4.5):', custom ? thr : '');
      if (ans === null) return;
      v = Math.round(parseFloat(ans) * 10) / 10;
      if (!(v >= 1 && v <= 60)) return toast('Enter a number from 1 to 60');
    }
    db.settings.thresholds[curEx()] = +v; save(); render();
  });
  wireSwitch();
  $('#start').onclick = startRun;
  $('#hist').onclick = () => { histThr = thr; go('history'); };
  $('#set').onclick = () => go('settings');
  $('#help').onclick = () => go('help');
  if ($('#help2')) $('#help2').onclick = () => go('help');
}

// Sit-ups / Push-ups / Squats switch (a ✓ marks the ones done today)
function exSwitch() {
  const today = dayKey();
  return `<div class="seg" role="tablist">${Object.entries(EX).map(([k, e]) => {
    const done = db.sessions.some((s) => s.exercise === k && s.date === today);
    return `<button role="tab" aria-selected="${k === curEx()}" class="${k === curEx() ? 'on' : ''}" data-ex="${k}">${e.name}${done ? ' <span class="ck">✓</span>' : ''}</button>`;
  }).join('')}</div>`;
}
function wireSwitch(before) {
  app.querySelectorAll('[data-ex]').forEach((b) => b.onclick = () => {
    if (b.dataset.ex === curEx()) return;
    db.settings.exercise = b.dataset.ex; save(); if (before) before(); render();
  });
}

// ---------- the timer ----------
function startRun() {
  audio(); newMaster(); keepAwake(true);
  const T = curThr(), ready = db.settings.readySecs;
  const now = ctx.currentTime + 0.1;
  run = { T, exercise: curEx(), t0: now + ready, startedAt: Date.now() + ready * 1000, ready, nextReady: 0, nextBeep: 1, shown: -1, raf: 0, timer: 0 };
  // countdown ticks are scheduled up front; "go" beep at t0
  for (let i = 0; i < ready; i++) beep(now + i, 'ready');
  beep(run.t0, 'go');
  view = 'run'; runView();
  run.timer = setInterval(schedule, 25);
  run.raf = requestAnimationFrame(tick);
}
function schedule() { // look-ahead scheduler: queue beeps on the audio clock so timing stays exact
  if (!run) return;
  const horizon = ctx.currentTime + 0.2;
  while (run.t0 + run.nextBeep * run.T < horizon) {
    const k = run.nextBeep, acc = db.settings.accentEvery;
    beep(run.t0 + k * run.T, acc && k % acc === 0 ? 'accent' : 'normal');
    run.nextBeep++;
  }
}
function currentCount() { return Math.max(0, Math.floor((ctx.currentTime - run.t0) / run.T + 1e-6)); }
function tick() {
  if (!run) return;
  const now = ctx.currentTime, el = now - run.t0;
  const cnt = $('#cnt'), sub = $('#sub'), ring = $('#ringfg');
  if (cnt) {
    if (el < 0) {
      cnt.textContent = Math.ceil(-el); cnt.style.color = 'var(--muted)';
      sub.textContent = 'Get ready…';
      setRing(ring, 1 - (-el % 1));
    } else {
      const c = currentCount();
      if (c !== run.shown) { run.shown = c; cnt.textContent = c; cnt.style.color = ''; cnt.classList.remove('flash'); void cnt.offsetWidth; if (c > 0) cnt.classList.add('flash'); }
      sub.textContent = `${fmtDur(el)} · every ${fmtSecs(run.T)}`;
      setRing(ring, (el % run.T) / run.T);
    }
  }
  run.raf = requestAnimationFrame(tick);
}
const RING_C = 2 * Math.PI * 45;
function setRing(el, frac) { if (el) el.style.strokeDashoffset = String(RING_C * (1 - frac)); }

function runView() {
  const list = sessionsFor(run.T, run.exercise), pb = best(list), E = ex(run.exercise);
  app.innerHTML = `
    <div class="run">
      <div class="muted"><b>${E.name}</b> · ${pb ? `Best at ${fmtSecs(run.T)}: <b>${pb.count}</b>` : `First session at ${fmtSecs(run.T)}`}</div>
      <div class="ringwrap">
        <svg viewBox="0 0 100 100"><circle class="ring-bg" cx="50" cy="50" r="45" fill="none" stroke-width="6"/>
          <circle id="ringfg" class="ring-fg" cx="50" cy="50" r="45" fill="none" stroke-width="6" stroke-dasharray="${RING_C}" stroke-dashoffset="${RING_C}"/></svg>
        <div class="ringtext"><div class="count" id="cnt">${run.ready}</div><div class="ready" id="sub">Get ready…</div></div>
      </div>
      <button class="stopbtn" id="stop">Stop</button>
    </div>`;
  $('#stop').onclick = stopRun;
}

function stopRun() {
  if (!run) return;
  const el = ctx.currentTime - run.t0;
  const count = el < 0 ? null : currentCount();
  clearInterval(run.timer); cancelAnimationFrame(run.raf); killMaster(); keepAwake(false);
  const T = run.T, startedAt = run.startedAt, exercise = run.exercise; run = null;
  if (count === null) { toast('Cancelled — nothing saved'); return go('home'); }
  const prevBest = best(sessionsFor(T, exercise));
  const s = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, date: dayKey(new Date(startedAt)), startedAt, exercise, threshold: T, count, durationSec: Math.round(el * 10) / 10 };
  db.sessions.push(s); save();
  lastSaved = { s, prevBest };
  go('done');
}

function done() {
  const { s, prevBest } = lastSaved;
  const list = sessionsFor(s.threshold, s.exercise), E = ex(s.exercise);
  const prevLast = list.filter((x) => x.id !== s.id).pop();
  const isPB = !prevBest || s.count > prevBest.count;
  let cmp = '';
  if (!prevBest) cmp = `<span class="badge">First session at ${fmtSecs(s.threshold)}</span>`;
  else if (isPB) cmp = `<span class="badge">🏆 New best! +${s.count - prevBest.count}</span>`;
  else cmp = `<span class="muted">Best is ${prevBest.count} (${fmtDay(prevBest.date)})</span>`;
  const d = prevLast ? s.count - prevLast.count : null;
  app.innerHTML = `
    <h1 style="text-align:center">Session saved</h1>
    <div class="done-count">${s.count}</div>
    <p style="text-align:center" class="muted">${s.count === 1 ? E.one : E.many} · beep every ${fmtSecs(s.threshold)} · ${fmtDur(s.durationSec)}</p>
    <p style="text-align:center">${cmp}</p>
    ${d !== null ? `<p style="text-align:center" class="small">vs last time (${prevLast.count}): <b class="${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '+' : ''}${d}</b></p>` : ''}
    ${list.length > 1 ? `<div class="card chart"><b>Progress at ${fmtSecs(s.threshold)}</b>${chart(dailyBest(list).slice(-30))}</div>` : ''}
    <div style="margin-top:16px"><button class="primary big" id="ok">Done</button></div>
    <div style="margin-top:10px;text-align:center"><button class="ghost" id="discard">Discard this session</button></div>`;
  $('#ok').onclick = () => go('home');
  $('#discard').onclick = () => {
    if (!confirm('Delete this session? It will not count in your history.')) return;
    db.sessions = db.sessions.filter((x) => x.id !== s.id); save(); toast('Session discarded'); go('home');
  };
}

// ---------- chart (SVG) ----------
function chart(points) {
  if (!points.length) return '<p class="muted small">No sessions yet.</p>';
  const W = 360, H = 180, L = 30, R = 8, Tp = 10, B = 22;
  const first = points[0].date, last = points[points.length - 1].date;
  const span = Math.max(1, daysBetween(first, last));
  const maxY = Math.max(5, ...points.map((p) => p.count));
  const step = niceStep(maxY), top = Math.ceil((maxY * 1.08) / step) * step;
  const x = (k) => (points.length === 1 ? (L + W - R) / 2 : L + (daysBetween(first, k) / span) * (W - L - R));
  const y = (v) => Tp + (1 - v / top) * (H - Tp - B);
  let g = '';
  for (let v = 0; v <= top; v += step) g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.count).toFixed(1)}`).join('');
  // rolling average of the last 5 sessions-days
  const avgPts = points.map((p, i) => { const w = points.slice(Math.max(0, i - 4), i + 1); return { date: p.date, v: avg(w.map((q) => q.count)) }; });
  const avgPath = points.length >= 3 ? avgPts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.v).toFixed(1)}`).join('') : '';
  const pbV = Math.max(...points.map((p) => p.count));
  const dots = points.map((p) => `<circle class="${p.count === pbV ? 'pb' : 'pt'}" cx="${x(p.date)}" cy="${y(p.count)}" r="${p.count === pbV ? 5 : 3.5}"><title>${fmtDay(p.date)}: ${p.count}</title></circle>`).join('');
  const lab = `<text class="axis" x="${L}" y="${H - 6}">${fmtDay(first)}</text>` + (first !== last ? `<text class="axis" x="${W - R}" y="${H - 6}" text-anchor="end">${fmtDay(last)}</text>` : '');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Reps per day">${g}${avgPath ? `<path class="avg" d="${avgPath}"/>` : ''}${points.length > 1 ? `<path class="line" d="${path}"/>` : ''}${dots}${lab}</svg>
    <div class="legend"><span><i></i>best that day</span>${avgPath ? '<span><i class="a"></i>5-day average</span>' : ''}<span>○ personal best</span></div>`;
}
function niceStep(max) { const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw)), n = raw / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }

// ---------- calendar (last 10 weeks) ----------
function calendar() {
  const days = new Map(); for (const s of mine()) days.set(s.date, Math.max(days.get(s.date) || 0, s.count));
  const today = new Date(), start = new Date(today); start.setDate(start.getDate() - start.getDay() - 7 * 9); // Sunday 9 weeks ago
  let h = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<div class="h">${d}</div>`).join('');
  for (let d = new Date(start); d <= today || d.getDay() !== 0; d.setDate(d.getDate() + 1)) {
    const k = dayKey(d), fut = d > today;
    h += `<div class="${fut ? 'future' : days.has(k) ? 'on' : ''} ${k === dayKey() ? 'today' : ''}" title="${k}">${days.get(k) || ''}</div>`;
  }
  return `<div class="cal">${h}</div>`;
}

function history() {
  const thrs = usedThresholds();
  if (histThr === null || !thrs.includes(histThr)) histThr = thrs.includes(curThr()) ? curThr() : thrs[0] ?? null;
  const E = ex();
  const list = histThr !== null ? sessionsFor(histThr) : [];
  const pb = best(list), tr = trend(list), first = list[0];
  const tDelta = tr.recent !== null && tr.prev !== null ? tr.recent - tr.prev : null;
  const totalDays = new Set(mine().map((s) => s.date)).size;
  const byDay = new Map();
  for (const s of [...mine()].sort((a, b) => b.startedAt - a.startedAt)) { if (!byDay.has(s.date)) byDay.set(s.date, []); byDay.get(s.date).push(s); }

  app.innerHTML = `
    <div class="row spread"><h1>${E.name} history</h1><button class="ghost icon" id="back">‹ Back</button></div>
    ${exSwitch()}
    ${!thrs.length ? '<div class="card"><p>No ${E.many} sessions yet. Do your first one and it shows up here.</p></div>' : `
    <div class="chips" style="margin-top:8px">${thrs.map((t) => `<button class="chip ${t === histThr ? 'on' : ''}" data-h="${t}">${fmtSecs(t)}</button>`).join('')}</div>
    <div class="stats" style="margin-top:12px">
      <div class="stat"><div class="v">${pb.count}</div><div class="l">Personal best · ${fmtDay(pb.date)}</div></div>
      <div class="stat"><div class="v ${tDelta > 0 ? 'up' : tDelta < 0 ? 'down' : ''}">${tr.recent !== null ? tr.recent.toFixed(1) : '—'}${tDelta !== null ? ` <span style="font-size:15px">${tDelta >= 0 ? '▲' : '▼'}${Math.abs(tDelta).toFixed(1)}</span>` : ''}</div><div class="l">Avg last 7 days${tDelta !== null ? ' vs week before' : ''}</div></div>
      <div class="stat"><div class="v">${first.count} → ${list[list.length - 1].count}</div><div class="l">First → latest</div></div>
      <div class="stat"><div class="v">${list.length}</div><div class="l">Sessions at ${fmtSecs(histThr)}</div></div>
    </div>
    <div class="card chart"><b>Best per day at ${fmtSecs(histThr)}</b>${chart(dailyBest(list))}</div>`}

    <div class="card"><div class="row spread"><b>Days done</b><span class="small muted">🔥 ${streak()} streak · ${totalDays} days total</span></div><div style="margin-top:10px">${calendar()}</div></div>

    ${byDay.size ? `<h2>All sessions</h2><div class="card list">${[...byDay.entries()].map(([d, ss]) => ss.map((s) => `
      <div class="item"><div class="c">${s.count}</div><div class="grow"><div>${fmtSecs(s.threshold)} interval · ${fmtDur(s.durationSec)}</div>
        <div class="tiny muted">${fmtDay(d, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · ${new Date(s.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</div></div>
        <button class="ghost icon" data-del="${s.id}" aria-label="Delete">✕</button></div>`).join('')).join('')}</div>` : ''}

    <h2>Backup</h2>
    <div class="card"><p class="small muted">Your history lives only on this device. Export a backup now and then (e.g. save it to iCloud Drive).</p>
      <div class="row wrap" style="margin-top:8px"><button id="exp">Export backup</button><button id="imp">Import backup</button><button id="csv" class="ghost">Export CSV</button></div>
      <input type="file" id="file" accept="application/json,.json" hidden /></div>`;

  $('#back').onclick = () => go('home');
  wireSwitch(() => { histThr = null; });
  app.querySelectorAll('[data-h]').forEach((b) => b.onclick = () => { histThr = +b.dataset.h; render(); });
  app.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => {
    const s = db.sessions.find((x) => x.id === b.dataset.del);
    if (!s || !confirm(`Delete ${s.count} ${ex(s.exercise).many} at ${fmtSecs(s.threshold)} on ${fmtDay(s.date)}?`)) return;
    db.sessions = db.sessions.filter((x) => x.id !== s.id); save(); render();
  });
  $('#exp').onclick = () => download(`reps-backup-${dayKey()}.json`, JSON.stringify({ app: 'situp-timer', version: 1, exportedAt: new Date().toISOString(), ...db }, null, 2), 'application/json');
  $('#csv').onclick = () => download(`reps-${dayKey()}.csv`, 'date,time,exercise,interval_sec,count,duration_sec\n' +
    [...db.sessions].sort((a, b) => a.startedAt - b.startedAt).map((s) => [s.date, new Date(s.startedAt).toTimeString().slice(0, 5), s.exercise, s.threshold, s.count, s.durationSec].join(',')).join('\n'), 'text/csv');
  $('#imp').onclick = () => $('#file').click();
  $('#file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!Array.isArray(d.sessions)) throw new Error('bad file');
      const ids = new Set(db.sessions.map((s) => s.id)); let n = 0;
      for (const s of d.sessions) if (s && s.id && !ids.has(s.id) && typeof s.count === 'number' && typeof s.threshold === 'number' && /^\d{4}-\d\d-\d\d$/.test(s.date)) { db.sessions.push({ exercise: 'situp', ...s }); n++; }
      save(); toast(`Imported ${n} new session${n === 1 ? '' : 's'}`); render();
    } catch { toast('Could not read that file'); }
  };
}
function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function help() {
  const sec = (title, body, open = false) => `<details class="card help" ${open ? 'open' : ''}><summary>${title}</summary><div class="helpbody">${body}</div></details>`;
  app.innerHTML = `
    <div class="row spread"><h1>How to use</h1><button class="ghost icon" id="back">‹ Back</button></div>
    <p class="muted small">Tap a heading to open it.</p>

    ${sec('⏱ How the timer works', `
      <ol>
        <li>Pick <b>Sit-ups</b>, <b>Push-ups</b> or <b>Squats</b> at the top.</li>
        <li>Pick how often it beeps under <b>Beep every</b> (e.g. 5s), or tap <b>Other…</b> for any time from 1 to 60 seconds.</li>
        <li>Tap <b>Start</b>. After a short get-ready countdown (low ticks) there's a high <b>go</b> beep.</li>
        <li>Do <b>one rep between beeps</b>. The counter goes up by 1 at every beep. Every 10th beep is a double beep, to help you keep count.</li>
        <li>When you can't finish a rep before the next beep, tap <b>Stop</b>. Your session is saved with the date, the beep time and your count.</li>
      </ol>
      <p>Tapped Start by mistake? Stop during the countdown saves nothing, and the result screen has <b>Discard this session</b>.</p>`, true)}

    ${sec('📈 Tracking your progress', `
      <p>Do one session a day. Home shows whether you've done today's, and your 🔥 <b>day streak</b>. A ✓ on Sit-ups, Push-ups or Squats means that one is done today.</p>
      <p>Each exercise is tracked separately, and so is each beep time: 40 reps at 3s and 40 reps at 6s are different results.</p>
      <p><b>History</b> shows, for each beep time: your personal best, your average over the last 7 days compared with the week before (▲ means improving), a chart of your best each day, a calendar of the days you trained, and every session (✕ deletes one).</p>
      <p>Tip: stick to one beep time for a few weeks so the chart shows a clear trend. When it gets easy, try a shorter beep time.</p>`)}

    ${sec('📱 Put it on your iPhone', `
      <ol>
        <li>Open this page in <b>Safari</b>.</li>
        <li>Tap <b>Share</b> → <b>Add to Home Screen</b>.</li>
        <li>From now on, always open it from that icon. It opens full screen and works offline.</li>
      </ol>
      <p>Turn the volume up. The screen stays on during a session, but keep the app open: if the phone locks, the beeps pause.</p>`)}

    ${sec('🔒 Where your progress is saved', `
      <p><b>Your history is saved only on your own phone.</b> There are no accounts, and nothing is sent to a server. Nobody else can see your results, and you can't see theirs.</p>
      <p><b>Other people using the app don't affect your progress.</b> Everyone who opens the link starts with their own empty history on their own phone.</p>
      <p><b>App updates keep your history.</b> When a new version comes out, your sessions stay.</p>`)}

    ${sec('⚠️ What can erase your progress', `
      <ul>
        <li>Deleting the Home Screen app, or clearing Safari's website data in iPhone Settings.</li>
        <li>Switching between the Home Screen app and a Safari tab: they keep <b>separate</b> histories. Always use the same one.</li>
        <li>Getting a new phone: history doesn't move across by itself.</li>
        <li>Sharing one phone: two people would share one history, since there's no way to switch users.</li>
      </ul>`)}

    ${sec('💾 Back up your progress', `
      <p>Every week or two, go to <b>History</b> → <b>Export backup</b> and save the file somewhere safe, like iCloud Drive or Files.</p>
      <p>To restore it, for example on a new phone, open the app there and tap <b>History</b> → <b>Import backup</b>, then pick the file. Importing adds sessions you don't already have and never deletes any.</p>
      <p><b>Export CSV</b> gives a spreadsheet of all your sessions.</p>`)}

    <p class="tiny muted" style="text-align:center;margin-top:16px">App version ${VERSION}</p>
    <div style="margin-top:8px"><button class="primary big" id="gohome">Got it</button></div>`;
  $('#back').onclick = () => go('home');
  $('#gohome').onclick = () => go('home');
}

function settings() {
  const s = db.settings;
  app.innerHTML = `
    <div class="row spread"><h1>Settings</h1><button class="ghost icon" id="back">‹ Back</button></div>
    <div class="card">
      <b>Get-ready countdown</b>
      <div class="chips" style="margin-top:8px">${[0, 3, 5, 10].map((v) => `<button class="chip ${v === s.readySecs ? 'on' : ''}" data-ready="${v}">${v ? v + 's' : 'Off'}</button>`).join('')}</div>
    </div>
    <div class="card">
      <b>Double beep every</b> <span class="muted small">(helps you keep count by ear)</span>
      <div class="chips" style="margin-top:8px">${[0, 5, 10].map((v) => `<button class="chip ${v === s.accentEvery ? 'on' : ''}" data-acc="${v}">${v ? v + ' reps' : 'Off'}</button>`).join('')}</div>
    </div>
    <div class="card">
      <b>Beep</b>
      <label class="field small">Volume <input type="range" id="vol" min="0.1" max="1" step="0.05" value="${s.volume}"></label>
      <div class="chips">${[['Low', 600], ['Mid', 880], ['High', 1200]].map(([n, v]) => `<button class="chip ${v === s.pitch ? 'on' : ''}" data-pitch="${v}">${n}</button>`).join('')}</div>
      <div style="margin-top:12px"><button id="test">🔊 Test beep</button></div>
      <p class="tiny muted" style="margin-top:10px">No sound on iPhone? Turn up the volume. On older iOS the ring/silent switch can mute web sounds — flip it to ring.</p>
    </div>
    <div class="card small muted">
      <b style="color:var(--ink)">Tips</b>
      <p>The screen stays on during a session. Keep the app open — if the phone locks, beeps pause.</p>
      <p>Add to Home Screen from Safari (Share → Add to Home Screen) so your history is kept safely.</p>
      <p class="tiny">App version ${VERSION}</p>
    </div>`;
  $('#back').onclick = () => go('home');
  const set = (k, v) => { db.settings[k] = v; save(); render(); };
  app.querySelectorAll('[data-ready]').forEach((b) => b.onclick = () => set('readySecs', +b.dataset.ready));
  app.querySelectorAll('[data-acc]').forEach((b) => b.onclick = () => set('accentEvery', +b.dataset.acc));
  app.querySelectorAll('[data-pitch]').forEach((b) => b.onclick = () => { set('pitch', +b.dataset.pitch); testBeep(); });
  $('#vol').onchange = (e) => { db.settings.volume = +e.target.value; save(); testBeep(); };
  $('#test').onclick = testBeep;
}
function testBeep() { audio(); const t = ctx.currentTime + 0.05; beep(t, 'normal'); beep(t + 0.5, 'accent'); }

render();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
  // when a new version takes over, reload once so it shows straight away (never mid-session)
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded && !run) { reloaded = true; location.reload(); } });
}
