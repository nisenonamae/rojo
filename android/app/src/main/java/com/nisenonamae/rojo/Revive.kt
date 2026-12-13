package com.nisenonamae.rojo

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.provider.Settings
import rikka.shizuku.Shizuku

/**
 * 更新や再起動のあとに呼ばれる。
 * 見張り（ユーザー補助）が外れていたら、Shizuku の権限で自分でオンに戻す。
 */
class Revive : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val r = goAsync()
        Thread {
            try {
                // Shizuku とのつながりが届くまで少し待つ
                repeat(20) { if (runCatching { Shizuku.pingBinder() }.getOrDefault(false)) return@repeat; Thread.sleep(500) }
                ensureGuard(ctx)
                Lock.tick(ctx.applicationContext)
            } finally { r.finish() }
        }.start()
    }

    companion object {
        fun ensureGuard(ctx: Context): Boolean {
            val me = ComponentName(ctx, GuardService::class.java).flattenToString()
            val cur = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
            if (cur.split(':').any { it.equals(me, true) }) return true
            if (!Shell.ready()) return false
            val next = if (cur.isBlank()) me else "$cur:$me"
            Shell.run("settings", "put", "secure", "enabled_accessibility_services", next)
            Shell.run("settings", "put", "secure", "accessibility_enabled", "1")
            return true
        }
    }
}
