package com.nisenonamae.rojo

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * 更新の合図（Claude やほかの端末から「今すぐ更新して」）を待ち受ける。
 *  apk = 新しい版を入れる / sync = 設定を取りに行く / ui = 画面を読み直す / all = 全部
 * 中身は合図の名前だけ。誰が送っても「取りに行く」以上のことは起きない
 */
object Signal {
    private const val URL_BASE = "https://ntfy.sh/rojo-231d2d30e49a"
    @Volatile private var thread: Thread? = null
    /** 画面を読み直す合図が来た時刻 */
    @Volatile var uiStamp = 0L

    fun start(ctx: Context) {
        if (thread?.isAlive == true) return
        val app = ctx.applicationContext
        thread = Thread {
            while (true) {
                try {
                    val c = URL("$URL_BASE/json").openConnection() as HttpURLConnection
                    c.connectTimeout = 15_000; c.readTimeout = 120_000
                    c.inputStream.bufferedReader().forEachLine { handle(app, it) }
                } catch (_: Exception) {}
                try { Thread.sleep(10_000) } catch (_: InterruptedException) { return@Thread }
            }
        }.apply { isDaemon = true; start() }
    }

    private fun handle(ctx: Context, line: String) {
        val j = try { JSONObject(line) } catch (e: Exception) { return }
        if (j.optString("event") != "message") return
        when (j.optString("message").trim()) {
            "apk" -> Updater.maybe(ctx, 0)
            "sync" -> Lock.exec.execute { Sync.now(ctx) }
            "ui" -> uiStamp = System.currentTimeMillis()
            "all" -> { uiStamp = System.currentTimeMillis(); Lock.exec.execute { Sync.now(ctx) }; Updater.maybe(ctx, 0) }
        }
    }

    fun send(msg: String) {
        Thread {
            try {
                val c = URL(URL_BASE).openConnection() as HttpURLConnection
                c.requestMethod = "POST"; c.doOutput = true; c.connectTimeout = 10_000
                c.outputStream.use { it.write(msg.toByteArray()) }
                c.responseCode; c.disconnect()
            } catch (_: Exception) {}
        }.start()
    }
}
