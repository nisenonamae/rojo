// 籠城 — YouTube（関連動画なし）
// 入り口は「新着・さがす・ぶらり」。見る画面は 映像・章・コメント・説明だけ（横や下のおすすめは出さない。終わっても次は勝手に始まらない）
// YouTube の中身は本体が裏で読む（peek：ふつうの読み取りと、youtubei の読み取り用の POST）。ショートは読まない
// 籠城中に YouTube が閉じているときは、この画面も閉じる

const YT_CV0 = '2.20261214.00.00';
let ytCV = YT_CV0;
try { ytCV = localStorage.getItem('rojo-ytcv') || YT_CV0; } catch (e) {}
const YT_VIDEOS = 'EgZ2aWRlb3PyBgQKAjoA', YT_STREAMS = 'EgdzdHJlYW1z8gYECgJ6AA==';
const YT_GENRES = ['宇宙', '歴史', '地理', '数学', '物理', '生き物', '料理', '鉄道', '建築', '経済', '言語', '音楽', 'ゲーム', '雑学', '旅', '科学実験'];

let ytMode = 'new';                 // new / search / bura
let ytStack = [];                   // チャンネル・シリーズ・探検（戻るで1つずつ戻る）
let ytNow = null;                   // 見ている動画
let ytQ = '', ytOnlyMine = false, ytResults = null, ytBusy = false;
let ytExQ = '', ytExRes = null;
let ytLot = null;                   // くじびきの結果
const ytMem = {};                   // 読んだものの控え（この画面を開いているあいだ）

// ---- 読み取り ----
function ytWalk(o, key, out = []) {
  const stack = [o];
  while (stack.length) {
    const x = stack.pop();
    if (!x || typeof x !== 'object') continue;
    if (Array.isArray(x)) { for (let i = x.length - 1; i >= 0; i--) stack.push(x[i]); continue; }
    for (const k in x) { if (k === key) out.push(x[k]); stack.push(x[k]); }
  }
  return out;
}
const ytTxt = o => !o ? '' : typeof o === 'string' ? o : o.simpleText || o.content || (o.runs || []).map(r => r.text).join('');
async function ytApi(ep, body, again) {
  const r = await send({ type: 'peek', url: `https://www.youtube.com/youtubei/v1/${ep}?prettyPrint=false`,
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: ytCV, hl: 'ja', gl: 'JP' } }, ...body }) });
  if (!r || r.error === 'post') throw new Error('old');                 // 本体が古い（YouTube の読み取りの口がない）
  if (!r.text) throw new Error(r.error || 'net');
  if (r.status >= 400) {
    if (!again && r.status === 400) { await ytNewCV(); return ytApi(ep, body, true); }
    throw new Error('YouTube ' + r.status);
  }
  return JSON.parse(r.text);
}
async function ytNewCV() {                              // YouTube の版が変わったら取り直す
  const r = await send({ type: 'peek', url: 'https://www.youtube.com/' });
  const m = /"clientVersion":"([\d.]+)"/.exec((r && r.text) || '');
  if (m) { ytCV = m[1]; try { localStorage.setItem('rojo-ytcv', ytCV); } catch (e) {} }
}
// 「11 日前」→ 分
function ytAgo(t) {
  const m = /(\d+)\s*(秒|分|時間|日|週間|か月|ヶ月|年)/.exec(t || '');
  if (!m) return 1e9;
  return +m[1] * { 秒: 1 / 60, 分: 1, 時間: 60, 日: 1440, 週間: 10080, か月: 43200, ヶ月: 43200, 年: 525600 }[m[2]];
}
// 新しい形の一覧（チャンネルのページ・再生リスト）
function ytLockups(j) {
  const out = [];
  for (const x of ytWalk(j, 'lockupViewModel')) {
    const md = x.metadata && x.metadata.lockupMetadataViewModel;
    if (!md || !x.contentId) continue;
    const parts = ytWalk(md.metadata, 'metadataParts').flat().map(p => ytTxt(p.text)).filter(Boolean);
    const badges = ytWalk(x.contentImage, 'thumbnailBadgeViewModel').map(b => b.text || '').filter(Boolean);
    const t = ytTxt(md.title);
    if (x.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') {
      const meta = parts.join(' ');
      out.push({ k: 'v', v: x.contentId, t, len: badges.find(b => /\d:\d/.test(b)) || '', meta: parts.join('・'), ago: ytAgo(meta),
        live: badges.some(b => /ライブ|LIVE/i.test(b)), soon: /予定|プレミア/.test(meta) });
    } else if (x.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST') {
      const src = ytWalk(x.contentImage, 'sources')[0];
      out.push({ k: 'p', id: x.contentId, t, n: badges.join(' '), img: src && src[0] && src[0].url });
    }
  }
  return out;
}
// 検索の結果（ショートは外す）
function ytVideos(j) {
  return ytWalk(j, 'videoRenderer').filter(v => v.videoId && !(v.navigationEndpoint && v.navigationEndpoint.reelWatchEndpoint)).map(v => {
    const own = (v.ownerText && v.ownerText.runs && v.ownerText.runs[0]) || {};
    const pub = ytTxt(v.publishedTimeText);
    return { k: 'v', v: v.videoId, t: ytTxt(v.title), len: ytTxt(v.lengthText), c: (own.navigationEndpoint && own.navigationEndpoint.browseEndpoint || {}).browseId || '',
      cn: own.text || '', meta: [ytTxt(v.shortViewCountText) || ytTxt(v.viewCountText), pub].filter(Boolean).join('・'), ago: ytAgo(pub),
      live: (v.badges || []).some(b => /LIVE|ライブ/.test(JSON.stringify(b))) };
  });
}
const ytAv = u => !u ? '' : u.startsWith('//') ? 'https:' + u : u;
function ytChannels(j) {
  return ytWalk(j, 'channelRenderer').map(c => {
    const th = (c.thumbnail && c.thumbnail.thumbnails) || [];
    return { id: c.channelId, name: ytTxt(c.title), av: ytAv(th.length ? th[th.length - 1].url : ''),
      sub: [ytTxt(c.subscriberCountText), ytTxt(c.videoCountText)].filter(x => x && !x.startsWith('@')).join('・'), desc: ytTxt(c.descriptionSnippet) };
  }).filter(c => c.id);
}
// 続きの読み込み（いちばん下の「もっと」）
function ytCont(j) {
  const t = ytWalk(j, 'continuationItemRenderer').map(c => (ytWalk(c, 'continuationCommand')[0] || {}).token).filter(Boolean);
  return t.length ? t[t.length - 1] : '';
}

