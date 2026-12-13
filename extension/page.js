// 籠城 — 出撃ページ
// 同じファイルが2通りに使われる：
//  ・GitHub Pages から入れ物（shell.html）の中に読まれる（ふだん。push で自動更新）
//  ・拡張機能の中の控えとして直接開かれる（オフラインのとき）
const $ = s => document.querySelector(s);
const LOCAL = !!(window.chrome && chrome.runtime && chrome.runtime.id);
const PARENT = 'chrome-extension:';
let callId = 0;
const waiting = new Map();
const send = m => LOCAL ? chrome.runtime.sendMessage(m) : new Promise(res => {
  const id = ++callId;
  waiting.set(id, res);
  parent.postMessage({ rojo: 'call', id, msg: m }, '*');
});
if (!LOCAL) {
  window.addEventListener('message', e => {
    if (e.source !== parent || !String(e.origin).startsWith(PARENT)) return;
    const d = e.data || {};
    if (d.rojo === 'reply' && waiting.has(d.id)) { waiting.get(d.id)(d.res); waiting.delete(d.id); }
    if (d.rojo === 'windows') renderOpenWindows();
  });
  parent.postMessage({ rojo: 'ready' }, '*');
}
const CIRC = 2 * Math.PI * 52;

let st = null;
let skew = 0;          // 拡張機能の時刻とこのページの時刻の差

if (new URLSearchParams(location.search).get('b') === '1') $('#banner').classList.add('show');

const arc = $('#arc');
arc.style.strokeDasharray = CIRC;

function fmt(ms) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
  const p = n => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}

async function refresh(msg = { type: 'status' }) {
  st = await send(msg);
  skew = st.now - Date.now();
  render();
}

function render() {
  document.body.classList.toggle('locked', st.locked);
  $('#label').textContent = st.locked ? '籠城中' : '開門';

  // 出撃先
  const tiles = $('#tiles');
  tiles.replaceChildren(...st.sites.map(site => {
    const b = document.createElement('button');
    b.className = 'tile';
    b.textContent = site.name;
    const d = document.createElement('span');
    d.className = 'dom';
    d.textContent = domainOf(site.url);
    b.append(d);
    b.onclick = () => go(site.url);
    return b;
  }));

  // 閉門リスト
  $('#chips').replaceChildren(...st.blocklist.map(dom => {
    const c = document.createElement('span');
    c.className = 'chip';
    c.textContent = dom;
    const x = document.createElement('button');
    x.textContent = '×';
    x.title = '開ける（ロック外のみ）';
    x.onclick = () => refresh({ type: 'removeBlock', domain: dom });
    c.append(x);
    return c;
  }));

  // 出撃先の編集欄（入力中は上書きしない）
  const ta = $('#sitesText');
  if (document.activeElement !== ta) ta.value = st.sites.map(s => `${s.name} ${s.url}`).join('\n');

  $('#parkedBox').style.display = st.parked.length ? '' : 'none';
  $('#parkedCount').textContent = `${st.parked.length} 件`;

  renderOpenWindows();
  tick();
}

// 開いているページ（タブの代わり）。押すとその窓に切り替わる
async function renderOpenWindows() {
  if (!st || !st.locked) return;
  const items = (await send({ type: 'windows' })).windows || [];
  $('#openBox').classList.toggle('has', items.length > 0);
  $('#openList').replaceChildren(...items.map(t => {
    const b = document.createElement('button');
    b.className = 'win';
    if (t.favIconUrl && /^https?:/.test(t.favIconUrl)) {
      const img = document.createElement('img'); img.src = t.favIconUrl; b.append(img);
    }
    const s = document.createElement('span'); s.textContent = t.title || t.url; b.append(s);
    b.onclick = () => send({ type: 'focus', windowId: t.windowId });
    return b;
  }));
}
if (LOCAL) {
  chrome.windows.onCreated.addListener(() => setTimeout(renderOpenWindows, 800));
  chrome.windows.onRemoved.addListener(() => renderOpenWindows());
  chrome.tabs.onUpdated.addListener((id, info) => { if (info.title) renderOpenWindows(); });
}
window.addEventListener('focus', renderOpenWindows);

function tick() {
  if (!st) return;
  if (st.locked) {
    const now = Date.now() + skew;
    const total = Math.max(1, st.lockUntil - st.lockStart);
    const left = st.lockUntil - now;
    $('#time').textContent = fmt(left);
    arc.style.strokeDashoffset = CIRC * (1 - Math.max(0, left) / total);
    if (left <= 0) refresh();
  } else {
    $('#time').textContent = '—';
    arc.style.strokeDashoffset = 0;
  }
}
setInterval(tick, 1000);

function go(url) {
  if (st && st.locked) send({ type: 'open', url });
  else if (LOCAL) location.href = url;
  else parent.postMessage({ rojo: 'nav', url }, '*');
}

$('#searchForm').onsubmit = e => {
  e.preventDefault();
  const v = $('#q').value.trim();
  if (!v) return;
  const looksUrl = !/\s/.test(v) && /\.[a-z]{2,}(\/|$|:|\?)/i.test(v);
  const url = looksUrl
    ? (/^https?:\/\//i.test(v) ? v : 'https://' + v)
    : 'https://www.google.com/search?q=' + encodeURIComponent(v);
  $('#q').value = '';
  go(url);
};

document.querySelectorAll('.start [data-min]').forEach(b => {
  b.onclick = () => refresh({ type: 'start', minutes: Number(b.dataset.min) });
});
$('#customGo').onclick = () => {
  const n = Number($('#customMin').value);
  if (n > 0) refresh({ type: 'start', minutes: n });
};

$('#addForm').onsubmit = e => {
  e.preventDefault();
  const d = $('#addDomain').value.trim();
  if (!d) return;
  $('#addDomain').value = '';
  refresh({ type: 'addBlock', domain: d });
};

$('#saveSites').onclick = () => {
  const sites = $('#sitesText').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const i = l.lastIndexOf(' ');
    const name = i > 0 ? l.slice(0, i).trim() : domainOf(l) || l;
    let url = i > 0 ? l.slice(i + 1).trim() : l;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    return { name, url };
  });
  $('#sitesText').blur();
  refresh({ type: 'setSites', sites });
};

$('#restore').onclick = () => refresh({ type: 'restoreParked' });
$('#clearParked').onclick = () => refresh({ type: 'clearParked' });

refresh();
