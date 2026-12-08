package app.mousiki.player;

import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Android 12+ builds its accent palette from the wallpaper. */
@CapacitorPlugin(name = "SystemColors")
public class SystemColorsPlugin extends Plugin {
    @PluginMethod
    public void get(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            call.reject("Needs Android 12 or newer");
            return;
        }
        int color = getContext().getColor(android.R.color.system_accent1_500);
        JSObject result = new JSObject();
        result.put("color", String.format("#%06x", color & 0xFFFFFF));
        call.resolve(result);
    }
}
