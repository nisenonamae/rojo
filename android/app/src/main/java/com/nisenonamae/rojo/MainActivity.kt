package com.nisenonamae.rojo

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import rikka.shizuku.Shizuku

/**
 * 出撃画面。画面そのものは GitHub Pages から読む（push すれば自動で新しくなる）。
 * 読めないとき（オフラインなど）は、アプリの中の控え（assets/index.html）を出す。
 */
class MainActivity : Activity() {

    companion object {
        const val REMOTE = "https://nisenonamae.github.io/rojo/android/app/src/main/assets/index.html"
        const val LOCAL = "file:///android_asset/index.html"
    }
    private var shown = false
    private var fellBack = false

    private lateinit var web: WebView
    private lateinit var store: Store

    private val permListener = Shizuku.OnRequestPermissionResultListener { _, _ ->
        Lock.exec.execute { Revive.ensureGuard(this); js("window.refresh && refresh()") }
    }
    private val binderListener = Shizuku.OnBinderReceivedListener {
        js("window.refresh && refresh()"); Lock.tickAsync(this)
        Lock.exec.execute { Revive.ensureGuard(this) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        window.statusBarColor = 0xFF0D1117.toInt()
        window.navigationBarColor = 0xFF0D1117.toInt()
        web = WebView(this)
        web.setBackgroundColor(0xFF0D1117.toInt())
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.addJavascriptInterface(Bridge(), "Rojo")
        web.webViewClient = object : WebViewClient() {
            override fun onReceivedError(v: WebView, req: WebResourceRequest, err: WebResourceError) {
                if (req.isForMainFrame) fallback()
            }
            override fun onReceivedHttpError(v: WebView, req: WebResourceRequest, res: WebResourceResponse) {
                if (req.isForMainFrame) fallback()
            }
            override fun onPageFinished(v: WebView, url: String) { if (!fellBack) shown = true }
            // この画面の中では、ほかのページへ移らせない（開くのは集中ブラウザで）
            override fun shouldOverrideUrlLoading(v: WebView, req: WebResourceRequest): Boolean {
                val u = req.url.toString()
                return !(u.startsWith(REMOTE) || u.startsWith(LOCAL))
            }
        }
        setContentView(web)
        web.loadUrl(REMOTE + "?v=" + Updater.localVersion(this))
        Handler(Looper.getMainLooper()).postDelayed({ if (!shown) fallback() }, 6000)
        Shizuku.addRequestPermissionResultListener(permListener)
        Shizuku.addBinderReceivedListenerSticky(binderListener)
    }


    private fun fallback() {
        if (fellBack) return
        fellBack = true
        web.stopLoading()
        web.loadUrl(LOCAL)
    }

    override fun onResume() {
        super.onResume()
        Lock.tickAsync(this)
        Updater.maybe(this, 5 * 60_000L)
        Lock.exec.execute { Revive.ensureGuard(this) }
        js("window.refresh && refresh()")
    }

    override fun onDestroy() {
        Shizuku.removeRequestPermissionResultListener(permListener)
        Shizuku.removeBinderReceivedListener(binderListener)
        super.onDestroy()
    }

    private fun js(code: String) = runOnUiThread { if (::web.isInitialized) web.evaluateJavascript(code, null) }

    inner class Bridge {
        @JavascriptInterface
        fun status(): String {
            val locked = Lock.isLocked(store)
            return JSONObject()
                .put("locked", locked)
                .put("now", Lock.now(store))
                .put("lockStart", store.lockStart)
                .put("lockUntil", store.lockUntil)
                .put("shizuku", Shell.state())
                .put("guard", GuardService.running)
                .put("pending", store.pending || (!locked && store.suspended.isNotEmpty()))
                .put("shizukuInstalled", installed(Shell.SHIZUKU_PKG))
                .put("version", Updater.localVersion(this@MainActivity))
                .put("update", Updater.hasUpdate(this@MainActivity))
                .toString()
        }

        @JavascriptInterface
        fun start(minutes: Int) {
            Lock.exec.execute {
                val err = Lock.start(this@MainActivity, minutes)
                js("onStart(${JSONObject.quote(err ?: "")})")
            }
        }

        @JavascriptInterface
        fun apps(): String {
            val pm = packageManager
            val i = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val blocked = store.blockedApps
            val list = pm.queryIntentActivities(i, 0)
                .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
                .distinctBy { it.first }
                .filter { it.first != packageName && it.first != Shell.SHIZUKU_PKG }
                .sortedWith(compareByDescending<Pair<String, String>> { it.first in blocked }.thenBy { it.second })
            val a = JSONArray()
            for ((pkg, name) in list) a.put(JSONObject().put("pkg", pkg).put("name", name).put("blocked", pkg in blocked))
            return a.toString()
        }

        /** 締めるのはいつでも。緩めるのは籠城の外だけ */
        @JavascriptInterface
        fun setApp(pkg: String, on: Boolean): Boolean {
            val locked = Lock.isLocked(store)
            if (!on && locked) return false
            store.blockedApps = if (on) store.blockedApps + pkg else store.blockedApps - pkg
            if (on && locked) Lock.exec.execute { if (Shell.suspend(pkg)) store.suspended = store.suspended + pkg }
            return true
        }

        @JavascriptInterface
        fun blocklist(): String = JSONArray(store.blocklist).toString()

        @JavascriptInterface
        fun addBlock(d: String) {
            val dom = d.trim().lowercase().removePrefix("https://").removePrefix("http://").removePrefix("www.").substringBefore('/')
            if (dom.isNotEmpty() && dom !in store.blocklist) store.blocklist = store.blocklist + dom
        }

        @JavascriptInterface
        fun removeBlock(d: String): Boolean {
            if (Lock.isLocked(store)) return false
            store.blocklist = store.blocklist - d
            return true
        }

        @JavascriptInterface
        fun sites(): String = store.sitesJson

        @JavascriptInterface
        fun setSites(json: String): Boolean {
            if (Lock.isLocked(store)) return false
            JSONArray(json)   // 形が正しいか確かめる
            store.sitesJson = json
            return true
        }

        @JavascriptInterface
        fun open(url: String) {
            startActivity(Intent(this@MainActivity, FocusBrowserActivity::class.java).putExtra("url", url))
        }

        @JavascriptInterface
        fun requestShizuku() = Shell.requestPermission()

        @JavascriptInterface
        fun openAccessibility() {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }

        @JavascriptInterface
        fun openShizuku() {
            val launch = packageManager.getLaunchIntentForPackage(Shell.SHIZUKU_PKG)
            val i = launch ?: Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=${Shell.SHIZUKU_PKG}"))
            startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }

        @JavascriptInterface
        fun retry() = Lock.tickAsync(this@MainActivity)

        /** Shizuku が使えないときの手動更新（ブラウザで最新版を落とす） */
        @JavascriptInterface
        fun update() {
            if (Lock.isLocked(store)) return
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/nisenonamae/rojo/releases/download/android-latest/rojo.apk")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    private fun installed(pkg: String) = try {
        packageManager.getPackageInfo(pkg, 0); true
    } catch (e: PackageManager.NameNotFoundException) { false }
}
