// 籠城：ブロックリスト・スケジュール・セッションの選び方（GitHub Pages から自動で届く）
// 呼び名は Freedom に合わせる：セッション・ブロックリスト・デバイス・スケジュール
const LIST_ICONS = ['book', 'math', 'language', 'school', 'brain', 'code', 'device-gamepad-2', 'movie', 'message', 'broadcast', 'moon', 'sun', 'bed', 'coffee', 'train', 'run', 'flame', 'bolt', 'target', 'star', 'heart', 'music', 'world', 'wall', 'door-off', 'list'];
const LIST_COLORS = ['#5dcaa5', '#e0a83e', '#a99cf0', '#e06a5a', '#85b7eb', '#ed93b1', '#97c459', '#f0997b'];
const tint = c => c + '26';                    // 色の薄い下地
let listView = 'lists', editId = null, lq = '', pickQ = '', pickOpen = false, delArm = null;
let selLists = [], selDevs = null;
try {
  selLists = JSON.parse(localStorage.getItem('rojo-sel-lists') || '[]');
  selDevs = JSON.parse(localStorage.getItem('rojo-sel-devs') || 'null');
} catch (e) {}

const allLists = () => (st.blocklists || []).filter(l => l && !l.deleted);
const listById = id => allLists().find(l => l.id === id);
// ピン留め → 最近使った順 → 名前
function orderedLists() {
  const used = st.listUsed || {};
  return allLists().slice().sort((a, b) => (!!b.pin - !!a.pin) || ((used[b.id] || 0) - (used[a.id] || 0)) || a.name.localeCompare(b.name, 'ja'));
}
const listCount = l => listEntries(l, st).length;
const lchip = (l, on, extra = '') => `<button class="lc ${on ? 'on' : ''}" data-l="${esc(l.id)}" style="${on ? `border-color:${l.color};background:${tint(l.color)}` : ''}${extra}"><span style="color:${l.color}">${ic(l.icon || 'list', 17)}</span><span>${esc(l.name)}</span></button>`;

// ---- セッションを始める画面：ブロックリストとデバイスを選ぶ ----
function renderPick() {
  const ids = allLists().map(l => l.id);
  selLists = selLists.filter(id => ids.includes(id));
  if (!selLists.length && ids.length) selLists = [orderedLists()[0].id];
  if (!selDevs) selDevs = DEVS.slice();
  // 選んでいるものを先頭に（たくさんあっても、選んだものが隠れない）
  const shown = orderedLists().filter(l => !pickQ || l.name.toLowerCase().includes(pickQ.toLowerCase()))
    .sort((a, b) => selLists.includes(b.id) - selLists.includes(a.id));
  $('#lpick').innerHTML = `<div class="lrow">${shown.map(l => lchip(l, selLists.includes(l.id))).join('')}</div>
    <button class="ib ${pickOpen ? 'on' : ''}" id="lpq" aria-label="さがす">${ic('search', 18)}</button>`;
  $('#lpickq').style.display = pickOpen ? '' : 'none';
  $('#lpick').querySelectorAll('[data-l]').forEach(b => b.onclick = () => {
    const id = b.dataset.l;
    selLists = selLists.includes(id) ? selLists.filter(x => x !== id) : [...selLists, id];
    try { localStorage.setItem('rojo-sel-lists', JSON.stringify(selLists)); } catch (e) {}
    renderPick(); paintDial();
  });
  $('#lpq').onclick = () => { pickOpen = !pickOpen; if (!pickOpen) pickQ = ''; renderPick(); if (pickOpen) { const i = $('#lpickq input'); i.value = pickQ; i.focus(); } };
  $('#lpickq input').oninput = e => { pickQ = e.target.value; renderPick(); };
  $('#dpick').innerHTML = DEVS.map(d => `<button class="dvb ${selDevs.includes(d) ? 'on' : ''}" data-d="${d}" aria-label="${d}">${ic(DEV_IC[d], 21)}</button>`).join('');
  $('#dpick').querySelectorAll('[data-d]').forEach(b => b.onclick = () => {
    const d = b.dataset.d;
    selDevs = selDevs.includes(d) ? selDevs.filter(x => x !== d) : [...selDevs, d];
    try { localStorage.setItem('rojo-sel-devs', JSON.stringify(selDevs)); } catch (e) {}
    renderPick();
  });
  paintDial();
}
// 輪とボタンの色：選んだ最初のブロックリストの色（セッション中はそのセッションの色）
function paintDial() {
  const col = st.locked ? ((st.main && st.main.color) || '#e0a83e') : ((listById(selLists[0]) || {}).color || '#3a4455');
  $('#arc').setAttribute('stroke', col);
  $('#knob').setAttribute('fill', col);
  const g = $('#go');
  if (g) { g.style.borderColor = col; $('#gofill').style.background = col; $('#golab').style.color = g.classList.contains('full') ? '#0d1117' : col; }
}

