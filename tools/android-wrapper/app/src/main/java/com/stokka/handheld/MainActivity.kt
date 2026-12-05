package com.stokka.handheld

import android.annotation.SuppressLint
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject

/** Full-screen WebView for Stokka's handheld screen. Scans arrive as broadcasts and are passed to window.StokkaScan.scan(). */
class MainActivity : Activity() {
    private lateinit var web: WebView

    private val scanReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            // Zebra DataWedge puts the text in "com.symbol.datawedge.data_string"; Honeywell uses "data".
            val code = intent.getStringExtra("com.symbol.datawedge.data_string") ?: intent.getStringExtra("data") ?: return
            // JSONObject.quote makes the text a safe JavaScript string, whatever the barcode contains.
            web.evaluateJavascript("window.StokkaScan && window.StokkaScan.scan(${JSONObject.quote(code)})", null)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = WebView(this)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false
        }
        web.webViewClient = WebViewClient()
        setContentView(web)
        web.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        web.loadUrl(BuildConfig.STOKKA_URL)
        try { startLockTask() } catch (_: Exception) { /* not a dedicated device: stay in normal mode */ }

        // When the network comes back, reload so the page picks up the server's data and sends what was queued.
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { web.post { web.evaluateJavascript("window.dispatchEvent(new Event('online'))", null) } }
        })
    }

    override fun onResume() {
        super.onResume()
        val filter = IntentFilter("com.stokka.handheld.SCAN")
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(scanReceiver, filter, RECEIVER_EXPORTED) else registerReceiver(scanReceiver, filter)
    }

    override fun onPause() {
        unregisterReceiver(scanReceiver)
        super.onPause()
    }

    @Deprecated("Back goes back in the page, not out of the app")
    override fun onBackPressed() { if (web.canGoBack()) web.goBack() }
}