// ---- 覚えておくもの（登録・あとで見る・シリーズ・どこまで見たか）----
const ytY = () => (st && st.yt) || { ch: [], later: [], pl: [], rate: {}, pos: {} };
let ytLocalPos = {};
try { ytLocalPos = JSON.parse(localStorage.getItem('rojo-ytpos') || '{}'); } catch (e) {}
function ytPos() {                                         // この端末で見た分と、3台で合わせた分の新しいほう
  const p = { ...(ytY().pos || {}) };
  for (const v in ytLocalPos) if (!p[v] || (ytLocalPos[v][2] || 0) > (p[v][2] || 0)) p[v] = ytLocalPos[v];
  return p;
}
const ytIsMine = id => ytY().ch.some(c => c.id === id);
const ytInLater = v => ytY().later.some(x => x.v === v);
const ytInPl = id => ytY().pl.some(x => x.id === id);
async function ytSave(patch) {
  const y = ytY();
  const next = { ch: y.ch, later: y.later, pl: y.pl, rate: y.rate || {}, ...patch, pos: ytPos() };
  const old = st.yt;
  st.yt = next;                                           // 先に描き直す（押した手応えをすぐ返す）
  const r = await send({ type: 'setYt', yt: next });
  if (r && !r.error && r.yt) { st = r; ytLocalPos = {}; try { localStorage.setItem('rojo-ytpos', '{}'); } catch (e) {} }
  else if (r && r.error) st.yt = old;
}
function ytToggleCh(c) {
  const y = ytY();
  ytSave({ ch: ytIsMine(c.id) ? y.ch.filter(x => x.id !== c.id) : [{ id: c.id, name: c.name, av: c.av || '' }, ...y.ch] });
}
function ytToggleLater(x) {
  const y = ytY();
  ytSave({ later: ytInLater(x.v) ? y.later.filter(z => z.v !== x.v) : [{ v: x.v, t: x.t, c: x.c || '', cn: x.cn || '', len: x.len || '', at: Date.now() }, ...y.later] });
}
function ytTogglePl(p) {
  const y = ytY();
  ytSave({ pl: ytInPl(p.id) ? y.pl.filter(z => z.id !== p.id) : [{ id: p.id, t: p.t, c: p.c || '', cn: p.cn || '', n: p.count || 0, at: Date.now() }, ...y.pl] });
}

// ---- 籠城中に YouTube が閉じているか ----
function ytClosed() {
  if (!st) return false;
  const sh = (st.shelves || []).find(s => s.group !== '__deleted' && (s.sites || []).includes('youtube.com'));
  let v = sh ? (((sh.levels || {})[st.device] || [1])[0] ?? 1) : 1;
  if (st.locked && v === 2) v = 0;
  if (v === 0) return true;
  if (!st.locked) return false;
  const n = Date.now() + skew;
  for (const x of (st.sessions || []).filter(x => x.until > n && (x.devs || []).includes(st.device))) {
    if ((x.block || []).includes('youtube.com')) return true;
    if (x.mode === 'allow' && !(x.allow || []).includes('youtube.com')) return true;
  }
  return false;
}

// ---- 描く ----
const ytBox = () => $('#s5');
function ytThumb(v) { return `https://i.ytimg.com/vi/${v}/mqdefault.jpg`; }
function ytBar(v) {
  const p = ytPos()[v];
  if (!p) return '';
  const f = p[3] ? 1 : p[1] ? Math.min(1, p[0] / p[1]) : 0;
  return f > 0.01 ? `<i class="ytpb" style="width:${(f * 100).toFixed(1)}%"></i>` : '';
}
function ytCard(x, i) {
  const done = (ytPos()[x.v] || [])[3];
  return `<div class="ytc${done ? ' done' : ''}" data-i="${i}">
    <div class="ytth" style="background-image:url('${ytThumb(x.v)}')">${x.len ? `<span class="ytlen">${esc(x.len)}</span>` : ''}${x.live ? '<span class="ytlv">配信</span>' : ''}${ytBar(x.v)}</div>
    <div class="ytmt"><b>${esc(x.t)}</b><span>${esc([x.cn, x.meta].filter(Boolean).join('・'))}</span></div>
    <button class="ytlater${ytInLater(x.v) ? ' on' : ''}" data-l="${i}" aria-label="あとで見る">${ic(ytInLater(x.v) ? 'bookmark-filled' : 'bookmark', 18)}</button>
  </div>`;
}
function ytBindCards(root, list, ctx) {
  root.querySelectorAll('.ytc[data-i]').forEach(el => el.onclick = e => {
    if (e.target.closest('.ytlater')) return;
    ytOpen(list[+el.dataset.i], ctx);
  });
  root.querySelectorAll('.ytlater[data-l]').forEach(b => b.onclick = e => { e.stopPropagation(); ytToggleLater(list[+b.dataset.l]); ytRender(); });
}
function ytSec(icon, label, extra = '') { return `<div class="ytsec">${ic(icon, 15)}<span>${label}</span>${extra}</div>`; }
const ytMsg = t => `<div class="ytmsg">${t}</div>`;

function ytShow() { if (!ytNow) ytRender(); }
function ytRender() {
  const box = ytBox();
  if (!box || ytNow) return;
  const y0 = window.scrollY;
  if (st && !st.yt) {                                  // 本体が古い（YouTube を読む口がまだない）
    box.innerHTML = `<div class="ytshut" style="color:var(--dim)">${ic('refresh', 28)}<div>${ANDROID ? 'アプリが新しくなると使えます' : 'この端末の籠城を入れ替えると使えます'}</div></div>`;
    return;
  }
  if (ytClosed()) {
    box.innerHTML = `<div class="ytshut">${ic('lock', 30)}<div>籠城中は YouTube を閉じています</div></div>`;
    return;
  }
  const top = ytStack[ytStack.length - 1];
  if (top) { ytRenderSub(top); window.scrollTo(0, y0); return; }
  box.innerHTML = `<div class="ytseg">
      <button data-m="new" class="${ytMode === 'new' ? 'on' : ''}">${ic('sparkles', 18)}<span>新着</span></button>
      <button data-m="search" class="${ytMode === 'search' ? 'on' : ''}">${ic('search', 18)}<span>さがす</span></button>
      <button data-m="bura" class="${ytMode === 'bura' ? 'on' : ''}">${ic('walk', 18)}<span>ぶらり</span></button>
    </div><div id="ytbody"></div>`;
  box.querySelectorAll('.ytseg button').forEach(b => b.onclick = () => { ytMode = b.dataset.m; ytRender(); window.scrollTo(0, 0); });
  if (ytMode === 'new') ytRenderNew();
  else if (ytMode === 'search') ytRenderSearch();
  else ytRenderBura();
  window.scrollTo(0, y0);
}

