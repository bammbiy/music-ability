package io.github.bammbiy.musicability;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Shows the pages packed into the app (apps/mobile/dist). The page asks this
 * class for the three things it cannot do itself: HTTP requests to the music
 * services, the Spotify login in the browser, and opening outside links.
 */
public class MainActivity extends Activity {
    // Reserved by Google for pages packed into an app; never a real website.
    private static final String HOST = "appassets.androidplatform.net";
    private static final String TAG = "MusicAbility";

    private final ExecutorService network = Executors.newFixedThreadPool(4);
    private WebView web;
    private LoginListener login;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(getColor(R.color.plate));
        // Android 15+ draws apps under the system bars and the keyboard.
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        web.setWebViewClient(new PackedPages());
        web.addJavascriptInterface(new Bridge(), "MusicAbilityNative");
        frame.addView(web);
        setContentView(frame);

        boolean debuggable = (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        boolean smoke = debuggable && getIntent().getBooleanExtra("smoke", false);
        web.loadUrl("https://" + HOST + "/app.html" + (smoke ? "?smoke=1" : ""));
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (login != null) login.close();
        network.shutdownNow();
        web.destroy();
        super.onDestroy();
    }

    private void callPage(String function, String... json) {
        runOnUiThread(() -> {
            if (!isDestroyed()) web.evaluateJavascript("musicAbilityHost." + function + "(" + String.join(",", json) + ")", null);
        });
    }

    private void open(String url) {
        Uri uri = Uri.parse(url);
        if (!"https".equals(uri.getScheme()) && !"http".equals(uri.getScheme())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException error) {
            Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show();
        }
    }

    private void startLogin(String url) {
        if (!url.startsWith("https://accounts.spotify.com/")) return;
        if (login != null) login.close();
        try {
            login = new LoginListener(search -> callPage("loginCallback", JSONObject.quote(search)));
        } catch (IOException error) {
            Log.w(TAG, "login listener", error);
            Toast.makeText(this, R.string.login_unavailable, Toast.LENGTH_LONG).show();
            return;
        }
        open(url);
    }

    private final class Bridge {
        @JavascriptInterface
        public void post(String text) {
            try {
                JSONObject message = new JSONObject(text);
                switch (message.getString("type")) {
                    case "http":
                        network.execute(() -> callPage("nativeResult",
                                String.valueOf(message.optInt("id")), HttpBridge.send(message).toString()));
                        break;
                    case "login":
                        String url = message.getString("url");
                        runOnUiThread(() -> startLogin(url));
                        break;
                    case "open":
                        String link = message.getString("url");
                        runOnUiThread(() -> open(link));
                        break;
                    case "log":
                        Log.i(TAG, message.getString("text"));
                        break;
                    default:
                        break;
                }
            } catch (JSONException error) {
                Log.w(TAG, "bad message from page", error);
            }
        }
    }

    private final class PackedPages extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!HOST.equals(url.getHost())) return null;
            String path = url.getPath() == null ? "" : url.getPath().substring(1);
            try {
                return new WebResourceResponse(mimeType(path), "utf-8", getAssets().open(path));
            } catch (IOException error) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                        Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        }

        // Only packed pages may load here, because they can reach the bridge.
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !HOST.equals(request.getUrl().getHost());
        }
    }

    private static String mimeType(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }
}
