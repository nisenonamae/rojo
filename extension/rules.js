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

if (typeof module !== 'undefined') module.exports = { PLAN_MAX_MIN, DAY_MAX_MIN, LOCK_MAX_MIN, planMin, dayLoad, planProblem, validPlans };