// ---- 新着：登録チャンネルの動画と配信アーカイブ（新しい順）----
const YT_FEED_TTL = 20 * 60e3;
function ytFeedCache(id) { try { return JSON.parse(localStorage.getItem('rojo-ytf:' + id) || 'null'); } catch (e) { return null; } }
async function ytFeedOf(c, force) {
  const old = ytFeedCache(c.id);
  if (!force && old && Date.now() - old.at < YT_FEED_TTL) return old.items;
  const [a, b] = await Promise.all([
    ytApi('browse', { browseId: c.id, params: YT_VIDEOS }).catch(() => null),
    ytApi('browse', { browseId: c.id, params: YT_STREAMS }).catch(() => null)
  ]);
  const sel = j => { const t = ytWalk(j, 'tabRenderer').find(t => t.selected); return t ? t.title : ''; };
  let items = [];
  if (a && sel(a) === '動画') items = items.concat(ytLockups(a).filter(x => x.k === 'v').slice(0, 15));
  if (b && sel(b) === 'ライブ') items = items.concat(ytLockups(b).filter(x => x.k === 'v').slice(0, 8).map(x => ({ ...x, live: true })));
  if (!a && !b) return old ? old.items : [];
  // 「11 日前」は読んだ時刻からの差なので、いつ読んだかも残す
  items = items.map(x => ({ ...x, c: c.id, cn: c.name, at: Date.now() }));
  try { localStorage.setItem('rojo-ytf:' + c.id, JSON.stringify({ at: Date.now(), items })); } catch (e) {}
  return items;
}
let ytFeedBusy = false;
async function ytRenderNew(force) {
  const body = $('#ytbody');
  const chs = ytY().ch;
  if (!chs.length) {
    body.innerHTML = `<div class="ytempty">${ic('sparkles', 28)}<div>登録したチャンネルの新しい動画が、ここに並びます</div>
      <div class="ytrow"><button class="ytbtn" id="yt2s">${ic('search', 16)}さがす</button><button class="ytbtn" id="yt2e">${ic('compass', 16)}探検</button></div></div>`;
    $('#yt2s').onclick = () => { ytMode = 'search'; ytRender(); };
    $('#yt2e').onclick = () => ytPush({ v: 'explore' });
    return;
  }
  const draw = () => {
    if (ytNow || ytMode !== 'new' || ytStack.length || !$('#ytbody')) return;
    const all = [];
    for (const c of chs) { const f = ytFeedCache(c.id); if (f) for (const x of f.items) if (!x.soon) all.push({ ...x, agoNow: x.ago + (Date.now() - (x.at || f.at)) / 60e3 }); }
    all.sort((a, b) => a.agoNow - b.agoNow);
    const list = all.slice(0, 120);
    const groups = [['今日', 1440], ['きのう', 2880], ['今週', 10080], ['もっと前', 1e12]];
    let h = `<div class="ytsec" style="justify-content:flex-end"><button class="ytib" id="ytre" aria-label="読み直す">${ic('refresh', 16)}</button></div>`, gi = -1;
    list.forEach((x, i) => {
      const g = groups.findIndex(g => x.agoNow < g[1]);
      if (g !== gi) { gi = g; h += ytSec('clock', groups[g][0]); }
      h += ytCard(x, i);
    });
    if (!list.length) h += ytMsg(ytFeedBusy ? '読んでいます…' : 'まだ読めていません');
    const y0 = window.scrollY;
    $('#ytbody').innerHTML = h;
    window.scrollTo(0, y0);
    ytBindCards($('#ytbody'), list);
    $('#ytre').onclick = () => ytRenderNew(true);
  };
  draw();
  if (ytFeedBusy) return;
  const need = chs.filter(c => { const f = ytFeedCache(c.id); return force || !f || Date.now() - f.at > YT_FEED_TTL; });
  if (!need.length) return;
  ytFeedBusy = true;
  try {
    for (let i = 0; i < need.length; i += 4) {           // 4つずつ
      await Promise.all(need.slice(i, i + 4).map(c => ytFeedOf(c, true).catch(() => {})));
      draw();
    }
  } finally { ytFeedBusy = false; draw(); }
}

// ---- さがす：YouTube 全体から（「登録だけ」で絞れる）----
function ytRenderSearch() {
  const body = $('#ytbody');
  body.innerHTML = `<form class="pill ytq" id="ytqf">${ic('search', 18)}<input id="ytqv" enterkeyhint="search" autocomplete="off" placeholder="ことばを入れて Enter" value="${esc(ytQ)}"></form>
    <div class="ytrow" style="margin:8px 0 2px"><button class="ytchip${ytOnlyMine ? ' on' : ''}" id="ytmine">${ic('users', 15)}登録だけ</button></div>
    <div id="ytres"></div>`;
  $('#ytqf').onsubmit = e => { e.preventDefault(); ytQ = $('#ytqv').value.trim(); if (ytQ) ytSearch(); };
  $('#ytmine').onclick = () => { ytOnlyMine = !ytOnlyMine; $('#ytmine').classList.toggle('on', ytOnlyMine); ytDrawResults(); };
  ytDrawResults();
}
async function ytSearch() {
  ytResults = null; ytBusy = true; ytDrawResults();
  try {
    const j = await ytApi('search', { query: ytQ });
    ytResults = { q: ytQ, items: ytVideos(j), cont: ytCont(j) };
  } catch (e) { ytResults = { q: ytQ, items: [], err: ytErr(e) }; }
  ytBusy = false; ytDrawResults();
}
async function ytSearchMore() {
  if (!ytResults || !ytResults.cont || ytBusy) return;
  ytBusy = true;
  try {
    const j = await ytApi('search', { continuation: ytResults.cont });
    ytResults.items = ytResults.items.concat(ytVideos(j)); ytResults.cont = ytCont(j);
  } catch (e) {}
  ytBusy = false; ytDrawResults();
}
function ytDrawResults() {
  const box = $('#ytres');
  if (!box) return;
  if (ytBusy && !ytResults) { box.innerHTML = ytMsg('さがしています…'); return; }
  if (!ytResults) { box.innerHTML = ''; return; }
  if (ytResults.err) { box.innerHTML = ytMsg(ytResults.err); return; }
  const list = ytResults.items.filter(x => !ytOnlyMine || ytIsMine(x.c));
  const y0 = window.scrollY;
  box.innerHTML = (list.length ? list.map(ytCard).join('') : ytMsg(ytOnlyMine ? '登録したチャンネルの動画は見つかりませんでした' : '見つかりませんでした'))
    + (ytResults.cont ? `<button class="ytmore" id="ytmore">${ic('chevrons-down', 16)}もっと</button>` : '');
  window.scrollTo(0, y0);
  ytBindCards(box, list);
  const m = $('#ytmore');
  if (m) m.onclick = () => { m.textContent = '…'; ytSearchMore(); };
}