// ---- ブロックリストの画面 ----
function renderLists() {
  const box = $('#s1');
  if (!box.querySelector('#lview')) return;
  $('#ltabs').innerHTML = [['lists', 'list-details'], ['shelves', 'layout-list']].map(([k, i]) => `<button class="${listView === k ? 'on' : ''}" data-v="${k}" aria-label="${k === 'lists' ? 'ブロックリスト' : '棚（ふだん）'}">${ic(i, 20)}</button>`).join('');
  $('#ltabs').querySelectorAll('button').forEach(b => b.onclick = () => { listView = b.dataset.v; editId = null; renderLists(); });
  $('#lview').style.display = listView === 'lists' ? '' : 'none';
  $('#sview').style.display = listView === 'shelves' ? '' : 'none';
  if (listView !== 'lists') return;
  if (editId) { renderEditor(); return; }
  const q = lq.toLowerCase();
  const ls = orderedLists().filter(l => !q || l.name.toLowerCase().includes(q));
  const using = new Set((st.sessions || []).flatMap(x => x.lists || []));
  const row = l => `<div class="li" data-e="${esc(l.id)}"><span class="lico" style="background:${tint(l.color)};color:${l.color}">${ic(l.icon || 'list', 19)}</span>
    <span class="lnm">${esc(l.name)}</span>${using.has(l.id) ? `<span style="color:${l.color}">${ic('lock', 14)}</span>` : ''}
    <span class="lcnt">${ic(l.mode === 'allow' ? 'door-enter' : 'ban', 13)}${listCount(l)}</span>
    <button class="ib ${l.pin ? 'on' : ''}" data-pin="${esc(l.id)}" aria-label="ピン留め">${ic(l.pin ? 'pinned' : 'pin', 16)}</button></div>`;
  const pins = ls.filter(l => l.pin), rest = ls.filter(l => !l.pin);
  $('#lview').innerHTML = `<div class="pill" style="height:40px;margin-bottom:6px">${ic('search', 16)}<input id="lq" value="${esc(lq)}" autocomplete="off"></div>
    ${pins.length ? `<div class="lsec">${ic('pinned', 13)}</div>${pins.map(row).join('')}` : ''}
    ${rest.length ? `<div class="lsec">${ic('history', 13)}</div>${rest.map(row).join('')}` : ''}
    <button class="card addc" id="addlist">${ic('plus', 22)}</button>`;
  const inp = $('#lq');
  inp.oninput = () => { lq = inp.value; const p = inp.selectionStart; renderLists(); const n = $('#lq'); n.focus(); n.setSelectionRange(p, p); };
  $('#lview').querySelectorAll('[data-e]').forEach(r => r.onclick = e => { if (e.target.closest('[data-pin]')) return; editId = r.dataset.e; delArm = null; renderLists(); window.scrollTo(0, 0); });
  $('#lview').querySelectorAll('[data-pin]').forEach(b => b.onclick = () => saveLists(allLists().map(l => l.id === b.dataset.pin ? { ...l, pin: !l.pin } : l)));
  $('#addlist').onclick = () => {
    const id = Math.random().toString(36).slice(2, 9);
    const l = { id, name: '新しいリスト', icon: LIST_ICONS[allLists().length % LIST_ICONS.length], color: LIST_COLORS[allLists().length % LIST_COLORS.length], mode: 'block', shelves: [], items: [], pin: false };
    saveLists([...(st.blocklists || []), l]).then(() => { editId = id; renderLists(); });
  };
}

