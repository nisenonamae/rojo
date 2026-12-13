package com.nisenonamae.rojo

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 籠城の本体。
 *  ・開始：禁止アプリ・ブラウザ・Playストアに「一時停止」をかける（Shizuku のシェル権限）
 *    → 一時停止は端末に保存されるので、再起動やセーフモードでも残る
 *  ・終了：ネットの時刻で確かめてから、かけた一時停止をすべて解く
 */
object Lock {
    val exec = Executors.newSingleThreadExecutor()

    private const val MAX_MIN = 12 * 60
    private const val OFFLINE_GRACE = 6 * 3600_000L
    private const val RESUSPEND_EVERY = 2 * 60_000L

    /** 籠城中はいつも開かせないもの（籠城を外す入口になるもの） */
    val ALWAYS_FORBIDDEN = setOf(
        "com.android.settings",
        "com.oplus.settings",
        "com.coloros.settings",
        "com.android.vending",
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.coloros.safecenter",
        "com.oplus.safecenter",
        "com.android.permissioncontroller",
        "com.google.android.permissioncontroller",
        Shell.SHIZUKU_PKG
    )

    fun now(s: Store) = System.currentTimeMillis() + s.clockOffset
    fun isLocked(s: Store) = now(s) < s.lockUntil

    /** ネットの時刻を取りにいく（端末の時計をずらしても解除されないように） */
    fun syncClock(s: Store): Boolean = try {
        val t0 = System.currentTimeMillis()
        val c = URL("https://www.google.com/generate_204").openConnection() as HttpURLConnection
        c.requestMethod = "HEAD"; c.connectTimeout = 5000; c.readTimeout = 5000; c.useCaches = false
        c.connect()
        val server = c.getHeaderFieldDate("Date", 0)
        c.disconnect()
        val t1 = System.currentTimeMillis()
        if (server > 0) { s.clockOffset = server - (t0 + t1) / 2; true } else false
    } catch (e: Exception) {
        false
    }

    /** https を開けるアプリ（ブラウザ）すべて */
    fun browsers(ctx: Context): Set<String> {
        val i = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com/"))
        return ctx.packageManager.queryIntentActivities(i, PackageManager.MATCH_ALL)
            .map { it.activityInfo.packageName }.toSet() - ctx.packageName
    }

    fun targets(ctx: Context, s: Store): Set<String> =
        (s.blockedApps + browsers(ctx) + "com.android.vending") - ctx.packageName - Shell.SHIZUKU_PKG

    fun isForbidden(ctx: Context, s: Store, pkg: String): Boolean =
        pkg != ctx.packageName && (pkg in ALWAYS_FORBIDDEN || pkg in s.blockedApps || pkg in browserCache(ctx))

    private var browserList: Set<String>? = null
    private var browserAt = 0L
    private fun browserCache(ctx: Context): Set<String> {
        val t = System.currentTimeMillis()
        if (browserList == null || t - browserAt > 60_000) { browserList = browsers(ctx); browserAt = t }
        return browserList!!
    }

    /** 籠城を始める。うまくいかなかった理由を返す（null なら成功） */
    fun start(ctx: Context, minutes: Int): String? {
        val s = Store(ctx)
        if (!GuardService.running) return "ユーザー補助で「籠城の見張り」をオンにしてください"
        if (!Shell.ready()) return "Shizuku が動いていないか、許可がありません"
        syncClock(s)
        val m = minutes.coerceIn(1, MAX_MIN)
        val n = now(s)
        val wasLocked = isLocked(s)
        s.lockUntil = maxOf(s.lockUntil, n + m * 60_000L)   // 延ばせても縮められない
        if (!wasLocked) s.lockStart = n
        suspendAll(ctx, s)
        return null
    }

    fun suspendAll(ctx: Context, s: Store) {
        val done = s.suspended.toMutableSet()
        for (pkg in targets(ctx, s)) if (Shell.suspend(pkg)) done += pkg
        s.suspended = done
        s.lastResuspend = System.currentTimeMillis()
    }

    fun unsuspendAll(s: Store): Boolean {
        if (!Shell.ready()) return false
        val left = s.suspended.filterNot { Shell.unsuspend(it) }.toSet()
        s.suspended = left
        s.pending = left.isNotEmpty()
        return left.isEmpty()
    }

    /** 定期的に呼ぶ：終了の判定・解除のやり直し・一時停止のかけ直し */
    fun tick(ctx: Context) {
        val s = Store(ctx)
        if (s.lockUntil == 0L) {
            if (s.pending || s.suspended.isNotEmpty()) unsuspendAll(s)
            return
        }
        if (now(s) >= s.lockUntil) {
            val ok = syncClock(s)
            val offlineTooLong = System.currentTimeMillis() > s.lockUntil + OFFLINE_GRACE
            if (now(s) >= s.lockUntil && (ok || offlineTooLong)) {
                s.lockUntil = 0; s.lockStart = 0; s.pending = true
                unsuspendAll(s)
            }
            return
        }
        // 籠城中：新しく入ったブラウザや追加した禁止アプリにも、一時停止をかけ直す
        if (System.currentTimeMillis() - s.lastResuspend > RESUSPEND_EVERY && Shell.ready()) suspendAll(ctx, s)
    }

    fun tickAsync(ctx: Context) = exec.execute { tick(ctx.applicationContext) }
}