// ---- ぶらり：続きから・シリーズ・チャンネルから・くじびき・あとで見る・探検 ----
function ytRenderBura() {
  const body = $('#ytbody');
  const y = ytY(), pos = ytPos();
  let h = '';
  // 続きから（3台のどれで止めても）
  const cont = Object.entries(pos).filter(([v, p]) => !p[3] && p[1] > 0 && p[0] / p[1] > 0.02 && p[0] / p[1] < 0.95 && p[4])
    .sort((a, b) => b[1][2] - a[1][2]).slice(0, 12).map(([v, p]) => ({ v, t: p[4], cn: p[5], c: p[6], len: '', meta: `あと${Math.max(1, Math.round((p[1] - p[0]) / 60))}分` }));
  if (cont.length) h += ytSec('player-play', '続きから') + `<div class="ythz" id="ytcont">${cont.map((x, i) => `<div class="ytmini" data-i="${i}"><div class="ytth" style="background-image:url('${ytThumb(x.v)}')">${ytBar(x.v)}</div><b>${esc(x.t)}</b><span>${esc(x.meta)}</span></div>`).join('')}</div>`;
  // シリーズ
  if (y.pl.length) h += ytSec('list-numbers', 'シリーズ') + y.pl.map((p, i) => {
    const pr = ytPlProg(p.id);
    return `<div class="ytser" data-p="${i}"><div class="ytsi">${ic('list-numbers', 20)}</div><div class="ytmt"><b>${esc(p.t)}</b><span>${esc([p.cn, pr ? `${pr.done}/${pr.total}本` : ''].filter(Boolean).join('・'))}</span>${pr ? `<i class="ytsb"><i style="width:${pr.total ? pr.done / pr.total * 100 : 0}%"></i></i>` : ''}</div></div>`;
  }).join('');
  // チャンネルから
  if (y.ch.length) h += ytSec('users', 'チャンネルから') + `<div class="ythz">${y.ch.map((c, i) => `<div class="ytav" data-c="${i}"><div style="background-image:url('${esc(c.av || '')}')"></div><span>${esc(c.name)}</span></div>`).join('')}</div>`;
  // くじびき（登録チャンネルの人気の動画から）
  if (y.ch.length) h += ytSec('dice-5', 'くじびき', `<button class="ytib" id="ytlot" aria-label="引く" style="margin-left:auto">${ic('arrows-shuffle', 16)}</button>`) + `<div id="ytlotb">${ytLot ? '' : ytMsg('引いています…')}</div>`;
  // あとで見る
  if (y.later.length) h += ytSec('bookmark', 'あとで見る') + `<div id="ytlat"></div>`;
  // 探検
  h += `<button class="ytex" id="ytex">${ic('compass', 22)}<div><b>探検</b><span>まだ知らないチャンネルを見つける</span></div></button>`;
  body.innerHTML = h;
  body.querySelectorAll('#ytcont .ytmini').forEach(el => el.onclick = () => ytOpen(cont[+el.dataset.i]));
  body.querySelectorAll('.ytser').forEach(el => el.onclick = () => { const p = y.pl[+el.dataset.p]; ytPush({ v: 'pl', id: p.id, t: p.t }); });
  body.querySelectorAll('.ytav').forEach(el => el.onclick = () => { const c = y.ch[+el.dataset.c]; ytPush({ v: 'ch', id: c.id, name: c.name, av: c.av }); });
  if (y.later.length) { $('#ytlat').innerHTML = y.later.map(ytCard).join(''); ytBindCards($('#ytlat'), y.later); }
  const lb = $('#ytlot');
  if (lb) { lb.onclick = () => { ytLot = null; ytRenderBura(); ytDraw(); }; if (ytLot) ytDrawLot(); else ytDraw(); }
  $('#ytex').onclick = () => ytPush({ v: 'explore' });
  for (const p of y.pl) if (!ytPlProg(p.id)) ytPlLoad(p.id).then(() => { if (ytMode === 'bura' && !ytStack.length && !ytNow) ytRenderBura(); }).catch(() => {});
}
async function ytPopular(c) {
  const k = 'rojo-ytpop:' + c.id;
  try { const o = JSON.parse(localStorage.getItem(k) || 'null'); if (o && Date.now() - o.at < 86400e3) return o.items; } catch (e) {}
  const j = await ytApi('browse', { browseId: c.id, params: YT_VIDEOS });
  const pop = ytSorts(j).find(x => /人気/.test(x.text));
  let items = ytLockups(j);
  const tok = pop && pop.token;
  if (tok) items = ytLockups(await ytApi('browse', { continuation: tok }));
  items = items.filter(x => x.k === 'v').slice(0, 30).map(x => ({ ...x, c: c.id, cn: c.name }));
  try { localStorage.setItem(k, JSON.stringify({ at: Date.now(), items })); } catch (e) {}
  return items;
}
let ytLotBusy = false;
async function ytDraw() {
  if (ytLotBusy) return;
  ytLotBusy = true;
  try {
    const chs = ytY().ch.slice().sort(() => Math.random() - 0.5).slice(0, 3);
    const pos = ytPos();
    const pool = (await Promise.all(chs.map(c => ytPopular(c).catch(() => [])))).flat().filter(x => !(pos[x.v] || [])[3]);
    ytLot = pool.sort(() => Math.random() - 0.5).slice(0, 4);
  } finally { ytLotBusy = false; }
  ytDrawLot();
}
function ytDrawLot() {
  const b = $('#ytlotb');
  if (!b || !ytLot) return;
  b.innerHTML = ytLot.length ? ytLot.map(ytCard).join('') : ytMsg('引けませんでした');
  ytBindCards(b, ytLot);
}

// ---- 1つ奥の画面（チャンネル・シリーズ・探検）----
function ytPush(o) { ytStack.push({ ...o, y: window.scrollY }); ytRender(); window.scrollTo(0, 0); }
function ytBack() { const o = ytStack.pop(); ytRender(); window.scrollTo(0, (o && o.y) || 0); }
function ytHead(title, right = '') {
  return `<div class="ythd"><button class="ytib" id="ytbk" aria-label="戻る">${ic('arrow-left', 20)}</button><div class="ytht">${title}</div>${right}</div>`;
}
function ytRenderSub(o) {
  const box = ytBox();
  if (o.v === 'ch') return ytRenderCh(box, o);
  if (o.v === 'pl') return ytRenderPl(box, o);
  if (o.v === 'explore') return ytRenderExplore(box, o);
}

