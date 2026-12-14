// 籠城 — 画面（輪・棚・予定・記録）
// 同じファイルが2通りに使われる：
//  ・GitHub Pages から入れ物（shell.html）の中に読まれる（ふだん。push で自動更新）
//  ・拡張機能の中の控えとして直接開かれる（オフラインのとき）
const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
const LOCAL = !!(window.chrome && chrome.runtime && chrome.runtime.id);
const ANDROID = !LOCAL && typeof window.RojoA !== 'undefined';   // スマホのアプリの中

// ---- つなぐ（他のアプリと同じトークンを借りる）----
// 拡張機能から ?grab=拡張機能のID で開かれる。このページは他のアプリと同じ場所（nisenonamae.github.io）にあるので、
// それらが保存したつなぎ方を読める。読んだトークンは拡張機能に渡すだけで、どこにも書き出さない
function findToken() {
  const keys = ['roadmap-conn', 'sho-conn', 'kenseiin-conn', 'hyogikai-conn', 'kakushin-conn'];
  for (const k of keys) {
    try { const c = JSON.parse(localStorage.getItem(k) || 'null'); if (c && c.token) return c.token; } catch (e) {}
  }
  return '';
}
// スマホ：Chrome で開かれたら、トークンを籠城のアプリに渡す（アプリから ?give=android で開く）
if (params.get('give') === 'android' && window.top === window && typeof window.RojoA === 'undefined') {
  const token = findToken();
  document.body.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100vh;color:${token ? '#7fd3a6' : '#e06a5a'}">${ic(token ? 'check' : 'cloud-off', 56)}</div>`;
  if (token) location.href = `intent://set#Intent;scheme=rojo;package=com.nisenonamae.rojo;S.token=${encodeURIComponent(token)};end`;
  throw new Error('give');
}
if (!LOCAL && params.get('grab') && window.top === window) {
  const token = findToken();
  document.body.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100vh;font-size:40px" id="r"></div>`;
  const r = document.getElementById('r');
  if (!token) { r.innerHTML = ic('cloud-off', 56); r.style.color = '#e06a5a'; }
  else {
    try {
      chrome.runtime.sendMessage(params.get('grab'), { type: 'setToken', token }, res => {
        r.innerHTML = ic(res && res.ok ? 'check' : 'cloud-off', 56);
        r.style.color = res && res.ok ? '#7fd3a6' : '#e06a5a';
      });
    } catch (e) { r.innerHTML = ic('cloud-off', 56); r.style.color = '#e06a5a'; }
  }
  throw new Error('grab');
}

let callId = 0;
const waiting = new Map();
const send = m => LOCAL ? chrome.runtime.sendMessage(m) : new Promise(res => {
  const id = ++callId;
  waiting.set(id, res);
  if (ANDROID) RojoA.callAsync(id, JSON.stringify(m));
  else parent.postMessage({ rojo: 'call', id, msg: m }, '*');
});
window.__rojo = (id, res) => { if (waiting.has(id)) { waiting.get(id)(res); waiting.delete(id); } };
if (!LOCAL && !ANDROID) {
  window.addEventListener('message', e => {
    if (e.source !== parent || !String(e.origin).startsWith('chrome-extension:')) return;
    const d = e.data || {};
    if (d.rojo === 'reply' && waiting.has(d.id)) { waiting.get(d.id)(d.res); waiting.delete(d.id); }
    if (d.rojo === 'windows') renderWins();
    if (d.rojo === 'refresh') refresh();
  });
  parent.postMessage({ rojo: 'ready' }, '*');
}

const GROUPS = [
  { id: 'study', name: '勉強', icon: 'pencil', color: '#e0a83e' },
  { id: 'look', name: '調べる', icon: 'search', color: '#5b8def' },
  { id: 'work', name: '作業・連絡', icon: 'message', color: '#3fb28a' },
  { id: 'fun', name: '息抜き', icon: 'device-tv', color: '#d4537e' },
  { id: 'ban', name: '禁止', icon: 'ban', color: '#e06a5a' }
];
const DEVS = ['mac', 'cb', 'phone'];
const DEV_IC = { mac: 'device-desktop', cb: 'device-laptop', phone: 'device-mobile' };
const LV_IC = ['door', 'door-off', 'wall'];
const ST_IC = { 0: 'lock', 1: 'check', 2: 'hourglass' };

let st = null, skew = 0, tab = 0, devSel = 'all', lvSel = 1, openShelf = null;
let min = 50, str = 1, setSel = 0, liveSel = false;

const host = u => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, ''); } catch (e) { return u; } };
function fav(entry, big) {
  if (entry.startsWith('app:')) return `<span class="fav fapp" style="border-radius:${big ? 12 : 6}px;color:var(--dim)">${ic('apps', big ? 22 : 13)}</span>`;
  const h = host(entry.split('/')[0]);
  const letter = (h[0] || '?').toUpperCase();
  return `<span class="fav"><img src="https://www.google.com/s2/favicons?sz=${big ? 64 : 32}&domain=${encodeURIComponent(h)}" alt="" onerror="this.replaceWith(document.createTextNode('${letter}'))"></span>`;
}
const label = e => e.startsWith('app:') ? ((st && st.appNames && st.appNames[e]) || e.slice(4)) : e;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function shake(el) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }

async function refresh(msg = { type: 'status' }) {
  const r = await send(msg);
  if (!r || r.error) return;
  st = r;
  skew = st.now - Date.now();
  render();
}