// ---- ブロックリストを作る・直す ----
function renderEditor() {
  const l = (st.blocklists || []).find(x => x.id === editId && !x.deleted);
  if (!l) { editId = null; renderLists(); return; }
  const shelfIn = id => (l.shelves || []).includes(id);
  const showApps = true;
  $('#lview').innerHTML = `
    <div class="eh"><button class="ib" id="eback" aria-label="戻る">${ic('arrow-left', 22)}</button>
      <span class="lico" style="background:${tint(l.color)};color:${l.color}">${ic(l.icon || 'list', 20)}</span>
      <input class="ename" id="ename" value="${esc(l.name)}" maxlength="40">
      <button class="ib ${l.pin ? 'on' : ''}" id="epin" aria-label="ピン留め">${ic(l.pin ? 'pinned' : 'pin', 18)}</button></div>
    <div class="lsec">${ic('adjustments', 13)}</div>
    <div class="seg">${[['block', 'ban', 'これを閉じる'], ['allow', 'door-enter', 'これだけ開ける']].map(([m, i, t]) => `<button class="${l.mode === m ? 'on' : ''}" data-m="${m}" style="gap:6px;font-size:13px">${ic(i, 16)}${t}</button>`).join('')}</div>
    <div class="lsec">${ic('layout-list', 13)}</div>
    <div class="lwrap">${st.shelves.filter(sh => sh.group !== '__deleted').map(sh => `<button class="lc ${shelfIn(sh.id) ? 'on' : ''}" data-sh="${esc(sh.id)}" style="${shelfIn(sh.id) ? `border-color:${l.color};background:${tint(l.color)}` : ''}">${esc(sh.name)}</button>`).join('')}</div>
    <div class="lsec">${ic('world', 13)}</div>
    <div>${(l.items || []).map(e => `<div class="site">${fav(e)}<span class="t">${esc(label(e))}</span><button class="x" data-x="${esc(e)}" aria-label="外す">${ic('x', 16)}</button></div>`).join('')}
      <form class="add" id="eadd"><input placeholder="youtube.com" autocomplete="off" spellcheck="false"><button aria-label="足す">${ic('plus', 18)}</button>${showApps ? `<button type="button" class="pick" id="eapp" aria-label="スマホのアプリ">${ic('device-mobile', 18)}</button>` : ''}</form><div class="picker" id="epicker"></div></div>
    <div class="lsec">${ic('palette', 13)}</div>
    <div class="lwrap">${LIST_COLORS.map(c => `<button class="cdot ${c === l.color ? 'on' : ''}" data-c="${c}" style="background:${c}" aria-label="色"></button>`).join('')}</div>
    <div class="lwrap" style="margin-top:10px">${LIST_ICONS.map(i => `<button class="iic ${i === l.icon ? 'on' : ''}" data-i="${i}" style="${i === l.icon ? `color:${l.color}` : ''}" aria-label="${i}">${ic(i, 19)}</button>`).join('')}</div>
    <button class="rw" id="edel" style="margin-top:22px;${delArm === l.id ? 'border-color:#e06a5a;color:#f0a99f' : 'color:var(--mute)'}">${ic(delArm === l.id ? 'check' : 'trash', 18)}</button>`;
  const upd = patch => saveLists(allLists().map(x => x.id === l.id ? { ...x, ...patch } : x), event && event.target);
  $('#eback').onclick = () => { editId = null; renderLists(); };
  const nm = $('#ename');
  nm.onchange = () => upd({ name: nm.value.trim() || l.name });
  $('#epin').onclick = () => upd({ pin: !l.pin });
  $('#lview').querySelectorAll('[data-m]').forEach(b => b.onclick = () => { if (b.dataset.m !== l.mode) upd({ mode: b.dataset.m }); });
  $('#lview').querySelectorAll('[data-sh]').forEach(b => b.onclick = () => {
    const id = b.dataset.sh;
    upd({ shelves: shelfIn(id) ? l.shelves.filter(x => x !== id) : [...(l.shelves || []), id] });
  });
  $('#lview').querySelectorAll('[data-x]').forEach(b => b.onclick = () => upd({ items: l.items.filter(x => x !== b.dataset.x) }));
  $('#eadd').onsubmit = e => {
    e.preventDefault();
    const inp = e.target.querySelector('input');
    const v = normE(inp.value);
    if (!/\./.test(v)) { shake(inp); return; }
    if (!(l.items || []).includes(v)) upd({ items: [...(l.items || []), v] });
  };
  const ea = $('#eapp');
  if (ea) ea.onclick = () => showAppPicker($('#epicker'), pkg => { const e = 'app:' + pkg; if (!(l.items || []).includes(e)) upd({ items: [...(l.items || []), e] }); });
  $('#lview').querySelectorAll('[data-c]').forEach(b => b.onclick = () => upd({ color: b.dataset.c }));
  $('#lview').querySelectorAll('[data-i]').forEach(b => b.onclick = () => upd({ icon: b.dataset.i }));
  $('#edel').onclick = () => {
    if (delArm !== l.id) { delArm = l.id; renderEditor(); setTimeout(() => { if (delArm === l.id) { delArm = null; if (editId === l.id) renderEditor(); } }, 3000); return; }
    if ((st.sessions || []).some(x => (x.lists || []).includes(l.id))) { shake($('#edel')); lockToast(); return; }   // セッションで使っている間は消せない
    delArm = null; editId = null;
    saveLists((st.blocklists || []).map(x => x.id === l.id ? { id: x.id, deleted: true } : x));
  };
}

