package com.nisenonamae.rojo

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** 3台の様子：この端末の籠城の状態を、ほかの端末に知らせる（籠城が変わったときと30分ごと。PC の brain.js と同じ形） */
object Status {
    private const val URL_ST = "https://ntfy.sh/rojo-231d2d30e49a-st"
    @Volatile private var last = ""
    @Volatile private var lastAt = 0L

    fun maybe(ctx: Context, force: Boolean = false) {
        val s = Store(ctx)
        val locked = Lock.isLocked(s)
        val o = JSONObject().put("dev", "phone").put("locked", locked)
            .put("until", if (locked) s.lockUntil else 0).put("start", if (locked) s.lockStart else 0)
            .put("color", Sessions.main(s)?.optString("color") ?: "").put("live", locked && Sessions.active(s).all { it.optBoolean("live") }).put("at", System.currentTimeMillis())
        val key = "$locked|${o.optLong("until")}|${o.optString("color")}"
        if (!force && key == last && System.currentTimeMillis() - lastAt < 30 * 60_000L) return
        last = key; lastAt = System.currentTimeMillis()
        Live.exec.execute {
            try {
                val c = URL(URL_ST).openConnection() as HttpURLConnection
                c.requestMethod = "POST"; c.doOutput = true; c.connectTimeout = 8_000; c.readTimeout = 8_000
                c.outputStream.use { it.write(o.toString().toByteArray()) }
                c.responseCode
            } catch (_: Exception) { last = "" }
        }
    }
}