// ---- 共通 ----
// ---- 3台の様子：ほかの端末の籠城（各端末が ntfy に知らせたものを読む）----
const STATUS_URL = 'https://ntfy.sh/rojo-231d2d30e49a-st/json?poll=1&since=12h';
let peers = {}, devOpen = false;
async function pullPeers() {
  try {
    const t = await (await fetch(STATUS_URL, { cache: 'no-store' })).text();
    const next = {};
    t.split('\n').forEach(l => {
      try { const m = JSON.parse(l); const o = JSON.parse(m.message); if (DEVS.includes(o.dev) && (!next[o.dev] || o.at > next[o.dev].at)) next[o.dev] = o; } catch (e) {}
    });
    peers = next;
    if (st) renderTop();
  } catch (e) {}
}
function devState(d) {
  const now = Date.now() + skew;
  if (d === st.device) return { locked: st.locked, until: st.lockUntil, start: st.lockStart, str: st.strength, awake: true, me: true };
  const p = peers[d];
  if (!p) return { locked: false, awake: false, unknown: true };
  return { locked: p.until > now, until: p.until, start: p.start, str: p.str, awake: Date.now() - p.at < 70 * 60e3 };
}
const LOCK_COL = str => str === 2 ? '#e06a5a' : '#e0a83e';
function devRing(x) {
  const C = 2 * Math.PI * 17;
  if (!x.locked) return `<circle cx="20" cy="20" r="17" fill="none" stroke="#3a4455" stroke-width="2" stroke-dasharray="3 3"/>`;
  const now = Date.now() + skew;
  const f = Math.max(0, Math.min(1, (x.until - now) / Math.max(60e3, x.until - (x.start || now))));
  return `<circle cx="20" cy="20" r="17" fill="none" stroke="#1d2532" stroke-width="3"/>
    <circle cx="20" cy="20" r="17" fill="none" stroke="${LOCK_COL(x.str)}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${C * f} ${C}" transform="rotate(-90 20 20)"/>`;
}
const leftFmt = ms => { const m = Math.max(0, Math.ceil(ms / 60e3)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
function renderTop() {
  $('#devs').innerHTML = `<span class="dvs">${DEVS.map(d => {
    const x = devState(d);
    return `<span class="dvr ${x.awake ? '' : 'zz'}"><svg viewBox="0 0 40 40" width="34" height="34">${devRing(x)}</svg>
      <span class="dvi" style="color:${x.locked ? (x.str === 2 ? '#f0a99f' : '#f3cf7a') : 'var(--dim)'}">${ic(DEV_IC[d], 16)}</span>
      ${x.locked ? `<span class="dvl" style="color:${LOCK_COL(x.str)}">${ic('lock', 10)}</span>` : ''}${x.me ? '<span class="dvme"></span>' : ''}</span>`;
  }).join('')}</span>
  <div class="dvcard ${devOpen ? 'on' : ''}">${DEVS.map(d => {
    const x = devState(d);
    return `<div class="dvrow ${x.awake ? '' : 'zz'}">${ic(DEV_IC[d], 17)}
      <span style="color:${x.locked ? LOCK_COL(x.str) : 'var(--mute)'}">${ic(x.locked ? 'lock' : 'door', 16)}</span>
      ${x.awake ? '' : `<span style="color:var(--mute)">${ic('moon', 15)}</span>`}
      <span class="dvt">${x.locked ? leftFmt(x.until - Date.now() - skew) : ''}</span></div>`;
  }).join('')}</div>`;
  $('#devs').onclick = () => { devOpen = !devOpen; renderTop(); };
  const c = $('#cloud');
  c.className = 'cl ' + (st.sync.ok ? 'ok' : st.sync.has && st.sync.ok === false ? 'ng' : '');
  c.innerHTML = ic(st.sync.has ? 'cloud' : 'cloud-off', 19);
}
$('#cloud').onclick = () => { go(3); if (st && st.sync.has) refresh({ type: 'syncNow' }); };

const TABS = ['clock', 'layout-list', 'calendar', 'chart-bar', 'broadcast'];
const TAB_ORDER = [0, 4, 1, 2, 3];           // 並び：輪・配信・棚・予定・記録
$('#bn').innerHTML = TAB_ORDER.map(i => `<button data-i="${i}" aria-label="${['輪', '棚', '予定', '記録', '配信'][i]}">${ic(TABS[i], 24)}</button>`).join('');
document.querySelectorAll('#bn button').forEach(b => b.onclick = () => go(+b.dataset.i));
function go(i) {
  tab = i;
  document.querySelectorAll('.scr').forEach((s, j) => s.classList.toggle('on', i === j));
  document.querySelectorAll('#bn button').forEach(b => b.classList.toggle('on', i === +b.dataset.i));
  try { localStorage.setItem('rojo-tab', i); } catch (e) {}
  if (i === 4 && typeof checkAll === 'function' && st) { renderLive(); checkAll(); }
}

let first = true;
function render() {
  if (first) { first = false; if (st.locked) go(0); }
  document.title = st.locked ? '籠城中' : '籠城';
  if (!LOCAL && !ANDROID) parent.postMessage({ rojo: 'title', title: document.title }, '*');
  renderTop();
  renderRing();
  renderShelves();
  renderPlans();
  renderRecord();
  if (typeof liveGuard === 'function') liveGuard();
}

// ---- 輪 ----
const C = 603.2, MAXM = LOCK_MAX_MIN;   // 24時間まで
let LAP = 120;                           // 輪1周の長さ。「分」を押すと 2時間 ⇄ 24時間 を切り替える
function dial(f) {
  $('#arc').style.strokeDashoffset = C * (1 - Math.max(0, Math.min(1, f)));
  const a = f * 2 * Math.PI - Math.PI / 2;
  $('#knob').setAttribute('cx', 120 + Math.cos(a) * 96);
  $('#knob').setAttribute('cy', 120 + Math.sin(a) * 96);
}
function stepOf() { return LAP === 120 ? 5 : 30; }
function hourTicks() {
  const g = $('#hticks');
  g.innerHTML = '';
  if (LAP === 120) return;
  for (let i = 0; i < 24; i++) {
    const a = i / 24 * 2 * Math.PI - Math.PI / 2, r1 = i % 6 ? 80 : 75;
    g.insertAdjacentHTML('beforeend', `<line x1="${120 + Math.cos(a) * r1}" y1="${120 + Math.sin(a) * r1}" x2="${120 + Math.cos(a) * 85}" y2="${120 + Math.sin(a) * 85}" stroke="#3a4352" stroke-width="${i % 6 ? 1.5 : 2.5}"/>`);
  }
}
function setMin(m) {
  min = Math.max(5, Math.min(MAXM, m));
  if (st && st.locked) return;
  $('#num').textContent = min < 60 ? min : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
  $('#unit').textContent = min < 60 ? '分' : '時間';
  const gl = $('#golab');
  if (gl && !goDone) gl.innerHTML = `${ic('lock', 22)}<span>${min < 60 ? min : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`}</span>`;
  dial(min % LAP === 0 ? 1 : (min % LAP) / LAP);
  laps(Math.floor((min - 1) / LAP));
}
// 何周目か（2時間ごとの点）
function laps(n) {
  const g = $('#laps');
  g.innerHTML = '';
  for (let i = 0; i < n; i++) {
    const x = 120 + (i - (n - 1) / 2) * 12;
    g.insertAdjacentHTML('beforeend', `<circle cx="${x}" cy="184" r="3.5" fill="#e0a83e"/>`);
  }
}
function fmt(ms) {
  const t = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
  const p = n => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

function openList() {
  const idx = st.locked ? st.strength : 0;
  const out = [];
  for (const g of GROUPS) for (const sh of st.shelves.filter(x => x.group === g.id)) {
    const L = (sh.levels && sh.levels[st.device]) || [1, 1, 0];
    const snapSh = st.locked && st.lockSnap ? st.lockSnap.shelves.find(x => x.id === sh.id) : null;
    const LS = snapSh ? (snapSh.levels[st.device] || L) : L;
    if (L[idx] === 1 && LS[idx] === 1) for (const e of sh.sites) if (st.device === 'phone' || !e.startsWith('app:')) out.push(e);
  }
  for (const x of st.exceptions || []) out.push(x);
  return [...new Set(out)];
}

function renderSetup() {
  const box = $('#setup');
  if (!st.setup || st.setup.ok) { box.style.display = 'none'; return; }
  box.style.display = '';
  const S = st.setup;
  const sh = S.shizuku === 'ready';
  const row = (ok, icn, act) => `<button class="win" data-a="${act}" style="justify-content:space-between"><span style="display:flex;gap:10px;align-items:center">${ic(icn, 20)}</span><span style="color:${ok ? '#7fd3a6' : 'var(--red)'}">${ic(ok ? 'check' : 'x', 20)}</span></button>`;
  box.innerHTML = row(sh, 'shield-check', sh ? '' : (S.shizuku === 'noperm' ? 'requestShizuku' : 'openShizuku')) +
    row(S.guard, 'eye', S.guard ? '' : 'openAccessibility') +
    (S.pending ? row(false, 'refresh', 'retry') : '');
  box.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { if (b.dataset.a) refresh({ type: b.dataset.a }); });
}

function renderRing() {
  renderSetup();
  const L = st.locked;
  $('#pre').style.display = L ? 'none' : '';
  $('#inlock').style.display = L ? '' : 'none';
  $('#knob').style.opacity = L ? 0 : 1;
  $('#unit').textContent = L ? '' : '分';
  if (L) laps(0);
  $('#num').setAttribute('font-size', L ? 40 : 46);
  $('#arc').setAttribute('stroke', L && st.strength === 2 ? '#e06a5a' : '#e0a83e');
  if (!L) {
    $('#str').innerHTML = [1, 2].map(v => `<button data-v="${v}" class="${str === v ? 'on' : ''}" aria-label="${v === 1 ? 'ふつうの籠城' : '強い籠城'}">${ic(LV_IC[v], 22)}</button>`).join('');
    $('#str').querySelectorAll('button').forEach(b => b.onclick = () => { str = +b.dataset.v; renderRing(); });
    const lb = $('#livebtn');                      // 籠城中に配信を見てよいか（籠城中もOKにした人だけ）
    lb.className = 'livebtn' + (liveSel ? ' on' : '');
    lb.innerHTML = ic(liveSel ? 'broadcast' : 'broadcast-off', 22);
    lb.style.display = (st.live || []).some(x => x.ok) ? '' : 'none';
    lb.onclick = () => { liveSel = !liveSel; renderRing(); };
    $('#sets').innerHTML = (st.sets || []).map((s, i) => `<button class="dot ${setSel === i ? 'on' : ''}" data-i="${i}">${esc(s.k)}</button>`).join('');
    $('#sets').querySelectorAll('button').forEach(b => b.onclick = () => {
      setSel = +b.dataset.i;
      const s = st.sets[setSel];
      setMin(s.min); str = s.str; renderRing();
    });
    setMin(min);
    const r = st.reward;
    const rb = $('#reward');
    rb.className = 'rw' + (r.on ? ' on' : '');
    rb.innerHTML = `${ic('wheat', 20)}<span style="font-size:18px">${Math.floor(r.bal)}</span>${ic(r.on ? 'player-pause' : 'player-play', 18)}`;
    rb.style.display = r.bal >= 1 || r.on ? '' : 'none';
    rb.onclick = () => refresh({ type: 'reward', on: !r.on });
    $('#rbar').style.display = r.on ? '' : 'none';
    $('#rbar div').style.width = Math.min(100, r.bal / 30 * 100) + '%';
    $('#parked').innerHTML = st.parked.length ? `<button class="win" id="restore">${ic('folder-open', 18)}<span>${st.parked.length}</span></button>` : '';
    const rs = $('#restore'); if (rs) rs.onclick = () => refresh({ type: 'restoreParked' });
  } else {
    renderAdd();
    $('#tiles').innerHTML = openList().map(e => `<button class="tile" data-u="${esc(e)}">${fav(e, 1)}<span class="t">${esc(label(e))}</span></button>`).join('');
    $('#tiles').querySelectorAll('.tile').forEach(t => t.onclick = () => t.dataset.u.startsWith('app:') ? send({ type: 'launch', pkg: t.dataset.u.slice(4) }) : openUrl('https://' + t.dataset.u));
    renderWins();
  }
  tick();
}

// 籠城中に時間を足す（押し間違いで延びないよう、もう一度押して決める）
const ADD_MIN = [15, 30, 60];
let addArm = null, addTimer = null;
function renderAdd() {
  const box = $('#addt');
  if (!st.locked) { box.innerHTML = ''; return; }
  box.innerHTML = ADD_MIN.map(m => `<button class="addb ${addArm === m ? 'arm' : ''}" data-m="${m}" aria-label="${m}分足す">${ic(addArm === m ? 'check' : 'plus', 15)}<span>${m}</span></button>`).join('');
  box.querySelectorAll('.addb').forEach(b => b.onclick = async () => {
    const m = +b.dataset.m;
    if (addArm !== m) {
      addArm = m; clearTimeout(addTimer);
      addTimer = setTimeout(() => { addArm = null; renderAdd(); }, 3000);
      renderAdd(); return;
    }
    addArm = null; clearTimeout(addTimer);
    const left = Math.ceil((st.lockUntil - (Date.now() + skew)) / 60e3);
    // 強さと配信はそのまま（ここで弱めることはできない）。ほかの2台にも広がる
    const r = await send({ type: 'start', minutes: left + m, strength: st.strength, live: !!st.liveOk });
    if (r && !r.error) { st = r; skew = st.now - Date.now(); render(); }
  });
}

function renderCancel() {
  const b = $('#cancel');
  const left = (st.cancelUntil || 0) - (Date.now() + skew);
  if (!st.locked || left <= 0) { b.style.display = 'none'; return; }
  b.style.display = '';
  b.innerHTML = `${ic('x', 20)}<span style="font-size:16px;font-variant-numeric:tabular-nums">${fmt(left)}</span>`;
}
$('#cancel').onclick = () => refresh({ type: 'cancelLock' });

function tick() {
  if (!st) return;
  renderCancel();
  if (st.locked) {
    const left = st.lockUntil - (Date.now() + skew);
    $('#num').textContent = fmt(left);
    dial(left / Math.max(1, st.lockUntil - st.lockStart));
    if (left <= 0) setTimeout(refresh, 2500);
  }
}
setInterval(tick, 1000);
setInterval(() => { if (st && st.reward.on) refresh(); }, 30000);

async function renderWins() {
  if (!st || !st.locked) return;
  const r = await send({ type: 'windows' });
  const items = (r && r.windows) || [];
  $('#wins').innerHTML = items.map(t => `<button class="win" data-w="${t.windowId}">${fav(host(t.url))}<span>${esc(t.title || t.url)}</span></button>`).join('');
  $('#wins').querySelectorAll('.win').forEach(b => b.onclick = () => send({ type: 'focus', windowId: +b.dataset.w }));
}
window.addEventListener('focus', renderWins);
if (LOCAL) {
  chrome.runtime.onMessage.addListener(m => { if (m && m.type === 'state-changed') refresh(); });
  chrome.windows.onCreated.addListener(() => setTimeout(renderWins, 800));
  chrome.windows.onRemoved.addListener(() => renderWins());
}

function openUrl(url) {
  if (ANDROID || (st && st.locked)) send({ type: 'open', url });
  else if (LOCAL) location.href = url;
  else parent.postMessage({ rojo: 'nav', url }, '*');
}
$('#qi').innerHTML = ic('search', 18);
$('#q').onsubmit = e => {
  e.preventDefault();
  const v = $('#qv').value.trim();
  if (!v) return;
  const looksUrl = !/\s/.test(v) && /\.[a-z]{2,}(\/|$|:|\?)/i.test(v);
  $('#qv').value = '';
  openUrl(looksUrl ? (/^https?:\/\//i.test(v) ? v : 'https://' + v) : 'https://www.google.com/search?q=' + encodeURIComponent(v));
};

// 輪をなぞって時間を決め、真ん中を押して始める
let drag = false;
const svg = $('#dial');
// 輪の上の位置 → 1周の中の分（0〜120）。真ん中なら null
function angleMin(e) {
  const r = svg.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
  if (Math.hypot(x, y) / r.width * 240 < 62) return null;
  let a = Math.atan2(y, x) + Math.PI / 2;
  if (a < 0) a += 2 * Math.PI;
  return a / (2 * Math.PI) * LAP;
}
let lap = 0, prevA = 0;
function dragTo(a) {
  if (prevA > LAP * 0.75 && a < LAP * 0.25) lap++;          // 12時を時計回りに越えた
  if (prevA < LAP * 0.25 && a > LAP * 0.75) lap--;          // 反時計回りに戻った
  prevA = a;
  if (lap < 0) lap = 0;
  if (lap * LAP + a > MAXM) lap = Math.max(0, Math.ceil(MAXM / LAP) - 1);
  setMin(Math.round((lap * LAP + a) / stepOf()) * stepOf());
}
svg.addEventListener('pointerdown', e => {
  if (!st || st.locked) return;
  if (e.target && e.target.id === 'unit') {          // 「分 / 時間」を押すと、輪1周の長さを切り替える
    LAP = LAP === 120 ? 1440 : 120;
    hourTicks(); setMin(min);
    return;
  }
  const a = angleMin(e);
  if (a === null) return;                            // 真ん中を押しても始めない（始めるのは下の鍵ボタンを長押し）
  lap = Math.max(0, Math.round((min - a) / LAP));
  prevA = a;
  drag = true; svg.setPointerCapture(e.pointerId); dragTo(a);
});
// 籠城を始める：鍵ボタンを0.8秒押したままにする（触れただけでは始まらない）
const HOLD_MS = 800;
let goT0 = 0, goRaf = 0, goDone = false;
const goBtn = $('#go'), goFill = $('#gofill');
function goReset() {
  cancelAnimationFrame(goRaf);
  goFill.style.transition = 'width .2s'; goFill.style.width = '0';
  goBtn.classList.remove('full'); goDone = false; setMin(min);
}
function goStep() {
  const f = Math.min(1, (performance.now() - goT0) / HOLD_MS);
  goFill.style.width = f * 100 + '%';
  if (f >= 1) {
    goDone = true; goBtn.classList.add('full');
    if (navigator.vibrate) navigator.vibrate(30);
    startLock().finally(() => setTimeout(goReset, 600));
    return;
  }
  goRaf = requestAnimationFrame(goStep);
}
goBtn.addEventListener('pointerdown', e => {
  if (goDone || !st || st.locked) return;
  goFill.style.transition = 'none'; goT0 = performance.now();
  try { goBtn.setPointerCapture(e.pointerId); } catch (err) {}
  goRaf = requestAnimationFrame(goStep);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => goBtn.addEventListener(ev, () => { if (!goDone) goReset(); }));
goBtn.addEventListener('contextmenu', e => e.preventDefault());   // スマホの長押しメニューを出さない

async function startLock() {
  const r = await send({ type: 'start', minutes: min, strength: str, live: liveSel });
  if (r && r.err) { go(0); shake($('#setup') || svg); }
  if (r && !r.error) { st = r; skew = st.now - Date.now(); render(); }
}
svg.addEventListener('pointermove', e => { if (drag) { const a = angleMin(e); if (a !== null) dragTo(a); } });
svg.addEventListener('pointerup', () => drag = false);

if (params.get('b') === '1') {
  $('#banner').classList.add('show');
  $('#banner').innerHTML = ic('lock', 18);
  send({ type: 'attempt' });
}

// ---- 籠城中は「緩める変更」を受け付けない（閉じる方向だけできる） ----
// 本体も「始めたときの設定」と比べて閉じるほうを使うので、ここをすり抜けても籠城中は緩まない（二重の守り）
const U_RANK = { 0: 2, 2: 1, 1: 0 };                 // 大きいほど閉じている
const normE = d => String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
function effLock(shelves, dev, idx) {               // 籠城の強さ idx（1=ふつう 2=強い）で、各サイトがどうなるか
  const m = {};
  for (const sh of shelves || []) {
    const L = (sh.levels && sh.levels[dev]) || [1, 1, 0];
    for (const e of sh.sites || []) {
      let v = L[idx] ?? 0; if (v === 2) v = 0;
      if (m[e] === undefined || U_RANK[v] > U_RANK[m[e]]) m[e] = v;
    }
  }
  return m;
}
function shelvesLooser(a, b) {
  for (const dev of DEVS) for (const idx of [1, 2]) {
    const A = effLock(a, dev, idx), B = effLock(b, dev, idx), base = idx === 2 ? 0 : 1;   // 棚にないもの：ふつうなら開く・強いなら閉じる
    for (const e of new Set([...Object.keys(A), ...Object.keys(B)]))
      if (U_RANK[e in B ? B[e] : base] < U_RANK[e in A ? A[e] : base]) return true;
  }
  return false;
}
function looser(msg) {
  const clone = o => JSON.parse(JSON.stringify(o));
  if (msg.type === 'addException') return true;
  if (msg.type === 'setLive') {
    const old = Object.fromEntries((st.live || []).map(x => [x.id, x]));
    return (msg.live || []).some(x => x.ok && !(old[x.id] && old[x.id].ok && old[x.id].ch === x.ch));
  }
  const sh2 = clone(st.shelves || []);
  if (msg.type === 'setLevel') {
    const sh = sh2.find(x => x.id === msg.id); if (!sh) return false;
    const v = msg.idx === 0 ? msg.value : (msg.value ? 1 : 0);
    for (const d of (msg.dev === 'all' ? DEVS : [msg.dev])) { sh.levels[d] = (sh.levels[d] || [1, 1, 0]).slice(); sh.levels[d][msg.idx] = v; }
  } else if (msg.type === 'removeSite') {
    const sh = sh2.find(x => x.id === msg.id); if (sh) sh.sites = sh.sites.filter(y => y !== msg.site);
  } else if (msg.type === 'addSite') {
    const e = String(msg.site || '').startsWith('app:') ? String(msg.site) : normE(msg.site);
    for (const x of sh2) x.sites = x.sites.filter(y => y !== e);
    const sh = sh2.find(x => x.id === msg.id); if (sh) sh.sites.push(e);
  } else return false;
  return shelvesLooser(st.shelves, sh2);
}
function lockToast() {
  let t = $('#ltoast');
  if (!t) { t = document.createElement('div'); t.id = 'ltoast'; t.className = 'ltoast'; document.body.append(t); }
  t.innerHTML = `${ic('lock', 18)}${ic('arrow-back-up', 16)}`;
  t.classList.remove('on'); void t.offsetWidth; t.classList.add('on');
}
// 籠城中に緩める変更なら止めて true を返す
function refuse(msg, el) {
  if (!st || !st.locked || !looser(msg)) return false;
  if (el) shake(el);
  lockToast();
  return true;
}

// ---- 棚 ----
function levelsFor(sh, d) { return (sh.levels && sh.levels[d]) || [1, 1, 0]; }
function cell(sh, i) {
  if (devSel !== 'all') return levelsFor(sh, devSel)[i];
  const vs = new Set(DEVS.map(d => levelsFor(sh, d)[i]));
  return vs.size > 1 ? 'mix' : levelsFor(sh, 'mac')[i];
}
const differs = sh => DEVS.some(d => JSON.stringify(levelsFor(sh, d)) !== JSON.stringify(levelsFor(sh, 'mac')));

function renderShelves() {
  $('#devsel').innerHTML = ['all', ...DEVS].map(d => `<button data-d="${d}" class="${devSel === d ? 'on' : ''}" aria-label="${d}">${ic(d === 'all' ? 'devices' : DEV_IC[d], 20)}</button>`).join('');
  $('#devsel').querySelectorAll('button').forEach(b => b.onclick = () => { devSel = b.dataset.d; renderShelves(); });
  $('#lvsel').innerHTML = [0, 1, 2].map(v => `<button data-v="${v}" class="${lvSel === v ? 'on' : ''}" aria-label="${['ふだん', 'ふつうの籠城', '強い籠城'][v]}">${ic(LV_IC[v], 22)}</button>`).join('');
  $('#lvsel').querySelectorAll('button').forEach(b => b.onclick = () => { lvSel = +b.dataset.v; renderShelves(); });

  const box = $('#shelves');
  box.innerHTML = '';
  for (const g of GROUPS) {
    const list = st.shelves.filter(x => x.group === g.id);
    if (!list.length) continue;
    box.insertAdjacentHTML('beforeend', `<div class="grp"><span style="color:${g.color}">${ic(g.icon, 16)}</span>${g.name}</div>`);
    for (const sh of list) {
      const showApps = devSel === 'phone' || devSel === 'all';   // スマホのアプリはどの端末からでも見て、入れられる
      const items = sh.sites.filter(e => showApps || !e.startsWith('app:'));
      const now = cell(sh, lvSel);
      const row = document.createElement('div');
      row.className = 'row' + (now === 0 ? ' closed' : '') + (openShelf === sh.id ? ' open' : '');
      row.innerHTML = `<div class="rh"><div class="nm">${esc(sh.name)}${differs(sh) ? '<span class="ov"></span>' : ''}</div><div class="chips">${items.slice(0, 8).map(e => fav(e)).join('')}</div><div class="dots"></div></div>
        <div class="edit">${items.map(e => `<div class="site">${fav(e)}<span class="t">${esc(label(e))}</span><button class="x" data-e="${esc(e)}" aria-label="外す">${ic('x', 16)}</button></div>`).join('')}
        <form class="add"><input placeholder="youtube.com" autocomplete="off" spellcheck="false"><button aria-label="足す">${ic('plus', 18)}</button>${showApps ? `<button type="button" class="pick" aria-label="スマホのアプリ">${ic('device-mobile', 18)}</button>` : ''}</form><div class="picker"></div></div>`;
      const dots = row.querySelector('.dots');
      [0, 1, 2].forEach(i => {
        const v = cell(sh, i);
        const b = document.createElement('button');
        b.className = 'd' + (v === 1 ? ' o' : v === 2 ? ' w' : v === 'mix' ? ' mix' : '') + (i === lvSel ? ' cur' : '');
        b.innerHTML = v === 'mix' ? '' : ic(ST_IC[v], 14);
        b.onclick = e => {
          e.stopPropagation();
          const cur = v === 'mix' ? 0 : v;
          const nx = i === 0 ? (cur === 1 ? 2 : cur === 2 ? 0 : 1) : (cur ? 0 : 1);
          if (refuse({ type: 'setLevel', id: sh.id, idx: i, dev: devSel, value: nx }, b)) return;
          for (const d of (devSel === 'all' ? DEVS : [devSel])) {       // 先に画面を変えてから送る（待たせない）
            sh.levels[d] = (sh.levels[d] || [1, 1, 0]).slice();
            sh.levels[d][i] = nx;
          }
          renderShelves();
          refresh({ type: 'setLevel', id: sh.id, idx: i, dev: devSel, value: nx });
        };
        dots.append(b);
      });
      row.querySelector('.rh').onclick = () => { openShelf = openShelf === sh.id ? null : sh.id; renderShelves(); };
      row.querySelectorAll('.x').forEach(x => x.onclick = () => {
        if (refuse({ type: 'removeSite', id: sh.id, site: x.dataset.e }, x.closest('.site'))) return;
        sh.sites = sh.sites.filter(y => y !== x.dataset.e);
        renderShelves();
        refresh({ type: 'removeSite', id: sh.id, site: x.dataset.e });
      });
      const pk = row.querySelector('.pick');
      if (pk) pk.onclick = () => showPicker(row.querySelector('.picker'), sh.id);
      row.querySelector('form').onsubmit = e => {
        e.preventDefault();
        const inp = e.target.querySelector('input');
        if (!/\./.test(inp.value)) { shake(inp); return; }
        if (refuse({ type: 'addSite', id: sh.id, site: inp.value }, inp)) return;
        refresh({ type: 'addSite', id: sh.id, site: inp.value });
      };
      box.append(row);
    }
  }
  $('#exh').innerHTML = `<span style="color:var(--gold)">${ic('ticket', 16)}</span>例外`;
  $('#exlist').innerHTML = (st.exceptions || []).map(x => `<div class="site">${fav(x)}<span class="t">${esc(x)}</span><button class="x" data-e="${esc(x)}" aria-label="外す">${ic('x', 16)}</button></div>`).join('') +
    `<form class="add"><input placeholder="youtube.com/playlist?list=..." autocomplete="off" spellcheck="false"><button aria-label="足す">${ic('plus', 18)}</button></form>`;
  $('#exlist').querySelectorAll('.x').forEach(x => x.onclick = () => refresh({ type: 'removeException', url: x.dataset.e }));
  $('#exlist form').onsubmit = e => {
    e.preventDefault();
    const inp = e.target.querySelector('input');
    if (!/\./.test(inp.value)) { shake(inp); return; }
    if (refuse({ type: 'addException', url: inp.value }, inp)) return;
    refresh({ type: 'addException', url: inp.value });
  };
}

// スマホ：入っているアプリから選んで棚に入れる
let appsCache = null;
async function showPicker(box, id) {
  if (box.childElementCount) { box.innerHTML = ''; return; }
  if (!appsCache) appsCache = ((await send({ type: 'apps' })) || {}).apps || [];
  const inAny = new Set(st.shelves.flatMap(x => x.sites));
  box.innerHTML = `<div class="add"><input class="f" placeholder="${ic ? '' : ''}" autocomplete="off"></div><div class="plist"></div>`;
  const draw = () => {
    const f = box.querySelector('.f').value.trim().toLowerCase();
    box.querySelector('.plist').innerHTML = appsCache.filter(a => !inAny.has('app:' + a.pkg) && (!f || a.name.toLowerCase().includes(f) || a.pkg.includes(f))).slice(0, 60)
      .map(a => `<div class="site" data-p="${esc(a.pkg)}" style="cursor:pointer">${fav('app:' + a.pkg)}<span class="t">${esc(a.name)}</span>${ic('plus', 16)}</div>`).join('');
    box.querySelectorAll('[data-p]').forEach(d => d.onclick = () => { if (refuse({ type: 'addSite', id, site: 'app:' + d.dataset.p }, d)) return; appsCache = null; refresh({ type: 'addSite', id, site: 'app:' + d.dataset.p }); });
  };
  box.querySelector('.f').oninput = draw;
  if (!appsCache.length) { box.innerHTML = `<div style="display:flex;justify-content:center;padding:10px;color:var(--mute)">${ic('device-mobile', 20)}${ic('cloud-off', 20)}</div>`; appsCache = null; return; }
  draw();
}

// ---- 予定 ----
// 決まり（rules.js）：1つの予定は12時間まで・日をまたがない・1日に合わせて16時間まで
const WD = '月火水木金土日'.split('');
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function savePlans(plans, card) {
  if (planProblem(plans)) { shake(card || $('#plans')); renderPlans(true); return; }   // 決まりを破るなら変えない
  if (st.locked) st.pendingPlans = plans; else st.plans = plans;
  renderPlans(true);
  refresh({ type: 'setPlans', plans });
}
function renderWeek() {
  const dv = Math.max(0, DEVS.indexOf(st.device));
  const plans = validPlans(st.plans || []);
  $('#week').innerHTML = WD.map((w, d) => {
    const segs = plans.filter(p => p.days[d] && p.dv[dv]).map(p => {
      const a = planMin(p.from), b = planMin(p.to);
      return `<i style="left:${a / 1440 * 100}%;width:${(b - a) / 1440 * 100}%;background:${p.str === 2 ? '#e06a5a' : '#e0a83e'}"></i>`;
    }).join('');
    return `<span>${w}</span><div class="wbar">${segs}</div>`;
  }).join('');
}
function renderPlans(force) {
  renderWeek();
  // 籠城中に変えた予定は、終わってから効く（砂時計で示す）
  $('#pending').style.display = st.pendingPlans ? '' : 'none';
  $('#pending').innerHTML = st.pendingPlans ? `<span style="display:inline-flex;gap:6px;align-items:center">${ic('hourglass', 16)}${ic('lock', 16)}</span>` : '';
  const box = $('#plans');
  const act = document.activeElement;
  if (!force && act && act.classList && act.classList.contains('tm') && box.contains(act)) return;   // 時刻を打っている最中だけ書き換えない
  const plans = JSON.parse(JSON.stringify(st.pendingPlans || st.plans || []));
  box.innerHTML = '';
  plans.forEach((p, n) => {
    const c = document.createElement('div');
    c.className = 'card';
    c.innerHTML = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
        <button class="ib on" data-a="str" aria-label="強さ" style="color:${p.str === 2 ? '#e06a5a' : '#e0a83e'}">${ic(LV_IC[p.str], 24)}</button>
        <input type="time" class="tm" data-a="from" value="${esc(p.from)}"><span style="color:var(--mute)">–</span><input type="time" class="tm" data-a="to" value="${esc(p.to)}">
        <span style="flex:1"></span><button class="ib ${p.live ? 'on' : ''}" data-a="live" aria-label="配信" style="${p.live ? 'color:#ff8b8e' : ''}">${ic(p.live ? 'broadcast' : 'broadcast-off', 20)}</button><button class="ib" data-a="del" aria-label="消す">${ic('trash', 18)}</button></div>
      <div style="display:flex;justify-content:space-between">${WD.map((w, i) => `<button class="wd ${p.days[i] ? 'on' : ''}" data-d="${i}">${w}</button>`).join('')}</div>
      <div style="display:flex;gap:12px;margin-top:10px">${DEVS.map((d, i) => `<button class="ib ${p.dv[i] ? 'on' : ''}" data-v="${i}" aria-label="${d}">${ic(DEV_IC[d], 20)}</button>`).join('')}</div>`;
    c.querySelector('[data-a=str]').onclick = () => { p.str = p.str === 2 ? 1 : 2; savePlans(plans, c); };
    c.querySelector('[data-a=del]').onclick = () => { plans.splice(n, 1); savePlans(plans, c); };
    c.querySelector('[data-a=live]').onclick = () => { p.live = !p.live; savePlans(plans, c); };
    c.querySelectorAll('.tm').forEach(t => t.onchange = () => {
      const v = planMin(t.value);
      if (isNaN(v)) return;
      p[t.dataset.a] = t.value;
      // 始まりと終わりが逆になったら、もう片方を1時間ずらして直す
      if (planMin(p.to) <= planMin(p.from)) {
        if (t.dataset.a === 'from') p.to = hm(Math.min(1439, v + 60));
        else p.from = hm(Math.max(0, v - 60));
      }
      t.blur();
      savePlans(plans, c);
    });
    c.querySelectorAll('.wd').forEach(b => b.onclick = () => { p.days[+b.dataset.d] = p.days[+b.dataset.d] ? 0 : 1; savePlans(plans, c); });
    c.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { p.dv[+b.dataset.v] = p.dv[+b.dataset.v] ? 0 : 1; savePlans(plans, c); });
    box.append(c);
  });
}
$('#addplan').innerHTML = ic('plus', 22);
$('#addplan').onclick = () => {
  const plans = JSON.parse(JSON.stringify(st.pendingPlans || st.plans || []));
  plans.push({ str: 1, from: '09:00', to: '12:00', days: [1, 1, 1, 1, 1, 0, 0], dv: [1, 1, 1] });
  savePlans(plans, $('#addplan'));
};

