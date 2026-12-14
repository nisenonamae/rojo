// 籠城：頭脳の入れ物（本体の一部・もう変えない）
// 頭脳（brain.html）は GitHub Pages から読む。読めないときは拡張機能の中の控えを使う。
// 頭脳と本体のやりとりを取り次ぐだけ。決まりは本体が守る。
const REMOTE = 'https://nisenonamae.github.io/rojo/extension/brain.html';
const ORIGIN = new URL(REMOTE).origin;
const LOCAL = 'brain.html';
const fr = document.createElement('iframe');
document.body.append(fr);
let ready = false, timer = null;

function load(remote) {
  ready = false;
  clearTimeout(timer);
  if (remote) {
    const base = REMOTE.replace(/[^/]+$/, '');
    // 古い控えを使わないよう、頭脳のファイルを取り直してから読む
    Promise.race([
      Promise.all(['brain.html', 'brain.js', 'merge.js', 'rules.js'].map(f => fetch(base + f, { cache: 'reload' }).catch(() => {}))),
      new Promise(r => setTimeout(r, 2000))
    ]).then(() => { fr.src = REMOTE + '?t=' + Date.now(); });
    timer = setTimeout(() => { if (!ready) load(false); }, 8000);   // 読めなければ控えへ
  } else {
    fr.src = LOCAL;
  }
}

window.addEventListener('message', async e => {
  if (e.source !== fr.contentWindow) return;
  if (e.origin !== ORIGIN && e.origin !== location.origin) return;
  const d = e.data || {};
  if (d.rojo === 'b-ready') { ready = true; clearTimeout(timer); return; }
  if (d.rojo === 'b-reload') { load(true); return; }
  if (d.rojo === 'b-call' && d.msg && String(d.msg.type || '').startsWith('b:')) {
    let res;
    try { res = await chrome.runtime.sendMessage(d.msg); } catch (err) { res = { error: String(err) }; }
    fr.contentWindow.postMessage({ rojo: 'b-reply', id: d.id, res }, '*');
  }
});

// 本体からの知らせを頭脳へ
chrome.runtime.onMessage.addListener(m => {
  if (m && m.to === 'brain' && fr.contentWindow) fr.contentWindow.postMessage({ rojo: 'b-event', ev: m.ev }, '*');
});

load(true);
setInterval(() => load(true), 6 * 3600e3);       // 6時間ごとに、新しい頭脳を読み直す
