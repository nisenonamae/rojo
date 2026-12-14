package com.nisenonamae.rojo

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.AlarmClock
import android.provider.MediaStore
import android.provider.Settings
import android.provider.Telephony
import android.telecom.TelecomManager
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.concurrent.Executors

/**
 * 籠城の本体。
 *  ・棚で「閉じる」になったアプリ（籠城中はブラウザと Playストアも）に一時停止をかける（Shizuku のシェル権限）
 *    → 一時停止は端末に保存されるので、再起動やセーフモードでも残る
 *  ・ふだん閉じる棚のアプリは、籠城していないときも止める
 *  ・終了はネットの時刻で確かめてから
 */
object Lock {
    val exec = Executors.newSingleThreadExecutor()

    private const val MAX_MIN = Rules.LOCK_MAX_MIN   // 手で始める籠城は24時間まで
    private const val OFFLINE_GRACE = 6 * 3600_000L
    private const val RESUSPEND_EVERY = 2 * 60_000L
    const val PASS_MIN = 15
    const val CANCEL_MIN = 3          // 予定で始まった籠城は、最初の3分だけ取り消せる
    private const val REWARD_RATE = 0.2
    private const val REWARD_CAP = 120.0

    /** 籠城中はいつも開かせないもの（籠城を外す入口になるもの） */
    val ALWAYS_FORBIDDEN = setOf(
        "com.android.settings", "com.oplus.settings", "com.coloros.settings",
        "com.android.vending",
        "com.android.packageinstaller", "com.google.android.packageinstaller",
        "com.coloros.safecenter", "com.oplus.safecenter",
        "com.android.permissioncontroller", "com.google.android.permissioncontroller",
        Shell.SHIZUKU_PKG
    )

    fun now(s: Store) = System.currentTimeMillis() + s.clockOffset
    fun isLocked(s: Store) = now(s) < s.lockUntil

    fun syncClock(s: Store): Boolean = try {
        val t0 = System.currentTimeMillis()
        val c = URL("https://www.google.com/generate_204").openConnection() as HttpURLConnection
        c.requestMethod = "HEAD"; c.connectTimeout = 5000; c.readTimeout = 5000; c.useCaches = false
        c.connect()
        val server = c.getHeaderFieldDate("Date", 0)
        c.disconnect()
        val t1 = System.currentTimeMillis()
        if (server > 0) { s.clockOffset = server - (t0 + t1) / 2; true } else false
    } catch (e: Exception) { false }

    /** https を開けるアプリ（ブラウザ）すべて */
    fun browsers(ctx: Context): Set<String> {
        val i = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com/"))
        return ctx.packageManager.queryIntentActivities(i, PackageManager.MATCH_ALL)
            .map { it.activityInfo.packageName }.toSet() - ctx.packageName
    }

    /** ホーム画面に出ているアプリ */
    fun launcherApps(ctx: Context): Set<String> {
        val i = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return ctx.packageManager.queryIntentActivities(i, 0).map { it.activityInfo.packageName }.toSet() - ctx.packageName
    }