// 保存する。セッション中に、使っているブロックリストを緩める変更は受け付けない（強める変更は、動いているセッションにもすぐ効く）
async function saveLists(next, el) {
  const old = st.blocklists || [];
  if (st.locked && listsLooser(old, next)) { if (el) shake(el.closest ? (el.closest('button,.site,input') || el) : el); lockToast(); renderLists(); return; }
  st.blocklists = next;
  renderLists();
  await refresh({ type: 'setLists', lists: next });
  if (st.locked) await refresh({ type: 'tighten' });
}
function listsLooser(oldL, newL) {
  const sNew = { ...st, blocklists: newL };
  for (const x of st.sessions || []) {
    const ids = x.lists || [];
    if (!ids.length) continue;
    const a = sessionRules(ids, st), b = sessionRules(ids, sNew);
    if (a.mode === 'allow' && b.mode !== 'allow') return true;
    const B = new Set(b.block);
    if (a.block.some(e => !B.has(e))) return true;                 // 閉じていたものを外す
    if (b.mode === 'allow') {
      const A = new Set(a.mode === 'allow' ? a.allow : []);
      if (a.mode === 'allow' && b.allow.some(e => !A.has(e))) return true;   // 開けるものを増やす
    }
    if (ids.some(id => !b.lists.includes(id))) return true;          // 使っているリストを消す
  }
  return false;
}

// スマホのアプリから選ぶ
async function showAppPicker(box, onPick) {
  if (box.childElementCount) { box.innerHTML = ''; return; }
  const apps = ((await send({ type: 'apps' })) || {}).apps || [];
  if (!apps.length) { box.innerHTML = `<div style="display:flex;justify-content:center;padding:10px;color:var(--mute)">${ic('device-mobile', 20)}${ic('cloud-off', 20)}</div>`; return; }
  box.innerHTML = `<div class="add"><input class="f" autocomplete="off"></div><div class="plist"></div>`;
  const draw = () => {
    const f = box.querySelector('.f').value.trim().toLowerCase();
    box.querySelector('.plist').innerHTML = apps.filter(a => !f || a.name.toLowerCase().includes(f) || a.pkg.includes(f)).slice(0, 60)
      .map(a => `<div class="site" data-p="${esc(a.pkg)}" style="cursor:pointer">${fav('app:' + a.pkg)}<span class="t">${esc(a.name)}</span>${ic('plus', 16)}</div>`).join('');
    box.querySelectorAll('[data-p]').forEach(d => d.onclick = () => { onPick(d.dataset.p); box.innerHTML = ''; });
  };
  box.querySelector('.f').oninput = draw;
  draw();
}

