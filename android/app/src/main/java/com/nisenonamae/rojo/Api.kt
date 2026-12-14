package com.nisenonamae.rojo

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/** 画面（PC と同じ app.html）からの頼みを受ける。返すものも PC の拡張機能と同じ形 */
object Api {
    private val DEVS = listOf("mac", "cb", "phone")
    fun today(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    private fun normEntry(d: String) = d.trim().lowercase()
        .removePrefix("https://").removePrefix("http://").removePrefix("www.").trimEnd('/')

    /** 画面に「変わったよ」と知らせる（MainActivity が描き直す） */
    @Volatile var onChange: (() -> Unit)? = null
    fun notifyChanged() { try { onChange?.invoke() } catch (_: Exception) {} }

    /** 設定を変えたら、止め直して GitHub に送る */
    private fun changed(ctx: Context, s: Store, o: JSONObject) {
        val old = s.settings
        val now = maxOf(Lock.now(s), old.optLong("updatedAt") + 1)
        o.put("stamps", Merge.stampChanges(old, o, now))     // どの項目をいつ変えたか
        o.put("updatedAt", now)
        s.settings = o
        Lock.reconcile(ctx, s)
        Sync.later(ctx)
    }

    private fun shelfOf(o: JSONObject, id: String): JSONObject? = Policy.shelves(o).firstOrNull { it.optString("id") == id }

    fun handle(act: MainActivity?, ctx: Context, m: JSONObject): JSONObject = synchronized(Store.LOCK) { handleLocked(ctx, m) }

    private fun handleLocked(ctx: Context, m: JSONObject): JSONObject {
        val s = Store(ctx)
        Lock.tick(ctx)
        val locked = Lock.isLocked(s)
        when (m.optString("type")) {
            "status" -> if (s.token.isNotEmpty() && System.currentTimeMillis() - s.lastPull > 60_000) Sync.later(ctx)
            "start" -> {
                val err = Lock.start(ctx, m.optInt("minutes", 25), m.optInt("strength", 1), live = m.optBoolean("live", false))
                return view(ctx, s).put("err", err ?: "")
            }
            "open" -> {
                val url = m.optString("url")
                if (locked) ctx.startActivity(Intent(ctx, FocusBrowserActivity::class.java).putExtra("url", url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                else ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            "launch" -> Policy.launch(ctx, m.optString("pkg"))
            "windows" -> return JSONObject().put("windows", JSONArray())
            "setLevel" -> {
                val o = s.settings
                shelfOf(o, m.optString("id"))?.let { sh ->
                    val idx = m.optInt("idx")
                    val raw = m.optInt("value")
                    val v = if (idx == 0) (if (raw in listOf(0, 1, 2)) raw else 1) else (if (raw != 0) 1 else 0)
                    val lv = sh.optJSONObject("levels") ?: JSONObject().also { sh.put("levels", it) }
                    val targets = if (m.optString("dev") == "all") DEVS else listOf(m.optString("dev"))
                    for (d in targets) {
                        val a = lv.optJSONArray(d) ?: JSONArray(listOf(1, 1, 0)).also { lv.put(d, it) }
                        a.put(idx, v)
                    }
                    changed(ctx, s, o)
                }
            }
            "addSite" -> {
                val raw = m.optString("site")
                val e = if (raw.startsWith("app:")) raw else normEntry(raw)
                if (e.startsWith("app:") || e.substringBefore('/').contains('.')) {
                    val o = s.settings
                    for (sh in Policy.shelves(o)) {
                        val a = sh.getJSONArray("sites")
                        for (i in a.length() - 1 downTo 0) if (a.getString(i) == e) a.remove(i)
                    }
                    shelfOf(o, m.optString("id"))?.let { it.getJSONArray("sites").put(e); changed(ctx, s, o) }
                }
            }
            "removeSite" -> {
                val o = s.settings
                shelfOf(o, m.optString("id"))?.let { sh ->
                    val a = sh.getJSONArray("sites")
                    for (i in a.length() - 1 downTo 0) if (a.getString(i) == m.optString("site")) a.remove(i)
                    changed(ctx, s, o)
                }
            }
            "addException" -> {
                val e = normEntry(m.optString("url"))
                val o = s.settings
                val a = o.optJSONArray("exceptions") ?: JSONArray().also { o.put("exceptions", it) }
                if (e.substringBefore('/').contains('.') && Policy.strList(a).none { it == e }) { a.put(e); changed(ctx, s, o) }
            }
            "removeException" -> {
                val o = s.settings
                val a = o.optJSONArray("exceptions") ?: JSONArray()
                for (i in a.length() - 1 downTo 0) if (a.getString(i) == m.optString("url")) a.remove(i)
                changed(ctx, s, o)
            }
            "setPlans" -> {
                val plans = m.optJSONArray("plans") ?: JSONArray()
                if (Rules.problem(Rules.list(plans)) == null) {      // 決まりを破る予定は保存しない
                    if (locked) { s.pendingPlans = plans; notifyChanged() }   // 籠城中に変えた予定は、終わってから効く
                    else { val o = s.settings; o.put("plans", plans); changed(ctx, s, o) }
                }
            }
            "cancelLock" -> Lock.cancel(ctx)
            "setSets" -> { val o = s.settings; o.put("sets", m.optJSONArray("sets") ?: JSONArray()); changed(ctx, s, o) }
            "setLive" -> {                       // 配信者の一覧（籠城中に足した人・OKにした人は、籠城が終わるまで見られない）
                val src = m.optJSONArray("live") ?: JSONArray(); val out = JSONArray()
                for (i in 0 until minOf(src.length(), 60)) {
                    val x = src.optJSONObject(i) ?: continue
                    if (x.optString("id").isEmpty() || !Live.chOk(x.optString("p"), x.optString("ch"))) continue
                    val y = JSONObject().put("id", x.optString("id")).put("p", x.optString("p")).put("ch", x.optString("ch"))
                        .put("name", x.optString("name", x.optString("ch")).take(60)).put("ok", x.optBoolean("ok"))
                    if (x.optString("h").isNotEmpty()) y.put("h", x.optString("h").take(60))
                    out.put(y)
                }
                val o = s.settings; o.put("live", out); changed(ctx, s, o)
            }
            "reward" -> if (!locked) {
                Lock.settleReward(s)
                val bal = s.reward.optDouble("bal", 0.0)
                s.reward = JSONObject().put("bal", bal).put("on", m.optBoolean("on") && bal > 0).put("at", System.currentTimeMillis())
                Lock.reconcile(ctx, s)
            }
            "attempt" -> attempt(s)
            "setToken" -> { s.token = m.optString("token").trim(); s.syncOk = -1; Sync.later(ctx) }
            "syncNow" -> Sync.later(ctx)
            "apps" -> {
                val pm = ctx.packageManager
                val list = Lock.launcherApps(ctx).filter { it != Shell.SHIZUKU_PKG }
                    .map { it to Policy.label(ctx, it) }.sortedBy { it.second }
                val a = JSONArray()
                for ((pkg, name) in list) a.put(JSONObject().put("pkg", pkg).put("name", name))
                return JSONObject().put("apps", a)
            }
            "connect" -> if (!locked) {      // スマホの Chrome に残っている、ほかのアプリのトークンを借りる
                val i = Intent(Intent.ACTION_VIEW, Uri.parse("https://nisenonamae.github.io/rojo/extension/app.html?give=android"))
                try { ctx.startActivity(Intent(i).setPackage("com.android.chrome").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                catch (e: Exception) { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            }
            "requestShizuku" -> Shell.requestPermission()
            "openShizuku" -> {
                val launch = ctx.packageManager.getLaunchIntentForPackage(Shell.SHIZUKU_PKG)
                val i = launch ?: Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=${Shell.SHIZUKU_PKG}"))
                ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            "openAccessibility" -> ctx.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            "retry" -> Lock.reconcile(ctx, s)
        }
        return view(ctx, s)
    }

    fun attempt(s: Store) {
        val st = s.stats
        val a = st.optJSONObject("attempts") ?: JSONObject()
        a.put(today(), a.optInt(today()) + 1)
        s.stats = st.put("attempts", a)
    }

    private fun week(s: Store): JSONObject {
        val base = Calendar.getInstance().apply { set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }
        val todayIdx = (base.get(Calendar.DAY_OF_WEEK) + 5) % 7
        val monday = (base.clone() as Calendar).apply { add(Calendar.DAY_OF_MONTH, -todayIdx) }
        val locks = s.stats.optJSONArray("locks") ?: JSONArray()
        val days = JSONArray()
        for (i in 0 until 7) {
            val a = (monday.clone() as Calendar).apply { add(Calendar.DAY_OF_MONTH, i) }.timeInMillis
            val b = a + 86_400_000L
            var mins = 0.0
            for (j in 0 until locks.length()) {
                val l = locks.getJSONObject(j)
                val st = maxOf(l.optLong("start"), a); val en = minOf(l.optLong("end"), b)
                if (en > st) mins += (en - st) / 60_000.0
            }
            days.put(Math.round(mins))
        }
        var done = 0
        for (j in 0 until locks.length()) if (locks.getJSONObject(j).optLong("end") >= monday.timeInMillis) done++
        return JSONObject().put("days", days).put("todayIdx", todayIdx).put("done", done)
            .put("attempts", s.stats.optJSONObject("attempts")?.optInt(today()) ?: 0)
    }

    fun view(ctx: Context, s: Store): JSONObject {
        val c = Policy.compute(s)
        val o = s.settings
        val names = JSONObject()
        for (sh in Policy.shelves(o)) for (e in Policy.sites(sh)) if (e.startsWith("app:")) names.put(e, Policy.label(ctx, e.removePrefix("app:")))
        val shz = Shell.state()
        val guard = GuardService.running
        return JSONObject()
            .put("api", 3).put("device", "phone")
            .put("locked", c.locked).put("now", Lock.now(s))
            .put("lockStart", s.lockStart).put("lockUntil", s.lockUntil).put("strength", s.strength)
            .put("cancelUntil", if (c.locked && s.lockKey.isNotEmpty()) s.cancelUntil else 0)
            .put("pendingPlans", s.pendingPlans ?: JSONObject.NULL)
            .put("shelves", o.optJSONArray("shelves")).put("lockSnap", s.lockSnap ?: JSONObject.NULL)
            .put("exceptions", o.optJSONArray("exceptions") ?: JSONArray())
            .put("sets", o.optJSONArray("sets") ?: JSONArray()).put("plans", o.optJSONArray("plans") ?: JSONArray())
            .put("live", o.optJSONArray("live") ?: JSONArray())
            .put("liveOk", if (c.locked) s.liveOk else true)
            .put("liveNow", Live.allowed(s, c.locked))
            .put("parked", JSONArray())
            .put("reward", JSONObject().put("bal", s.reward.optDouble("bal", 0.0)).put("on", c.rewardOn))
            .put("week", week(s))
            .put("sync", JSONObject().put("has", s.token.isNotEmpty()).put("ok", if (s.syncOk == -1) JSONObject.NULL else s.syncOk == 1).put("err", s.syncErr))
            .put("appNames", names)
            .put("setup", JSONObject()
                .put("shizuku", shz).put("shizukuInstalled", installed(ctx, Shell.SHIZUKU_PKG))
                .put("guard", guard).put("pending", s.pending)
                .put("ok", shz == "ready" && guard && !s.pending))
    }

    private fun installed(ctx: Context, pkg: String) = try { ctx.packageManager.getPackageInfo(pkg, 0); true } catch (e: Exception) { false }
}