// チャンネル：動画・配信・再生リスト、新しい順・人気順・古い順
async function ytRenderCh(box, o) {
  const mine = ytIsMine(o.id);
  box.innerHTML = ytHead(`${o.av ? `<span class="ytavs" style="background-image:url('${esc(o.av)}')"></span>` : ''}<span>${esc(o.name || '')}</span>`,
    `<button class="ytreg${mine ? ' on' : ''}" id="ytreg">${ic(mine ? 'user-check' : 'user-plus', 16)}${mine ? '登録中' : '登録'}</button>`)
    + `<div class="yttabs" id="yttabs"></div><div class="ytrow" id="ytsorts" style="margin:8px 0 4px"></div><div id="ytchl"></div>`;
  $('#ytbk').onclick = ytBack;
  $('#ytreg').onclick = () => { ytToggleCh({ id: o.id, name: o.name, av: o.av }); ytRender(); };
  if (!o.tabs) {
    $('#ytchl').innerHTML = ytMsg('読んでいます…');
    try {
      const j = await ytApi('browse', { browseId: o.id, params: YT_VIDEOS });
      const md = ytWalk(j, 'channelMetadataRenderer')[0];
      if (md) { o.name = md.title; const th = (md.avatar && md.avatar.thumbnails) || []; o.av = ytAv(th.length ? th[th.length - 1].url : o.av); }
      o.tabs = ytWalk(j, 'tabRenderer').filter(t => ['動画', 'ライブ', '再生リスト'].includes(t.title))
        .map(t => ({ title: t.title, params: (t.endpoint && t.endpoint.browseEndpoint || {}).params }));
      o.tab = o.tabs.length ? o.tabs[0].title : '';
      ytChLoaded(o, j);
      const sel = ytWalk(j, 'tabRenderer').find(t => t.selected);
      if (!sel || sel.title !== '動画') {                     // 動画がない（ショートだけなど）：最初のタブを読み直す
        if (o.tabs.length) ytChLoaded(o, await ytApi('browse', { browseId: o.id, params: o.tabs[0].params }));
        else { o.items = []; o.cont = ''; o.chips = []; o.err = 'ショートのほかに動画がありません'; }
      }
    } catch (e) { $('#ytchl').innerHTML = ytMsg(ytErr(e)); return; }
    if (ytStack[ytStack.length - 1] === o && !ytNow) ytRenderCh(box, o);
    return;
  }
  $('#yttabs').innerHTML = o.tabs.map((t, i) => `<button data-t="${i}" class="${t.title === o.tab ? 'on' : ''}">${t.title === 'ライブ' ? '配信アーカイブ' : t.title}</button>`).join('');
  box.querySelectorAll('#yttabs button').forEach(b => b.onclick = async () => {
    const t = o.tabs[+b.dataset.t];
    if (t.title === o.tab) return;
    o.tab = t.title; o.items = null; o.chips = []; o.sort = 0; ytRenderCh(box, o);
    try { ytChLoaded(o, await ytApi('browse', { browseId: o.id, params: t.params })); } catch (e) { o.items = []; o.err = ytErr(e); }
    if (ytStack[ytStack.length - 1] === o && !ytNow) ytRenderCh(box, o);
  });
  $('#ytsorts').innerHTML = (o.chips || []).map((c, i) => `<button class="ytchip${i === o.sort ? ' on' : ''}" data-s="${i}">${esc(c.text.replace('人気の動画', '人気順'))}</button>`).join('');
  box.querySelectorAll('#ytsorts .ytchip').forEach(b => b.onclick = async () => {
    const i = +b.dataset.s;
    if (i === o.sort) return;
    o.sort = i; o.items = null; ytRenderCh(box, o);
    try { const j = await ytApi('browse', { continuation: o.chips[i].token }); o.items = ytLockups(j); o.cont = ytCont(j); } catch (e) { o.items = []; o.err = ytErr(e); }
    if (ytStack[ytStack.length - 1] === o && !ytNow) ytRenderCh(box, o);
  });
  const L = $('#ytchl');
  if (!o.items) { L.innerHTML = ytMsg('読んでいます…'); return; }
  const vids = o.items.filter(x => x.k === 'v').map(x => ({ ...x, c: o.id, cn: '' , live: x.live || o.tab === 'ライブ' }));
  const pls = o.items.filter(x => x.k === 'p');
  let h = vids.map(ytCard).join('');
  h += pls.map((p, i) => `<div class="ytser" data-p="${i}"><div class="ytsi" style="background-image:url('${esc(p.img || '')}')"></div><div class="ytmt"><b>${esc(p.t)}</b><span>${esc(p.n)}</span></div>
    <button class="ytlater${ytInPl(p.id) ? ' on' : ''}" data-pl="${i}" aria-label="シリーズに入れる">${ic(ytInPl(p.id) ? 'bookmark-filled' : 'bookmarks', 18)}</button></div>`).join('');
  if (!vids.length && !pls.length) h = ytMsg(o.err || 'ありません');
  if (o.cont) h += `<button class="ytmore" id="ytchm">${ic('chevrons-down', 16)}もっと</button>`;
  const y0 = window.scrollY;
  L.innerHTML = h;
  window.scrollTo(0, y0);
  const c = { id: o.id, name: o.name };
  ytBindCards(L, vids.map(x => ({ ...x, cn: o.name })));
  L.querySelectorAll('.ytser').forEach(el => el.onclick = e => {
    if (e.target.closest('.ytlater')) return;
    const p = pls[+el.dataset.p]; ytPush({ v: 'pl', id: p.id, t: p.t });
  });
  L.querySelectorAll('[data-pl]').forEach(b => b.onclick = e => {
    e.stopPropagation(); const p = pls[+b.dataset.pl];
    ytTogglePl({ id: p.id, t: p.t, c: c.id, cn: c.name, count: parseInt(p.n) || 0 }); ytRenderCh(box, o);
  });
  const m = $('#ytchm');
  if (m) m.onclick = async () => {
    m.textContent = '…';
    try { const j = await ytApi('browse', { continuation: o.cont }); o.items = o.items.concat(ytLockups(j)); o.cont = ytCont(j); } catch (e) { o.cont = ''; }
    if (ytStack[ytStack.length - 1] === o && !ytNow) ytRenderCh(box, o);
  };
}
// 並べ替え（新しい順・人気順・古い順）：ふつうはボタンが3つ。メンバー限定のあるチャンネルは、1つのボタンから開く選択肢の中
function ytSorts(j) {
  const out = [];
  for (const c of ytWalk(j, 'chipViewModel')) {
    const sheet = ytWalk(c, 'showSheetCommand')[0];
    const items = sheet ? ytWalk(sheet, 'listItemViewModel').map(x => ({ text: ytTxt(x.title), token: (ytWalk(x, 'continuationCommand')[0] || {}).token }))
                        : [{ text: c.text || '', token: (ytWalk(c, 'continuationCommand')[0] || {}).token }];
    for (const x of items) if (x.token && /新しい|人気|古い/.test(x.text) && !out.some(y => y.text === x.text)) out.push(x);
  }
  return out;
}
function ytChLoaded(o, j) {
  o.items = ytLockups(j); o.cont = ytCont(j); o.err = '';
  o.chips = ytSorts(j);
  o.sort = Math.max(0, o.chips.findIndex(c => /新しい/.test(c.text)));
}

