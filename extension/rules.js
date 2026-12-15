// 籠城の決まり（画面・PCの本体・スマホで同じものを使う）
// 予定は、間違って設定しても閉じ込められ続けることが「形の上で」起きないようにする：
//  ・1つの予定は 12時間まで、日をまたがない（始まり < 終わり）
//  ・1日に予定で籠城するのは、合わせて 16時間まで → どの日も最低8時間は必ず空く
//  ・予定で始まった籠城は、その予定の終わりで必ず終わる（延びない）
//  ・決まりを破る予定は、保存できない。別の端末から来ても、守る分だけ使う
const PLAN_MAX_MIN = 12 * 60;
const DAY_MAX_MIN = 16 * 60;
const LOCK_MAX_MIN = 24 * 60;      // 手で始める籠城は24時間まで

function planMin(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
  if (!m) return NaN;
  const h = +m[1], mi = +m[2];
  return h < 24 && mi < 60 ? h * 60 + mi : NaN;
}

// ある曜日・ある端末で、予定が占める時間（重なりは1回だけ数える）
function dayLoad(plans, d, dv) {
  const ws = plans.filter(p => p.days && p.days[d] && p.dv && p.dv[dv])
    .map(p => [planMin(p.from), planMin(p.to)]).filter(w => w[1] > w[0]).sort((a, b) => a[0] - b[0]);
  let total = 0, cs = -1, ce = -1;
  for (const [a, b] of ws) {
    if (a > ce) { if (ce > cs) total += ce - cs; cs = a; ce = b; }
    else ce = Math.max(ce, b);
  }
  if (ce > cs) total += ce - cs;
  return total;
}

// 決まりを破っていれば理由を返す（守っていれば null）
function planProblem(plans) {
  for (let i = 0; i < plans.length; i++) {
    const a = planMin(plans[i].from), b = planMin(plans[i].to);
    if (!(b > a)) return { code: 'order', i };
    if (b - a > PLAN_MAX_MIN) return { code: 'long', i };
  }
  for (let d = 0; d < 7; d++) for (let dv = 0; dv < 3; dv++) {
    if (dayLoad(plans, d, dv) > DAY_MAX_MIN) return { code: 'day', d, dv };
  }
  return null;
}

// 決まりを守る予定だけを、前から順に拾う（壊れた設定が届いても安全に動く）
function validPlans(plans) {
  const ok = [];
  for (const p of plans || []) if (!planProblem([...ok, p])) ok.push(p);
  return ok;
}

// ---- ブロックリストとセッション（画面・本体・スマホで同じ考え方）----
// ブロックリスト：{ id, name, icon, color, mode: 'block'（これを閉じる）| 'allow'（これだけ開ける）, shelves: [棚id], items: [サイト・app:アプリ], pin, deleted }
// セッション：{ id, key, devs: [端末], start, until, mode, block: [], allow: [], lists: [id], color, live, liveIds: [], ex: [], cancelUntil }
//   block＝閉じるもの / mode が allow なら allow に入っているものだけ開く
const liveLists = set => (set.blocklists || []).filter(l => l && !l.deleted);
function listEntries(l, set) {
  const out = new Set(l.items || []);
  for (const id of l.shelves || []) {
    const sh = (set.shelves || []).find(x => x.id === id);
    if (sh) for (const e of sh.sites || []) out.add(e);
  }
  return [...out];
}
// 選んだブロックリストから、セッションの決まりを作る（いくつ選んでも、閉じるほうに合わせる）
function sessionRules(ids, set) {
  const lists = liveLists(set).filter(l => ids.includes(l.id));
  const block = new Set(), allows = [];
  for (const l of lists) {
    const es = listEntries(l, set);
    if (l.mode === 'allow') allows.push(new Set(es)); else es.forEach(e => block.add(e));
  }
  let allow = [];
  if (allows.length) allow = [...allows[0]].filter(e => allows.every(a => a.has(e)) && !block.has(e));
  return { mode: allows.length ? 'allow' : 'block', block: [...block], allow, lists: lists.map(l => l.id), color: (lists[0] && lists[0].color) || '#e0a83e' };
}
// 同じセッションを2つ合わせる：終わりは遅いほう、決まりは閉じるほう（緩む方向には決して動かない）
function mergeSession(a, b) {
  if (!a) return b;
  if (!b) return a;
  const block = [...new Set([...(a.block || []), ...(b.block || [])])];
  let mode = a.mode === 'allow' || b.mode === 'allow' ? 'allow' : 'block';
  let allow = [];
  if (a.mode === 'allow' && b.mode === 'allow') { const B = new Set(b.allow || []); allow = (a.allow || []).filter(e => B.has(e)); }
  else if (a.mode === 'allow') allow = (a.allow || []).slice();
  else if (b.mode === 'allow') allow = (b.allow || []).slice();
  const bs = new Set(block);
  allow = allow.filter(e => !bs.has(e));
  const inter = (x, y) => { const Y = new Set(y || []); return (x || []).filter(e => Y.has(e)); };
  return {
    id: a.id, key: a.key || b.key || '',
    devs: [...new Set([...(a.devs || []), ...(b.devs || [])])],
    start: Math.min(a.start || Infinity, b.start || Infinity) === Infinity ? 0 : Math.min(a.start || Infinity, b.start || Infinity),
    until: Math.max(a.until || 0, b.until || 0),
    mode, block, allow,
    lists: [...new Set([...(a.lists || []), ...(b.lists || [])])],
    color: a.color || b.color,
    live: !!a.live && !!b.live,
    liveIds: inter(a.liveIds, b.liveIds),
    ex: inter(a.ex, b.ex),
    cancelUntil: Math.min(a.cancelUntil || 0, b.cancelUntil || 0),
    by: a.by || b.by || ''
  };
}
const sameSession = (a, b) => JSON.stringify(normSession(a)) === JSON.stringify(normSession(b));
function normSession(x) {
  const so = v => (v || []).slice().sort();
  return { u: x.until, m: x.mode, b: so(x.block), a: so(x.allow), l: !!x.live, li: so(x.liveIds), e: so(x.ex), d: so(x.devs) };
}

if (typeof module !== 'undefined') module.exports = { PLAN_MAX_MIN, DAY_MAX_MIN, LOCK_MAX_MIN, planMin, dayLoad, planProblem, validPlans, listEntries, sessionRules, mergeSession, sameSession };
