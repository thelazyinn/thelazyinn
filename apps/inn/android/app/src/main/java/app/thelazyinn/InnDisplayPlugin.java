package app.thelazyinn;

import android.view.Display;
import android.view.Window;
import android.view.WindowManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Lets a screen that is open for long ask for fewer frames, so the phone stays cool. */
@CapacitorPlugin(name = "InnDisplay")
public class InnDisplayPlugin extends Plugin {

    /** `rate` is in frames a second. 0 leaves it to Android again. */
    @PluginMethod
    public void setFrameRate(final PluginCall call) {
        final float wanted = call.getFloat("rate", 0f);
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            WindowManager.LayoutParams params = window.getAttributes();
            params.preferredRefreshRate = wanted > 0 ? nearest(window, wanted) : 0f;
            window.setAttributes(params);
            call.resolve();
        });
    }

    /** Older versions of Android only take a rate that the screen lists. */
    private static float nearest(Window window, float wanted) {
        Display display = window.getDecorView().getDisplay();
        if (display == null) return wanted;
        float best = display.getRefreshRate();
        for (Display.Mode mode : display.getSupportedModes()) {
            float rate = mode.getRefreshRate();
            if (Math.abs(rate - wanted) < Math.abs(best - wanted)) best = rate;
        }
        return best;
    }
}
