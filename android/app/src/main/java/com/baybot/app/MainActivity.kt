package com.baybot.app
import android.app.Activity
import android.os.Bundle
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebChromeClient
class MainActivity : Activity() {
 override fun onCreate(savedInstanceState: Bundle?) { super.onCreate(savedInstanceState); val web=WebView(this); web.webViewClient=WebViewClient(); web.webChromeClient=WebChromeClient(); web.settings.javaScriptEnabled=true; web.settings.domStorageEnabled=true; web.loadUrl("file:///android_asset/index.html"); setContentView(web) }
}
