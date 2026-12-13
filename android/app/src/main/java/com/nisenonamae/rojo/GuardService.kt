package com.nisenonamae.rojo

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Toast

/**
 * 見張り。籠城中に、禁止アプリと「籠城を外す入口」を開かせない。
 *  ・禁止アプリ、設定、Playストア、Shizuku、アンインストールの画面 → ホームへ戻す
 *  ・電源メニュー、籠城のアンインストール確認 → 閉じる
 */
class GuardService : AccessibilityService() {

    companion object {
        @Volatile var running = false
        /** 10秒待ちを通った直後は、しばらく見逃す */
        @Volatile var passedUntil = 0L
        /** アドレスバーの場所（ブラウザごと） */
        val URL_BARS = mapOf(
            "com.android.chrome" to "com.android.chrome:id/url_bar",
            "com.chrome.beta" to "com.chrome.beta:id/url_bar",
            "com.brave.browser" to "com.brave.browser:id/url_bar",
            "com.microsoft.emmx" to "com.microsoft.emmx:id/url_bar",
            "com.kiwibrowser.browser" to "com.kiwibrowser.browser:id/url_bar"
        )
    }
    private var comp: Pair<Long, Policy.Comp>? = null
    private fun comp(): Policy.Comp {
        val c = comp
        if (c != null && System.currentTimeMillis() - c.first < 3000) return c.second
        val n = Policy.compute(store)
        comp = System.currentTimeMillis() to n
        return n
    }
    private var lastWait = 0L
    private var lastUrlCheck = 0L

    private val handler = Handler(Looper.getMainLooper())
    private val loop = object : Runnable {
        override fun run() {
            Lock.tickAsync(this@GuardService)
            Updater.maybe(this@GuardService)
            handler.postDelayed(this, 20_000)
        }
    }
    private lateinit var store: Store
    private var lastKick = 0L
    private var lastToast = 0L

    override fun onServiceConnected() {
        store = Store(this)
        running = true
        handler.post(loop)
        Signal.start(this)
    }

    override fun onDestroy() {
        running = false
        handler.removeCallbacks(loop)
        super.onDestroy()
    }

    override fun onInterrupt() {}

    override fun onAccessibilityEvent(e: AccessibilityEvent?) {
        e ?: return
        val pkg = e.packageName?.toString() ?: return
        if (pkg == packageName) return
        if (!Lock.isLocked(store)) { watchFree(e, pkg); return }

        if (Lock.isForbidden(this, store, pkg)) {
            kick(home = true)
            return
        }

        // 電源メニュー・アンインストール確認・セーフモードの案内は、文字で見分けて閉じる
        val text = collectText(e)
        val self = "籠城"
        val dangerous =
            text.contains("電源を切る") ||
            text.contains("セーフモード") ||
            (pkg == "com.android.systemui" && text.contains("再起動")) ||
            (text.contains("アンインストール") && text.contains(self)) ||
            (text.contains("ユーザー補助") && text.contains(self))
        if (dangerous) kick(home = false)
    }

    /** 籠城していないとき：10秒待ちのアプリとサイトを見張る */
    private fun watchFree(e: AccessibilityEvent, pkg: String) {
        val t = System.currentTimeMillis()
        if (t < passedUntil || t - lastWait < 2500) return
        if (e.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            when (Policy.appState(pkg, comp())) {
                2 -> { openWait(Intent().putExtra("pkg", pkg)); return }
                0 -> { kick(home = true); return }   // 止め損ねたとき
            }
        }
        val bar = URL_BARS[pkg] ?: return
        if (t - lastUrlCheck < 600) return
        lastUrlCheck = t
        val root = try { rootInActiveWindow } catch (_: Exception) { null } ?: return
        val node = try { root.findAccessibilityNodeInfosByViewId(bar).firstOrNull() } catch (_: Exception) { null } ?: return
        if (node.isFocused) return                     // 打っている最中は見ない
        val text = node.text?.toString()?.trim() ?: return
        if (!text.contains('.') || text.contains(' ')) return
        when (Policy.urlState(text, comp())) {
            2 -> openWait(Intent().putExtra("url", text).putExtra("browser", pkg))
            0 -> kick(home = true)
        }
    }

    private fun openWait(i: Intent) {
        lastWait = System.currentTimeMillis()
        startActivity(i.setClass(this, WaitActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
    }

    private fun collectText(e: AccessibilityEvent): String {
        val sb = StringBuilder()
        e.text?.forEach { sb.append(it).append(' ') }
        e.contentDescription?.let { sb.append(it).append(' ') }
        if (e.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED ||
            e.packageName == "com.android.systemui"
        ) {
            val root = try { rootInActiveWindow } catch (_: Exception) { null }
            if (root != null) walk(root, sb, 0, intArrayOf(0))
            try {
                windows?.forEach { w -> w.root?.let { r -> walk(r, sb, 0, intArrayOf(0)) } }
            } catch (_: Exception) {}
        }
        return sb.toString()
    }

    private fun walk(n: AccessibilityNodeInfo, sb: StringBuilder, depth: Int, count: IntArray) {
        if (depth > 12 || count[0] > 400) return
        count[0]++
        n.text?.let { sb.append(it).append(' ') }
        n.contentDescription?.let { sb.append(it).append(' ') }
        for (i in 0 until n.childCount) {
            val c = n.getChild(i) ?: continue
            walk(c, sb, depth + 1, count)
        }
    }

    private fun kick(home: Boolean) {
        val t = System.currentTimeMillis()
        if (t - lastKick < 300) return
        lastKick = t
        performGlobalAction(GLOBAL_ACTION_BACK)
        if (home) handler.postDelayed({ performGlobalAction(GLOBAL_ACTION_HOME) }, 120)
        if (t - lastToast > 3000) {
            lastToast = t
            if (Lock.isLocked(store)) Toast.makeText(this, "籠城中", Toast.LENGTH_SHORT).show()
        }
    }
}
