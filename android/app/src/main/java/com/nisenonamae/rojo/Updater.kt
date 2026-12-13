package com.nisenonamae.rojo

import android.content.Context
import android.os.Build
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 自動更新。GitHub の最新版（android-latest）が新しければ、籠城の外のときに
 * Shizuku のシェル権限で黙って入れ替える（ダウンロードもインストール画面も要らない）。
 */
object Updater {
    private const val BASE = "https://github.com/nisenonamae/rojo/releases/download/android-latest/"
    private val exec = Executors.newSingleThreadExecutor()
    @Volatile var remoteVersion = 0L

    fun localVersion(ctx: Context): Long {
        val i = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        return if (Build.VERSION.SDK_INT >= 28) i.longVersionCode else @Suppress("DEPRECATION") i.versionCode.toLong()
    }

    fun hasUpdate(ctx: Context) = remoteVersion > localVersion(ctx)

    /** minGap より前に確かめていたら何もしない */
    fun maybe(ctx: Context, minGap: Long = 30 * 60_000L) {
        val app = ctx.applicationContext
        exec.execute { try { check(app, minGap) } catch (_: Throwable) {} }
    }

    private fun check(ctx: Context, minGap: Long) {
        val s = Store(ctx)
        val t = System.currentTimeMillis()
        if (t - s.lastUpdateCheck < minGap) return
        s.lastUpdateCheck = t
        remoteVersion = text(BASE + "version.txt").trim().toLongOrNull() ?: return
        val local = localVersion(ctx)
        if (remoteVersion <= local) return
        // 籠城中・解除待ちのあいだは入れ替えない（更新を抜け道にしない）
        if (s.lockUntil != 0L || s.pending || !Shell.ready()) return
        val f = File(ctx.cacheDir, "rojo-update.apk")
        download(BASE + "rojo.apk", f)
        val info = ctx.packageManager.getPackageArchiveInfo(f.path, 0) ?: return
        val v = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
        if (info.packageName != ctx.packageName || v <= local) return
        Shell.install(f)   // うまくいくと、この時点でアプリが新しい版に入れ替わる
    }

    private fun open(url: String): HttpURLConnection {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 10_000; c.readTimeout = 30_000; c.useCaches = false
        c.instanceFollowRedirects = true
        return c
    }

    private fun text(url: String): String = open(url).run {
        try { if (responseCode == 200) inputStream.bufferedReader().readText() else "" } finally { disconnect() }
    }

    private fun download(url: String, f: File) = open(url).run {
        try {
            if (responseCode != 200) throw IllegalStateException("http $responseCode")
            inputStream.use { i -> f.outputStream().use { o -> i.copyTo(o) } }
        } finally { disconnect() }
    }
}