// シリーズ（再生リスト）：何本目まで見たか、次はどれか
function ytPlCache(id) { try { return JSON.parse(localStorage.getItem('rojo-ytpl:' + id) || 'null'); } catch (e) { return null; } }
async function ytPlLoad(id, force) {
  const old = ytPlCache(id);
  if (!force && old && Date.now() - old.at < 6 * 3600e3) return old;
  let j = await ytApi('browse', { browseId: 'VL' + id });
  const head = ytWalk(j, 'pageHeaderViewModel')[0];
  const title = head ? ytTxt(head.title && (head.title.dynamicTextViewModel || {}).text) : '';
  const own = ytWalk(j, 'videoOwnerRenderer')[0];
  let items = [];
  const add = jj => { items = items.concat(ytWalk(jj, 'playlistVideoRenderer').map(v => ({ k: 'v', v: v.videoId, t: ytTxt(v.title), len: ytTxt(v.lengthText), cn: ytTxt(v.shortBylineText), c: ((ytWalk(v.shortBylineText, 'browseEndpoint')[0]) || {}).browseId || '' }))); };
  add(j);
  for (let n = 0, tok = ytCont(j); tok && n < 5; n++) { j = await ytApi('browse', { continuation: tok }); add(j); tok = ytCont(j); }   // 600本まで
  const o = { at: Date.now(), t: title, items, own: own ? ytTxt(own.title) : '' };
  try { localStorage.setItem('rojo-ytpl:' + id, JSON.stringify(o)); } catch (e) {}
  return o;
}
function ytPlProg(id) {
  const o = ytPlCache(id);
  if (!o) return null;
  const pos = ytPos();
  return { done: o.items.filter(x => (pos[x.v] || [])[3]).length, total: o.items.length };
}
async function ytRenderPl(box, o) {
  const inPl = ytInPl(o.id);
  box.innerHTML = ytHead(`<span>${esc(o.t || '')}</span>`, `<button class="ytreg${inPl ? ' on' : ''}" id="ytplr">${ic(inPl ? 'bookmark-filled' : 'bookmarks', 16)}${inPl ? 'シリーズ' : 'シリーズに'}</button>`) + `<div id="ytpll"></div>`;
  $('#ytbk').onclick = ytBack;
  if (!o.data) {
    $('#ytpll').innerHTML = ytMsg('読んでいます…');
    try { o.data = await ytPlLoad(o.id); if (!o.t) o.t = o.data.t; } catch (e) { $('#ytpll').innerHTML = ytMsg(ytErr(e)); return; }
    if (ytStack[ytStack.length - 1] === o && !ytNow) ytRenderPl(box, o);
    return;
  }
  $('#ytplr').onclick = () => { const f = o.data.items[0] || {}; ytTogglePl({ id: o.id, t: o.t, c: f.c, cn: f.cn, count: o.data.items.length }); ytRender(); };
  const pos = ytPos(), items = o.data.items;
  const next = items.findIndex(x => !(pos[x.v] || [])[3]);
  let h = next >= 0 ? `<button class="ytnext" id="ytnx">${ic('player-play', 18)}<div><b>次は ${next + 1}本目</b><span>${esc(items[next].t)}</span></div></button>` : ytMsg('ぜんぶ見ました');
  h += items.map((x, i) => ytCard({ ...x, meta: `${i + 1}本目` }, i)).join('');
  const y0 = window.scrollY;
  $('#ytpll').innerHTML = h;
  window.scrollTo(0, y0);
  const ctx = { pl: o.id, list: items };
  ytBindCards($('#ytpll'), items, ctx);
  const nx = $('#ytnx');
  if (nx) nx.onclick = () => ytOpen(items[next], ctx);
}

// 探検：ジャンルやことばから、まだ登録していないチャンネルを見つける
function ytRenderExplore(box, o) {
  box.innerHTML = ytHead(`${ic('compass', 18)}<span>探検</span>`)
    + `<div class="ytrow ytgen">${YT_GENRES.map(g => `<button class="ytchip${g === ytExQ ? ' on' : ''}" data-g="${g}">${g}</button>`).join('')}</div>
    <form class="pill ytq" id="ytexf">${ic('search', 18)}<input id="ytexv" enterkeyhint="search" autocomplete="off" placeholder="好きなことで" value="${YT_GENRES.includes(ytExQ) ? '' : esc(ytExQ)}"></form>
    <div id="ytexr"></div>`;
  $('#ytbk').onclick = ytBack;
  box.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { ytExQ = b.dataset.g; ytExplore(box, o); });
  $('#ytexf').onsubmit = e => { e.preventDefault(); const q = $('#ytexv').value.trim(); if (q) { ytExQ = q; ytExplore(box, o); } };
  ytDrawExplore();
}
async function ytExplore(box, o) {
  ytExRes = null; ytRenderExplore(box, o); $('#ytexr').innerHTML = ytMsg('さがしています…');
  try { ytExRes = ytChannels(await ytApi('search', { query: ytExQ, params: 'EgIQAg==' })); } catch (e) { ytExRes = { err: ytErr(e) }; }
  if (ytStack[ytStack.length - 1] === o && !ytNow) ytDrawExplore();
}
function ytDrawExplore() {
  const box = $('#ytexr');
  if (!box || !ytExRes) return;
  if (ytExRes.err) { box.innerHTML = ytMsg(ytExRes.err); return; }
  const list = ytExRes.slice().sort((a, b) => ytIsMine(a.id) - ytIsMine(b.id));      // 登録していないチャンネルを先に
  box.innerHTML = list.length ? list.map((c, i) => `<div class="ytchr" data-i="${i}"><div class="ytavl" style="background-image:url('${esc(c.av)}')"></div>
    <div class="ytmt"><b>${esc(c.name)}${ytIsMine(c.id) ? `<em>${ic('user-check', 13)}</em>` : ''}</b><span>${esc(c.sub)}</span><span class="ytd">${esc(c.desc)}</span></div></div>`).join('') : ytMsg('見つかりませんでした');
  box.querySelectorAll('.ytchr').forEach(el => el.onclick = () => { const c = list[+el.dataset.i]; ytPush({ v: 'ch', id: c.id, name: c.name, av: c.av }); });
}

function ytErr(e) {
  const m = String(e && e.message || e);
  if (m === 'old') return 'この端末の籠城の本体が古いので、YouTube を読めません（入れ替えると使えます）';
  return '読めませんでした（' + m + '）';
}

