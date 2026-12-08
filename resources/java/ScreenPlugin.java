package app.mousiki.player;

import android.view.View;
import android.view.Window;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Tells the page how much room the system bars take, and keeps their icons readable. */
@CapacitorPlugin(name = "Screen")
public class ScreenPlugin extends Plugin {

    @PluginMethod
    public void insets(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            View decor = getActivity().getWindow().getDecorView();
            WindowInsetsCompat all = ViewCompat.getRootWindowInsets(decor);
            JSObject result = new JSObject();
            if (all != null) {
                Insets bars = all.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                float density = getContext().getResources().getDisplayMetrics().density;
                boolean keyboard = all.isVisible(WindowInsetsCompat.Type.ime());
                result.put("top", Math.round(bars.top / density));
                result.put("right", Math.round(bars.right / density));
                result.put("bottom", keyboard ? 0 : Math.round(bars.bottom / density));
                result.put("left", Math.round(bars.left / density));
            }
            call.resolve(result);
        });
    }

    @PluginMethod
    public void appearance(PluginCall call) {
        boolean light = Boolean.TRUE.equals(call.getBoolean("light", false));
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
            bars.setAppearanceLightStatusBars(light);
            bars.setAppearanceLightNavigationBars(light);
            call.resolve();
        });
    }
}
