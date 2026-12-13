package com.nisenonamae.rojo

import org.json.JSONArray
import org.json.JSONObject

/**
 * 籠城の決まり（extension/rules.js と同じ）。
 * 予定は、間違って設定しても閉じ込められ続けることが「形の上で」起きないようにする：
 *  ・1つの予定は 12時間まで、日をまたがない
 *  ・1日に予定で籠城するのは、合わせて 16時間まで → どの日も最低8時間は必ず空く
 *  ・予定で始まった籠城は、その予定の終わりで必ず終わる
 *  ・決まりを破る予定は保存しない。別の端末から来ても、守る分だけ使う
 */
object Rules {
    const val PLAN_MAX_MIN = 12 * 60
    const val DAY_MAX_MIN = 16 * 60
    const val LOCK_MAX_MIN = 24 * 60

    fun planMin(t: String): Int? {
        val m = Regex("^(\\d{1,2}):(\\d{2})$").find(t) ?: return null
        val h = m.groupValues[1].toInt(); val mi = m.groupValues[2].toInt()
        return if (h < 24 && mi < 60) h * 60 + mi else null
    }

    private fun on(p: JSONObject, key: String, i: Int) = p.optJSONArray(key)?.optInt(i) == 1

    fun dayLoad(plans: List<JSONObject>, d: Int, dv: Int): Int {
        val ws = plans.filter { on(it, "days", d) && on(it, "dv", dv) }
            .mapNotNull { p -> val a = planMin(p.optString("from")); val b = planMin(p.optString("to")); if (a != null && b != null && b > a) a to b else null }
            .sortedBy { it.first }
        var total = 0; var cs = -1; var ce = -1
        for ((a, b) in ws) {
            if (a > ce) { if (ce > cs) total += ce - cs; cs = a; ce = b } else ce = maxOf(ce, b)
        }
        if (ce > cs) total += ce - cs
        return total
    }

    fun problem(plans: List<JSONObject>): String? {
        for (p in plans) {
            val a = planMin(p.optString("from")) ?: return "order"
            val b = planMin(p.optString("to")) ?: return "order"
            if (b <= a) return "order"
            if (b - a > PLAN_MAX_MIN) return "long"
        }
        for (d in 0 until 7) for (dv in 0 until 3) if (dayLoad(plans, d, dv) > DAY_MAX_MIN) return "day"
        return null
    }

    fun list(a: JSONArray?): List<JSONObject> = a?.let { (0 until it.length()).mapNotNull { i -> it.optJSONObject(i) } } ?: emptyList()

    /** 決まりを守る予定だけを、前から順に拾う */
    fun valid(a: JSONArray?): List<JSONObject> {
        val ok = mutableListOf<JSONObject>()
        for (p in list(a)) if (problem(ok + p) == null) ok += p
        return ok
    }
}
