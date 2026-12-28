package app.thelazyinn;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.BackEventCompat;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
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
                report("start", event);
            }

            @Override
            public void handleOnBackProgressed(BackEventCompat event) {
                report("move", event);
            }

            @Override
            public void handleOnBackCancelled() {
                tellPage("cancel", 0, 0);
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
                        if ("true".equals(result)) {
                            return;
                        }
                        if (webView.canGoBack()) {
                            webView.goBack();
                        } else {
                            moveTaskToBack(true);
                        }
                    }
                );
            }
        });
    }

    private void report(String phase, BackEventCompat event) {
        int edge = event.getSwipeEdge();
        int side = edge == BackEventCompat.EDGE_LEFT ? 1 : edge == BackEventCompat.EDGE_RIGHT ? -1 : 0;
        tellPage(phase, event.getProgress(), side);
    }

    private void tellPage(String phase, float progress, int side) {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        webView.evaluateJavascript(
            "window.__innBackGesture?.('" + phase + "', " + progress + ", " + side + ")",
            null
        );
    }
}
