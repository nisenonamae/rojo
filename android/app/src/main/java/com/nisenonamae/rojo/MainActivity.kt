package com.nisenonamae.rojo

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONArray
import org.json.JSONObject
import rikka.shizuku.Shizuku

/** 出撃画面（中身は assets/index.html） */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private lateinit var store: Store

    private val permListener = Shizuku.OnRequestPermissionResultListener { _, _ -> js("refresh()") }
    private val binderListener = Shizuku.OnBinderReceivedListener { js("refresh()"); Lock.tickAsync(this) }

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
        setContentView(web)
        web.loadUrl("file:///android_asset/index.html")
        Shizuku.addRequestPermissionResultListener(permListener)
        Shizuku.addBinderReceivedListenerSticky(binderListener)
    }

    override fun onResume() {
        super.onResume()
        Lock.tickAsync(this)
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
    }

    private fun installed(pkg: String) = try {
        packageManager.getPackageInfo(pkg, 0); true
    } catch (e: PackageManager.NameNotFoundException) { false }
}