// ---- 見る画面：映像・章・コメント・説明（関連動画は出さない）----
let ytT = 0, ytD = 0, ytTimer = null, ytHello = null, ytHeard = false, ytLastPush = 0;
function ytOpen(x, ctx) {
  if (!x || !x.v) return;
  if (ytClosed()) { ytRender(); return; }
  if (typeof watching !== 'undefined' && watching) closeWatch();
  const p = ytPos()[x.v];
  const start = p && !p[3] && p[0] > 15 && (!p[1] || p[0] < p[1] - 10) ? Math.floor(p[0] - 3) : 0;
  ytNow = { ...x, ctx, start, y: window.scrollY };
  ytT = start; ytD = (p && p[1]) || 0; ytHeard = false;
  document.body.classList.add('watching');
  if (window.RojoA && RojoA.setWatching) RojoA.setWatching(true);
  if (window.RojoA && RojoA.setPipChat) RojoA.setPipChat(false);      // YouTube の小窓は映像だけ
  const origin = encodeURIComponent(location.origin);
  const src = `https://www.youtube.com/embed/${x.v}?autoplay=1&rel=0&enablejsapi=1&playsinline=1&iv_load_policy=3&origin=${origin}${start ? '&start=' + start : ''}`;
  ytBox().innerHTML = `<div class="wt ytw">
    <div class="wp"><iframe id="ytp" src="${src}" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe><div class="ytend" id="ytend"></div></div>
    <div class="wc"><div class="wtool">
      ${start ? `<button class="ib" id="ytfrom0" aria-label="最初から" style="margin-right:auto;font-size:12px;gap:4px;display:flex;align-items:center;padding:0 8px">${ic('player-skip-forward', 15)}${Math.floor(start / 60)}分から・最初から</button>` : ''}
      ${ANDROID && window.RojoA && RojoA.enterPip ? `<button class="ib" id="ytpip" aria-label="小窓">${ic('picture-in-picture', 18)}</button>` : ''}
      <button class="ib${ytInLater(x.v) ? ' on' : ''}" id="ytwl" aria-label="あとで見る">${ic(ytInLater(x.v) ? 'bookmark-filled' : 'bookmark', 18)}</button>
      <button class="ib" id="ytwx" aria-label="戻る">${ic('x', 18)}</button></div>
      <div class="ytsc" id="ytsc"><div class="ytwt">${esc(x.t || '')}</div><div class="ytwc" id="ytwc">${esc(x.cn || '')}</div><div id="ytinfo">${ytMsg('読んでいます…')}</div></div>
    </div></div>`;
  window.scrollTo(0, 0);
  $('#ytwx').onclick = ytClose;
  if ($('#ytpip')) $('#ytpip').onclick = () => { if (window.RojoA && RojoA.enterPip) RojoA.enterPip(); };
  $('#ytwl').onclick = () => { ytToggleLater(ytNow); $('#ytwl').innerHTML = ic(ytInLater(x.v) ? 'bookmark-filled' : 'bookmark', 18); $('#ytwl').classList.toggle('on', ytInLater(x.v)); };
  const f0 = $('#ytfrom0');
  if (f0) f0.onclick = () => { ytCmd('seekTo', [0, true]); f0.remove(); };
  const fr = $('#ytp');
  fr.onload = () => { ytHeard = false; clearInterval(ytHello); let n = 0; ytHello = setInterval(() => { if (ytHeard || ++n > 20) { clearInterval(ytHello); return; } ytPostRaw({ event: 'listening', id: 1, channel: 'widget' }); }, 500); };
  clearInterval(ytTimer);
  ytTimer = setInterval(ytTick, 5000);
  ytLoadInfo(x);
}
function ytPostRaw(o) { const f = $('#ytp'); if (f && f.contentWindow) f.contentWindow.postMessage(JSON.stringify(o), 'https://www.youtube.com'); }
function ytCmd(func, args = []) { ytPostRaw({ event: 'command', func, args, id: 1, channel: 'widget' }); }
window.addEventListener('message', e => {
  if (e.origin !== 'https://www.youtube.com' || !ytNow) return;
  let d; try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (err) { return; }
  if (!d || !d.event) return;
  ytHeard = true;
  if (d.event === 'infoDelivery' && d.info) {
    if (typeof d.info.currentTime === 'number') ytT = d.info.currentTime;
    if (d.info.duration) ytD = d.info.duration;
    if (d.info.playerState === 0) ytEnded();
    ytMarkChapter();
  }
  if (d.event === 'onStateChange' && d.info === 0) ytEnded();
});
function ytRemember(done) {
  if (!ytNow || (!ytT && !done)) return;
  const v = ytNow.v, d = ytD || 0;
  const fin = done || (d > 0 && ytT / d > 0.95) ? 1 : 0;
  ytLocalPos[v] = [Math.round(ytT), Math.round(d), Date.now(), fin, ytNow.t || '', ytNow.cn || '', ytNow.c || ''];
  try { localStorage.setItem('rojo-ytpos', JSON.stringify(ytLocalPos)); } catch (e) {}
}
function ytTick() {
  if (!ytNow) return;
  ytRemember(false);
  if (Date.now() - ytLastPush > 10 * 60e3) { ytLastPush = Date.now(); ytSave({}); }   // 10分ごとにほかの端末にも（書きすぎない）
}
function ytEnded() {
  if (!ytNow || ytNow.ended) return;
  ytNow.ended = true;
  ytT = ytD || ytT;
  ytRemember(true);
  const ctx = ytNow.ctx, pos = ytPos();
  const cur = ctx && ctx.list ? ctx.list.findIndex(y => y.v === ytNow.v) : -1;
  const nextIdx = cur >= 0 ? ctx.list.findIndex((x, i) => i > cur && !(pos[x.v] || [])[3]) : -1;   // シリーズなら、まだ見ていない次の1本
  const e = $('#ytend');
  if (!e) return;
  e.innerHTML = `${ic('circle-check', 30)}<div>おわり</div><div class="ytrow">
    <button class="ytbtn" id="ytagain">${ic('refresh', 15)}もう一度</button>
    ${nextIdx >= 0 ? `<button class="ytbtn gold" id="ytnext">${ic('player-play', 15)}次へ</button>` : ''}
    <button class="ytbtn" id="ytdone">${ic('arrow-left', 15)}戻る</button></div>`;
  e.classList.add('on');
  $('#ytagain').onclick = () => { e.classList.remove('on'); ytNow.ended = false; ytCmd('seekTo', [0, true]); ytCmd('playVideo'); };
  $('#ytdone').onclick = ytClose;
  const n = $('#ytnext');
  if (n) n.onclick = () => { const x = ctx.list[nextIdx]; ytClose(true); ytOpen(x, ctx); };
}
function ytClose(quiet) {
  if (!ytNow) return;
  ytRemember(false);
  clearInterval(ytTimer); clearInterval(ytHello);
  const y = ytNow.y;
  ytNow = null;
  document.body.classList.remove('watching', 'pip');
  if (window.RojoA && RojoA.setWatching) RojoA.setWatching(false);
  ytLastPush = Date.now();
  ytSave({});                                     // どこまで見たかを3台に
  if (quiet === true) return;
  ytRender();
  window.scrollTo(0, y || 0);
}