// ---- スケジュール：はじめにブロックリストとデバイスを決め、時間と曜日を決める ----
const WD = '月火水木金土日'.split('');
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
let planPickFor = null;
// 書き換えたスケジュールは「下書き」。確定を押すまで効かない（設定している途中で、いきなりセッションが始まらないように）
let draftPlans = null;
const savedPlans = () => st.pendingPlans || st.plans || [];
function savePlans(plans, card) {
  if (planProblem(plans)) { shake(card || $('#plans')); renderPlans(true); return; }   // 決まりを破るなら変えない
  draftPlans = JSON.stringify(plans) === JSON.stringify(savedPlans()) ? null : plans;
  renderPlans(true);
}
function commitPlans() {
  if (!draftPlans) return;
  const plans = draftPlans;
  draftPlans = null;
  if (st.locked) st.pendingPlans = plans; else st.plans = plans;
  renderPlans(true);
  refresh({ type: 'setPlans', plans });
}
function renderDraftBar() {
  const bar = $('#pdraft');
  if (!bar) return;
  bar.style.display = draftPlans ? '' : 'none';
  if (!draftPlans) return;
  bar.innerHTML = `<button class="pdx" id="pdx" aria-label="やめる">${ic('arrow-back-up', 18)}</button><button class="pdok" id="pdok">${ic('check', 20)}<span>確定</span></button>`;
  $('#pdok').onclick = commitPlans;
  $('#pdx').onclick = () => { draftPlans = null; planPickFor = null; renderPlans(true); };
}
function renderWeek() {
  const plans = draftPlans || savedPlans();
  const box = $('#week');
  box.innerHTML = WD.map((w, d) => {
    const bars = plans.filter(p => p.days && p.days[d]).map(p => {
      const a = planMin(p.from), b = planMin(p.to);
      if (!(b > a)) return '';
      const col = ((listById((p.lists || [])[0]) || {}).color) || '#e0a83e';
      return `<i style="left:${a / 14.4}%;width:${(b - a) / 14.4}%;background:${col}"></i>`;
    }).join('');
    return `<span>${w}</span><div class="wbar">${bars}</div>`;
  }).join('');
}
function renderPlans(force) {
  renderWeek();
  $('#pending').style.display = st.pendingPlans ? '' : 'none';
  $('#pending').innerHTML = st.pendingPlans ? `<span style="display:inline-flex;gap:6px;align-items:center">${ic('hourglass', 16)}${ic('lock', 16)}</span>` : '';
  const box = $('#plans');
  const act = document.activeElement;
  if (!force && act && act.classList && act.classList.contains('tm') && box.contains(act)) return;   // 時刻を打っている最中だけ書き換えない
  const plans = JSON.parse(JSON.stringify(draftPlans || savedPlans()));
  renderDraftBar();
  box.innerHTML = '';
  plans.forEach((p, n) => {
    p.lists = p.lists || [];
    const c = document.createElement('div');
    c.className = 'card';
    const pl = p.lists.map(listById).filter(Boolean);
    c.innerHTML = `<div class="lrow" style="margin-bottom:10px">${pl.map(l => lchip(l, true)).join('')}<button class="lc" data-a="lists" aria-label="ブロックリスト">${ic(pl.length ? 'pencil' : 'plus', 16)}</button></div>
      <div class="pickbox" style="display:${planPickFor === n ? '' : 'none'}"><div class="lwrap">${orderedLists().map(l => lchip(l, p.lists.includes(l.id))).join('')}</div></div>
      <div style="display:flex;align-items:center;gap:8px;margin:4px 0 10px">
        <input type="time" class="tm" data-a="from" value="${esc(p.from)}"><span style="color:var(--mute)">–</span><input type="time" class="tm" data-a="to" value="${esc(p.to)}"></div>
      <div style="display:flex;justify-content:space-between;align-items:center">${WD.map((w, i) => `<button class="wd ${p.days[i] ? 'on' : ''}" data-d="${i}">${w}</button>`).join('')}</div>
      <div style="display:flex;align-items:center;gap:4px;margin-top:10px">
        ${DEVS.map((d, i) => `<button class="dvb ${p.dv[i] ? 'on' : ''}" data-v="${i}" aria-label="${d}" style="width:46px;height:38px">${ic(DEV_IC[d], 19)}</button>`).join('')}
        <span style="flex:1"></span>
        <button class="ib ${p.live ? 'on' : ''}" data-a="live" aria-label="配信" style="${p.live ? 'color:#ff8b8e' : ''}">${ic(p.live ? 'broadcast' : 'broadcast-off', 20)}</button>
        <button class="ib" data-a="del" aria-label="消す">${ic('trash', 18)}</button></div>`;
    c.querySelector('[data-a=lists]').onclick = () => { planPickFor = planPickFor === n ? null : n; renderPlans(true); };
    c.querySelectorAll('.pickbox [data-l]').forEach(b => b.onclick = () => {
      const id = b.dataset.l;
      p.lists = p.lists.includes(id) ? p.lists.filter(x => x !== id) : [...p.lists, id];
      savePlans(plans, c);
    });
    c.querySelector('[data-a=del]').onclick = () => { plans.splice(n, 1); planPickFor = null; savePlans(plans, c); };
    c.querySelector('[data-a=live]').onclick = () => { p.live = !p.live; savePlans(plans, c); };
    c.querySelectorAll('.tm').forEach(t => t.onchange = () => {
      const v = planMin(t.value);
      if (isNaN(v)) return;
      p[t.dataset.a] = t.value;
      if (planMin(p.to) <= planMin(p.from)) {        // 始まりと終わりが逆になったら、もう片方を1時間ずらして直す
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
  const plans = JSON.parse(JSON.stringify(draftPlans || savedPlans()));
  const first = orderedLists()[0];
  plans.push({ id: Math.random().toString(36).slice(2, 9), lists: first ? [first.id] : [], from: '09:00', to: '12:00', days: [1, 1, 1, 1, 1, 0, 0], dv: [1, 1, 1] });
  planPickFor = plans.length - 1;
  savePlans(plans, $('#addplan'));
};
