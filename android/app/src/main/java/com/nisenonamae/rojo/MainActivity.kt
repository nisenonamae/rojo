package com.nisenonamae.rojo

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import rikka.shizuku.Shizuku

/**
 * 出撃画面。画面は PC と同じ app.html を GitHub Pages から読む（push すれば自動で新しくなる）。
 * 読めないとき（オフラインなど）は、アプリの中の控え（assets/app/app.html）を出す。
 */
class MainActivity : Activity() {

    companion object {
        const val REMOTE = "https://nisenonamae.github.io/rojo/extension/app.html"
        const val LOCAL = "file:///android_asset/app/app.html"
    }

    private lateinit var web: WebView
    private var shown = false
    private var loadedAt = 0L
    private var fellBack = false

    private val permListener = Shizuku.OnRequestPermissionResultListener { _, _ ->
        Lock.exec.execute { Revive.ensureGuard(this); Lock.reconcile(this, Store(this)); js("window.refresh && refresh()") }
    }
    private val binderListener = Shizuku.OnBinderReceivedListener {
        Lock.exec.execute { Revive.ensureGuard(this); Lock.tick(this); js("window.refresh && refresh()") }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = 0xFF0D1117.toInt()
        window.navigationBarColor = 0xFF0D1117.toInt()
        web = WebView(this)
        web.setBackgroundColor(0xFF0D1117.toInt())
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.cacheMode = WebSettings.LOAD_NO_CACHE      // 開くたびに新しい画面を取る（読めなければ控え）
        web.addJavascriptInterface(Bridge(), "RojoA")
        web.webViewClient = object : WebViewClient() {
            override fun onReceivedError(v: WebView, req: WebResourceRequest, err: WebResourceError) { if (req.isForMainFrame) fallback() }
            override fun onReceivedHttpError(v: WebView, req: WebResourceRequest, res: WebResourceResponse) { if (req.isForMainFrame) fallback() }
            override fun onPageFinished(v: WebView, url: String) { if (!fellBack) shown = true }
            override fun shouldOverrideUrlLoading(v: WebView, req: WebResourceRequest): Boolean {
                val u = req.url.toString()
                return !(u.startsWith(REMOTE) || u.startsWith(LOCAL))
            }
        }
        setContentView(web)
        Lock.exec.execute {
            val s = Store(this)
            Policy.seed(this, s)            // 入っているアプリを棚に振り分ける（はじめて見たものだけ）
            Lock.reconcile(this, s)
        }
        Signal.start(this)
        loadedAt = System.currentTimeMillis()
        web.loadUrl(REMOTE + "?v=" + Updater.localVersion(this))
        Handler(Looper.getMainLooper()).postDelayed({ if (!shown) fallback() }, 6000)
        Shizuku.addRequestPermissionResultListener(permListener)
        Shizuku.addBinderReceivedListenerSticky(binderListener)
        Api.onChange = { js("window.refresh && refresh()") }    // ほかの端末で設定が変わったら、すぐ描き直す
        takeToken(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        takeToken(intent)
    }

    /** スマホの Chrome から渡されたトークンを保存して、すぐ同期する */
    private fun takeToken(i: Intent?) {
        val t = i?.getStringExtra("token")?.trim() ?: return
        if (t.isEmpty()) return
        Lock.exec.execute { val s = Store(this); s.token = t; s.syncOk = -1; Sync.later(this); js("window.refresh && refresh()") }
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
        if (Signal.uiStamp > loadedAt && !fellBack) { loadedAt = System.currentTimeMillis(); web.reload() }   // 画面を読み直す合図が来ていた
        else js("window.refresh && refresh()")
    }

    override fun onDestroy() {
        Api.onChange = null
        Shizuku.removeRequestPermissionResultListener(permListener)
        Shizuku.removeBinderReceivedListener(binderListener)
        super.onDestroy()
    }

    private fun js(code: String) = runOnUiThread { if (::web.isInitialized) web.evaluateJavascript(code, null) }

    inner class Bridge {
        /** 画面からの頼みを裏で処理して、終わったら __rojo(id, 結果) で返す */
        @JavascriptInterface
        fun callAsync(id: Int, json: String) {
            Lock.exec.execute {
                val res = try { Api.handle(this@MainActivity, this@MainActivity, JSONObject(json)) }
                          catch (e: Throwable) { JSONObject().put("error", e.message ?: e.toString()) }
                js("window.__rojo && window.__rojo($id, ${res})")
            }
        }
    }
}