// ---- 記録 ----
function renderRecord() {
  const bal = st.reward.bal;
  $('#rbal').textContent = Math.floor(bal);
  const h = 68 * Math.min(1, bal / 60);
  $('#rice').setAttribute('height', h);
  $('#rice').setAttribute('y', 74 - h);
  const W = st.week.days, mx = Math.max(60, ...W);
  $('#bars').innerHTML = W.map((m, i) => {
    const hh = m / mx * 86, x = 12 + i * 41;
    return `<rect x="${x}" y="${96 - hh}" width="26" height="${Math.max(hh, 2)}" rx="5" fill="${i === st.week.todayIdx ? '#e0a83e' : '#3a4352'}"/><text x="${x + 13}" y="114" text-anchor="middle" font-size="11" fill="#8a93a3">${WD[i]}</text>`;
  }).join('');
  $('#i-done').innerHTML = ic('shield-check', 22);
  $('#i-try').innerHTML = ic('swords', 22);
  $('#done').textContent = st.week.done;
  $('#tries').textContent = st.week.attempts;
  const conn = $('#conn');
  if (conn.contains(document.activeElement)) return;
  if (st.sync.has && st.sync.ok) {
    conn.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;gap:8px;color:#7fd3a6">${ic('cloud', 20)}${ic('check', 18)}</div>`;
  } else {
    conn.innerHTML = `<button class="rw" id="grab" style="margin-top:0">${ic('cloud', 20)}${ic('refresh', 16)}</button>
      <form class="add" id="tok"><input type="password" placeholder="ghp_..." autocomplete="off"><button aria-label="保存">${ic('check', 18)}</button></form>
      <div class="msg ${st.sync.ok === false ? 'err' : ''}">${esc(st.sync.err || '')}</div>`;
    $('#grab').onclick = () => { if (st.locked) { shake($('#grab')); return; } send({ type: 'connect' }); };
    $('#tok').onsubmit = e => { e.preventDefault(); const v = e.target.querySelector('input').value.trim(); if (v) refresh({ type: 'setToken', token: v }); };
  }
}

let start = 0;
try { start = +(localStorage.getItem('rojo-tab') || 0); } catch (e) {}
go(params.get('b') === '1' ? 0 : start);
refresh();
setInterval(() => refresh(), 60000);
pullPeers();
setInterval(() => { if (document.visibilityState === 'visible') pullPeers(); }, 60000);   // ほかの端末の様子は、見えているときだけ1分ごと
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pullPeers(); });
setInterval(() => { if (st) renderTop(); }, 15000);   // 輪の減り