// 章・説明・コメント
const YT_TS = /(^|[^\d:])((?:\d{1,2}:)?\d{1,2}:\d{2})(?![\d:])/g;
const ytSecs = s => s.split(':').reduce((a, b) => a * 60 + +b, 0);
function ytLink(t) { return esc(t).replace(YT_TS, (m, a, ts) => `${a}<a class="ytts" data-s="${ytSecs(ts)}">${ts}</a>`); }
function ytChaptersFrom(desc) {
  const out = [];
  for (const line of String(desc || '').split('\n')) {
    const m = /^\s*[\[(【]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])】]?\s*[-–—:：|]?\s*(.+?)\s*$/.exec(line) || /^\s*(.+?)\s*[-–—:：|]?\s*[\[(【]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])】]?\s*$/.exec(line);
    if (!m) continue;
    const ts = /:\d{2}$/.test(m[1]) ? m[1] : m[2], name = ts === m[1] ? m[2] : m[1];
    out.push({ s: ytSecs(ts), t: name });
  }
  return out.length >= 3 && out[0].s === 0 ? out : [];
}
let ytChaps = [], ytComTok = '';
async function ytLoadInfo(x) {
  let j;
  try { j = await ytApi('next', { videoId: x.v }); } catch (e) { if (ytNow && ytNow.v === x.v) $('#ytinfo').innerHTML = ytMsg(ytErr(e)); return; }
  if (!ytNow || ytNow.v !== x.v) return;
  const pri = ytWalk(j, 'videoPrimaryInfoRenderer')[0], own = ytWalk(j, 'videoOwnerRenderer')[0];
  if (pri && !x.t) { ytNow.t = ytTxt(pri.title); $('.ytwt').textContent = ytNow.t; }
  if (own) {
    ytNow.cn = ytTxt(own.title); ytNow.c = ((own.navigationEndpoint || {}).browseEndpoint || {}).browseId || ytNow.c;
    const th = (own.thumbnail && own.thumbnail.thumbnails) || [];
    ytNow.av = ytAv(th.length ? th[th.length - 1].url : '');
  }
  const desc = (ytWalk(j, 'attributedDescription')[0] || {}).content || '';
  const date = pri ? ytTxt(pri.dateText) : '';
  ytChaps = ytWalk(j, 'chapterRenderer').map(c => ({ s: Math.round((c.timeRangeStartMillis || 0) / 1000), t: ytTxt(c.title) }));
  if (!ytChaps.length) ytChaps = ytChaptersFrom(desc);
  const sec = ytWalk(j, 'itemSectionRenderer').find(s => s.sectionIdentifier === 'comment-item-section');
  ytComTok = sec ? (ytWalk(sec, 'continuationCommand')[0] || {}).token || '' : '';
  $('#ytwc').innerHTML = `<button class="ytchn" id="ytchn">${ytNow.av ? `<span class="ytavs" style="background-image:url('${esc(ytNow.av)}')"></span>` : ''}${esc(ytNow.cn || '')}${ytIsMine(ytNow.c) ? `<em>${ic('user-check', 13)}</em>` : ''}</button><span>${esc(date)}</span>`;
  $('#ytchn').onclick = () => { const c = { v: 'ch', id: ytNow.c, name: ytNow.cn, av: ytNow.av }; ytClose(true); ytStack.push({ ...c, y: 0 }); tab === 5 ? ytRender() : go(5); window.scrollTo(0, 0); };
  let h = '';
  if (ytChaps.length) h += ytSec('list-numbers', '章') + `<div class="ytchap">${ytChaps.map((c, i) => `<a class="ytts ytci" data-s="${c.s}" data-c="${i}"><span>${ytFmt(c.s)}</span>${esc(c.t)}</a>`).join('')}</div>`;
  if (desc) h += `<details class="ytdesc"><summary>${ic('chevron-down', 15)}説明</summary><div>${ytLink(desc)}</div></details>`;
  h += ytSec('message-2', 'コメント') + `<div id="ytcom">${ytComTok ? ytMsg('読んでいます…') : ytMsg('コメントはありません')}</div>`;
  $('#ytinfo').innerHTML = h;
  ytBindTs($('#ytinfo'));
  ytMarkChapter();
  if (ytComTok) ytLoadComments(x.v, true);
}
const ytFmt = s => { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`; };
function ytBindTs(root) {
  root.querySelectorAll('.ytts:not([data-b])').forEach(a => { a.dataset.b = 1; a.onclick = () => { ytCmd('seekTo', [+a.dataset.s, true]); ytCmd('playVideo'); ytT = +a.dataset.s; ytMarkChapter(); }; });
}
function ytMarkChapter() {
  if (!ytChaps.length) return;
  let cur = 0;
  ytChaps.forEach((c, i) => { if (ytT >= c.s) cur = i; });
  document.querySelectorAll('.ytci').forEach(a => a.classList.toggle('on', +a.dataset.c === cur));
}
async function ytLoadComments(v, first) {
  const box = $('#ytcom');
  if (!box || !ytComTok) return;
  let j;
  try { j = await ytApi('next', { continuation: ytComTok }); } catch (e) { if (first) box.innerHTML = ytMsg(ytErr(e)); return; }
  if (!ytNow || ytNow.v !== v) return;
  const acts = (j.onResponseReceivedEndpoints || []).map(a => a.reloadContinuationItemsCommand || a.appendContinuationItemsAction).filter(Boolean);
  const items = acts.length ? acts[acts.length - 1].continuationItems || [] : [];
  const last = items[items.length - 1];
  ytComTok = last && last.continuationItemRenderer ? (ytWalk(last, 'continuationCommand')[0] || {}).token || '' : '';
  const ents = ytWalk(j, 'commentEntityPayload');
  const h = ents.map(e => {
    const p = e.properties || {}, a = e.author || {}, tb = e.toolbar || {};
    return `<div class="ytcm"><div class="ytcmh"><b>${esc(a.displayName || '')}</b><span>${esc(p.publishedTime || '')}</span>${tb.likeCountNotliked ? `<span>♡ ${esc(tb.likeCountNotliked)}</span>` : ''}</div><div>${ytLink((p.content || {}).content || '')}</div></div>`;
  }).join('');
  const m = $('#ytcmore'); if (m) m.remove();
  if (first) box.innerHTML = h || ytMsg('コメントはありません'); else box.insertAdjacentHTML('beforeend', h);
  if (ytComTok) { box.insertAdjacentHTML('beforeend', `<button class="ytmore" id="ytcmore">${ic('chevrons-down', 16)}もっと</button>`); $('#ytcmore').onclick = e => { e.target.textContent = '…'; ytLoadComments(v, false); }; }
  ytBindTs(box);
}

// ---- スマホの小窓・戻る ----
window.pipMode = on => {
  const c = document.getElementById('chat');               // Twitch の自前のチャット
  document.body.classList.toggle('pip', !!on);
  document.body.classList.toggle('pipchat', !!on && !!c);
  if (c) requestAnimationFrame(() => { c.scrollTop = c.scrollHeight; });
};
// 窓の大きさが変わっても（画面分割・小窓）、いちばん下を見ていたチャットはいちばん下のまま
let ytChatBottom = true;
document.addEventListener('scroll', e => {
  const c = e.target;
  if (c && c.id === 'chat') ytChatBottom = c.scrollHeight - c.scrollTop - c.clientHeight < 60;
}, true);
if (window.ResizeObserver) new ResizeObserver(() => {
  const c = document.getElementById('chat');
  if (!c || !ytChatBottom) return;
  c.scrollTop = c.scrollHeight;
  const d = document.getElementById('cdown');
  if (d) d.classList.remove('show');
}).observe(document.documentElement);
window.pipClosed = () => { if (ytNow) ytClose(); else if (typeof watching !== 'undefined' && watching) closeWatch(); };
{
  const back = window.liveBack;
  window.liveBack = () => {
    if (ytNow) { ytClose(); return true; }
    if (tab === 5 && ytStack.length) { ytBack(); return true; }
    return back ? back() : false;
  };
}
document.addEventListener('visibilitychange', () => { if (document.hidden && ytNow) { ytRemember(false); ytLastPush = Date.now(); ytSave({}); } });
// 籠城が始まって YouTube が閉じたら、見ている画面も閉じる
function ytGuard() {
  if (ytNow && ytClosed()) ytClose();
  else if (tab === 5 && !ytNow && (ytClosed() !== !!$('.ytshut') || !$('#s5').innerHTML.trim())) ytRender();
}
