package com.nisenonamae.rojo

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.content.pm.ActivityInfo
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.widget.FrameLayout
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
    private lateinit var root: FrameLayout
    private var full: View? = null
    private var fullCb: WebChromeClient.CustomViewCallback? = null
    @Volatile private var watching = false          // 配信・YouTube を見ている画面か（離れたら小窓にする）
    @Volatile private var pipChat = false           // 小窓に最新のコメントも出す（正方形の小窓）
    private var pipEndedAt = 0L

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
        web.settings.mediaPlaybackRequiresUserGesture = false   // 配信：押したらすぐ音つきで流れる
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
        // 配信の全画面：横向きにして画面いっぱいに
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View, cb: CustomViewCallback) {
                if (full != null) { cb.onCustomViewHidden(); return }
                full = view; fullCb = cb; updatePip()
                root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                @Suppress("DEPRECATION")
                window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            }
            override fun onHideCustomView() { exitFull() }
        }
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
        root = FrameLayout(this)
        root.addView(web)
        setContentView(root)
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
        // 小窓から戻ったのに小窓の形のまま、を防ぐ（画面分割をやめて開き直したときなど）
        if (Build.VERSION.SDK_INT < 24 || !isInPictureInPictureMode) js("window.pipMode && pipMode(false)")
    }

    private fun exitFull() {
        val v = full ?: return
        root.removeView(v); full = null; updatePip()
        fullCb?.onCustomViewHidden(); fullCb = null
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = 0
    }

    /** 戻る：全画面 → 見る画面 → いつもどおり の順に閉じる */
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (full != null) { exitFull(); return }
        web.evaluateJavascript("window.liveBack ? liveBack() : false") { r ->
            @Suppress("DEPRECATION")
            if (r != "true") super.onBackPressed()
        }
    }

    /** 見ている画面で離れたら小窓（ピクチャー・イン・ピクチャー）に。映像だけを出す */
    // 小窓の形。Android 12 からは「ホームに戻ったときだけ」システムが小窓にする（「□」で画面分割を選ぶときは小窓にしない）
    private fun pipParams(): android.app.PictureInPictureParams {
        val b = android.app.PictureInPictureParams.Builder()
            .setAspectRatio(if (pipChat) android.util.Rational(1, 1) else android.util.Rational(16, 9))
        if (Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(watching && full == null).setSeamlessResizeEnabled(false)
        return b.build()
    }
    private fun updatePip() {
        if (Build.VERSION.SDK_INT < 26) return
        runOnUiThread { try { setPictureInPictureParams(pipParams()) } catch (e: Exception) {} }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Android 11 まで：離れたら小窓に（12 からは上の自動のしくみに任せる）
        if (!watching || full != null || Build.VERSION.SDK_INT < 26 || Build.VERSION.SDK_INT >= 31) return
        try { enterPictureInPictureMode(pipParams()) } catch (e: Exception) {}
    }

    override fun onPictureInPictureModeChanged(inPip: Boolean, cfg: android.content.res.Configuration) {
        super.onPictureInPictureModeChanged(inPip, cfg)
        if (!inPip) pipEndedAt = System.currentTimeMillis()
        js("window.pipMode && pipMode(${inPip})")
    }

    override fun onStop() {
        super.onStop()
        // 小窓を×で閉じた：音だけ残らないよう止める
        if (System.currentTimeMillis() - pipEndedAt < 1500) js("window.pipClosed && pipClosed()")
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
        /** 見ている画面を開いた／閉じた（離れたときに小窓にするかどうか） */
        @JavascriptInterface
        fun setWatching(on: Boolean) { watching = on; updatePip() }

        /** 見る画面の「小窓」ボタン */
        @JavascriptInterface
        fun enterPip() {
            if (Build.VERSION.SDK_INT < 26) return
            runOnUiThread { if (watching) try { enterPictureInPictureMode(pipParams()) } catch (e: Exception) {} }
        }

        /** 小窓に最新のコメントも出すか（Twitch の自前のチャットのとき） */
        @JavascriptInterface
        fun setPipChat(on: Boolean) { pipChat = on; updatePip() }

        @JavascriptInterface
        fun callAsync(id: Int, json: String) {
            val m = try { JSONObject(json) } catch (e: Exception) { JSONObject() }
            if (m.optString("type") == "peek") {         // 配信中かを調べる：ほかの頼みを待たせないよう別の列で
                Live.exec.execute { js("window.__rojo && window.__rojo($id, ${Live.peek(m.optString("url"), if (m.has("body")) m.optString("body") else null)})") }
                return
            }
            Lock.exec.execute {
                val res = try { Api.handle(this@MainActivity, this@MainActivity, JSONObject(json)) }
                          catch (e: Throwable) { JSONObject().put("error", e.message ?: e.toString()) }
                js("window.__rojo && window.__rojo($id, ${res})")
            }
        }
    }
}