    /** 強い籠城でも止めないもの（電話・メッセージ・カメラ・時計・キーボード・ホーム） */
    fun essentials(ctx: Context): Set<String> {
        val pm = ctx.packageManager
        val out = mutableSetOf(ctx.packageName, Shell.SHIZUKU_PKG, "com.android.systemui")
        fun res(i: Intent) = pm.queryIntentActivities(i, 0).forEach { out += it.activityInfo.packageName }
        res(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME))
        res(Intent(MediaStore.ACTION_IMAGE_CAPTURE))
        res(Intent(AlarmClock.ACTION_SHOW_ALARMS))
        res(Intent(Intent.ACTION_DIAL))
        try { (ctx.getSystemService(Context.TELECOM_SERVICE) as TelecomManager).defaultDialerPackage?.let { out += it } } catch (_: Exception) {}
        try { Telephony.Sms.getDefaultSmsPackage(ctx)?.let { out += it } } catch (_: Exception) {}
        try { Settings.Secure.getString(ctx.contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)?.substringBefore('/')?.let { out += it } } catch (_: Exception) {}
        return out
    }

    private var cache: Pair<Long, Set<String>>? = null
    /** いま止めておくべきアプリ */
    fun desired(ctx: Context, s: Store): Set<String> {
        val c = Policy.compute(s)
        val out = mutableSetOf<String>()
        for ((e, v) in c.st) if (e.startsWith("app:") && v == 0) out += e.removePrefix("app:")
        if (c.locked) { out += browsers(ctx); out += "com.android.vending" }
        if (c.strong) {
            val open = c.st.filter { it.key.startsWith("app:") && it.value == 1 }.keys.map { it.removePrefix("app:") }.toSet()
            out += launcherApps(ctx) - open
        }
        val keep = essentials(ctx)
        val res = out - keep
        cache = System.currentTimeMillis() to res
        return res
    }

    fun isForbidden(ctx: Context, s: Store, pkg: String): Boolean {
        if (pkg == ctx.packageName) return false
        if (pkg in ALWAYS_FORBIDDEN) return true
        val c = cache
        val set = if (c != null && System.currentTimeMillis() - c.first < 30_000) c.second else desired(ctx, s)
        return pkg in set
    }

    /** 止めるべきものを止め、外すべきものを外す */
    fun reconcile(ctx: Context, s: Store) {
        if (!Shell.ready()) { s.pending = s.suspended.isNotEmpty() && !isLocked(s); return }
        val want = desired(ctx, s)
        val have = s.suspended
        val now = have.toMutableSet()
        for (p in want - have) if (Shell.suspend(p)) now += p
        val failed = mutableSetOf<String>()
        for (p in have - want) if (Shell.unsuspend(p)) now -= p else failed += p
        s.suspended = now
        s.pending = failed.isNotEmpty()
        s.lastResuspend = System.currentTimeMillis()
    }

    /** 籠城を始める。うまくいかなかった理由を返す（null なら成功） */
    fun start(ctx: Context, minutes: Int, strength: Int, key: String = "", cancelUntil: Long = 0, fromShared: Boolean = false, live: Boolean = false): String? {
        val s = Store(ctx)
        if (!GuardService.running && !Revive.ensureGuard(ctx)) return "guard"
        if (!Shell.ready()) return "shizuku"
        if (!fromShared) syncClock(s)
        settleReward(s)
        val m = minutes.coerceIn(1, MAX_MIN)
        val n = now(s)
        val was = isLocked(s)
        val before = s.lockUntil; val beforeStr = s.strength; val beforeLive = was && s.liveOk
        s.lockUntil = maxOf(s.lockUntil, n + m * 60_000L)          // 延ばせても縮められない
        if (!was) {
            s.lockStart = n
            s.strength = if (strength == 2) 2 else 1
            s.lockKey = key
            s.cancelUntil = cancelUntil
            val cur = s.settings
            s.lockSnap = JSONObject().put("shelves", cur.optJSONArray("shelves")).put("exceptions", cur.optJSONArray("exceptions") ?: JSONArray())
                .put("live", cur.optJSONArray("live") ?: JSONArray())
            s.liveOk = live
        } else {
            if (strength == 2) s.strength = 2                        // 強めることはできても弱められない
            if (!live) s.liveOk = false                              // 配信も「だめ」にしかできない
        }
        s.reward = s.reward.put("on", false)
        s.passes = JSONObject()
        reconcile(ctx, s)
        // 三台同時：ほかの端末にも広げる（ほかから来たものは送り返さない）
        if (!fromShared && (s.lockUntil > before || s.strength > beforeStr || (beforeLive && !s.liveOk))) Shared.pushLater(ctx, s.lockUntil, s.strength, s.lockKey, s.cancelUntil, s.liveOk)
        Api.notifyChanged()
        Status.maybe(ctx)
        return null
    }

    /** 予定で始まった籠城を、最初の3分だけ取り消す */
    fun cancel(ctx: Context): Boolean {
        val s = Store(ctx)
        if (!isLocked(s) || s.lockKey.isEmpty() || now(s) >= s.cancelUntil) return false
        val key = s.lockKey
        s.cancelledKeys = s.cancelledKeys + key
        endLock(ctx, s, cancelled = true)
        Shared.cancelLater(ctx, key, now(s))
        return true
    }

    fun endLock(ctx: Context, s: Store, cancelled: Boolean = false) {
        if (!cancelled) {                            // 取り消したときは、ごほうびも記録もつけない
            val mins = maxOf(0.0, (s.lockUntil - s.lockStart) / 60_000.0)
            val rw = s.reward
            s.reward = rw.put("bal", minOf(REWARD_CAP, rw.optDouble("bal", 0.0) + mins * REWARD_RATE))
            val st = s.stats
            val locks = st.optJSONArray("locks") ?: JSONArray()
            locks.put(JSONObject().put("start", s.lockStart).put("end", s.lockUntil).put("str", s.strength))
            while (locks.length() > 200) locks.remove(0)
            s.stats = st.put("locks", locks)
        }
        s.lockUntil = 0; s.lockStart = 0; s.lockSnap = null; s.lockKey = ""; s.cancelUntil = 0; s.liveOk = false
        // 籠城中に変えた予定は、終わってから効く
        s.pendingPlans?.let { pp ->
            s.pendingPlans = null
            val old = s.settings
            val o = JSONObject(old.toString()).put("plans", pp)
            val t = maxOf(now(s), old.optLong("updatedAt") + 1)
            o.put("stamps", Merge.stampChanges(old, o, t)).put("updatedAt", t)
            s.settings = o
            Sync.later(ctx)
        }
        reconcile(ctx, s)
        Api.notifyChanged()
    }

    fun settleReward(s: Store) {
        val r = s.reward
        if (!r.optBoolean("on")) return
        val used = maxOf(0.0, (System.currentTimeMillis() - r.optLong("at")) / 60_000.0)
        val bal = maxOf(0.0, r.optDouble("bal", 0.0) - used)
        s.reward = JSONObject().put("bal", bal).put("on", bal > 0 && !isLocked(s)).put("at", System.currentTimeMillis())
    }

    /** 予定の前の同期を待ち始めた時刻（0 = 待っていない） */
    @Volatile var planWait = 0L

    /** 予定（決めた曜日と時間に、自動で籠城） */
    private fun checkPlans(ctx: Context, s: Store) {
        val cal = Calendar.getInstance().apply { timeInMillis = now(s) }
        val day = (cal.get(Calendar.DAY_OF_WEEK) + 5) % 7     // 月=0
        val nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        val plans = Rules.valid(s.settings.optJSONArray("plans"))     // 決まりを守る予定だけ使う
        for (p in plans) {
            if (p.optJSONArray("dv")?.optInt(2) != 1 || p.optJSONArray("days")?.optInt(day) != 1) continue
            fun toMin(t: String) = t.split(":").let { it[0].toInt() * 60 + (it.getOrNull(1)?.toIntOrNull() ?: 0) }
            val a = try { toMin(p.optString("from")) } catch (e: Exception) { continue }
            val b = try { toMin(p.optString("to")) } catch (e: Exception) { continue }
            if (b <= a || nowMin < a || nowMin >= b) continue
            val end = (cal.clone() as Calendar).apply { set(Calendar.HOUR_OF_DAY, b / 60); set(Calendar.MINUTE, b % 60); set(Calendar.SECOND, 0) }
            val str = p.optInt("str", 1)
            val key = "${cal.get(Calendar.YEAR)}-${cal.get(Calendar.MONTH) + 1}-${cal.get(Calendar.DAY_OF_MONTH)}|${p.optString("from")}|${p.optString("to")}"
            if (key in s.cancelledKeys) continue                    // 始まりに取り消した予定は、もう始めない
            val pLive = p.optBoolean("live", false)
            if (isLocked(s) && s.lockUntil >= end.timeInMillis - 60_000 && s.strength >= str && (pLive || !s.liveOk)) continue
            // 始める前に設定が新しいか確かめる（スリープ中にほかの端末で消した予定で閉じ込めないように）。
            // 最大30秒待つ。つながらなければそのまま始める
            val t = System.currentTimeMillis()
            val stale = s.token.isNotEmpty() && (s.syncOk != 1 || t - s.lastPull > 5 * 60_000)
            if (stale && !(planWait != 0L && t - planWait > 30_000)) {
                if (planWait == 0L) planWait = t
                Sync.later(ctx)              // 同期が終わったら、もう一度ここへ来る
                return
            }
            planWait = 0L
            start(ctx, ((end.timeInMillis - now(s)) / 60_000 + 1).toInt(), str, key, now(s) + CANCEL_MIN * 60_000L, live = pLive)
            return
        }
        planWait = 0L                        // 始める予定がない（消されていた等）
    }

    /** 定期的に呼ぶ：終了の判定・予定・止め直し・同期 */
    fun tick(ctx: Context) = synchronized(Store.LOCK) { tickLocked(ctx) }
    private fun tickLocked(ctx: Context) {
        val s = Store(ctx)
        if (s.lockUntil != 0L && now(s) >= s.lockUntil) {
            val ok = syncClock(s)
            val offlineTooLong = System.currentTimeMillis() > s.lockUntil + OFFLINE_GRACE
            if (now(s) >= s.lockUntil && (ok || offlineTooLong)) endLock(ctx, s)
        }
        settleReward(s)
        checkPlans(ctx, s)
        if (s.pending || System.currentTimeMillis() - s.lastResuspend > RESUSPEND_EVERY) reconcile(ctx, s)
        // ふだんは3分ごと。失敗していたら毎回やり直す
        if (s.token.isNotEmpty() && (s.syncOk == 0 || System.currentTimeMillis() - s.lastPull > 3 * 60_000)) Sync.later(ctx)
        Status.maybe(ctx)                    // 籠城が変わっていたら（または30分たったら）ほかの端末に知らせる
    }

    fun tickAsync(ctx: Context) = exec.execute { try { tick(ctx.applicationContext) } catch (_: Throwable) {} }
}
