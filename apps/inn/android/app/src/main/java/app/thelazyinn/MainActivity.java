package app.thelazyinn;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.BackEventCompat;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private float backStartX;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(InnUpdaterPlugin.class);
        registerPlugin(InnRequestPlugin.class);
        registerPlugin(InnDisplayPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            // Android 14 and newer tell how far the gesture is. Older ones only that it is over.
            @Override
            public void handleOnBackStarted(BackEventCompat event) {
                backStartX = event.getTouchX();
                report("start", event);
            }

            @Override
            public void handleOnBackProgressed(BackEventCompat event) {
                report("move", event);
            }

            @Override
            public void handleOnBackCancelled() {
                tellPage("cancel", 0);
            }

            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    moveTaskToBack(true);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){ return !!(window.__innHandleBack && window.__innHandleBack()); })()",
                    result -> {
                        // The page knows its own way back. The browser's history would lead in circles.
                        if (!"true".equals(result)) moveTaskToBack(true);
                    }
                );
            }
        });
    }

    private void report(String phase, BackEventCompat event) {
        int side = event.getSwipeEdge() == BackEventCompat.EDGE_RIGHT ? -1 : 1;
        float distance = side * (event.getTouchX() - backStartX) / getResources().getDisplayMetrics().density;
        // A held back button has no finger to follow.
        tellPage(phase, Float.isNaN(distance) ? 0 : distance);
    }

    private void tellPage(String phase, float distance) {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        webView.evaluateJavascript(
            "window.__innBackGesture?.('" + phase + "', " + distance + ")",
            null
        );
    }
}
