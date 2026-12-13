package app.mousiki.player;

import android.Manifest;
import android.content.ContentUris;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.util.Size;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Lists the songs Android has already indexed. Files are played in place, never copied. */
@CapacitorPlugin(
    name = "DeviceMusic",
    permissions = {
        @Permission(alias = "audio", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class DeviceMusicPlugin extends Plugin {
    private static MediaServer server;

    /** Address songs are played from. Started on first use and kept for as long as the app runs. */
    @PluginMethod
    public synchronized void server(PluginCall call) {
        try {
            if (server == null || !server.alive()) server = MediaServer.start(new DeviceSources(getContext()));
            JSObject result = new JSObject();
            result.put("base", server.base());
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not start the music server", e);
        }
    }

    private String alias() {
        return Build.VERSION.SDK_INT >= 33 ? "audio" : "storage";
    }

    @PluginMethod
    public void scan(PluginCall call) {
        if (getPermissionState(alias()) == PermissionState.GRANTED) {
            query(call);
        } else if (Boolean.TRUE.equals(call.getBoolean("ask", false))) {
            requestPermissionForAlias(alias(), call, "permissionResult");
        } else {
            call.reject("Music access is not allowed", "DENIED");
        }
    }

    @PermissionCallback
    private void permissionResult(PluginCall call) {
        if (getPermissionState(alias()) == PermissionState.GRANTED) {
            query(call);
        } else {
            call.reject("Music access is not allowed", "DENIED");
        }
    }

    /** Cover art for one song, as a small inline picture. Empty when the song has none. */
    @PluginMethod
    public void art(PluginCall call) {
        String uri = call.getString("uri");
        Long albumId = call.getLong("albumId", 0L);
        JSObject result = new JSObject();
        result.put("data", "");
        if (uri == null || getPermissionState(alias()) != PermissionState.GRANTED) {
            call.resolve(result);
            return;
        }
        Bitmap bitmap = null;
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                bitmap = getContext().getContentResolver().loadThumbnail(Uri.parse(uri), new Size(400, 400), null);
            } else if (albumId != null && albumId > 0) {
                Uri albumArt = ContentUris.withAppendedId(Uri.parse("content://media/external/audio/albumart"), albumId);
                try (InputStream in = getContext().getContentResolver().openInputStream(albumArt)) {
                    if (in != null) bitmap = BitmapFactory.decodeStream(in);
                }
            }
            if (bitmap != null) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                bitmap.compress(Bitmap.CompressFormat.JPEG, 82, out);
                result.put("data", "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            }
        } catch (Exception e) {
            // No picture for this song.
        }
        call.resolve(result);
    }

    private void query(PluginCall call) {
        Uri collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        String[] columns = {
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DATE_ADDED
        };
        // Skip ringtones, alerts and clips shorter than 30 seconds.
        String where = MediaStore.Audio.Media.IS_MUSIC + " != 0 AND " + MediaStore.Audio.Media.DURATION + " >= 30000";
        JSArray songs = new JSArray();
        try (Cursor c = getContext().getContentResolver().query(collection, columns, where, null, null)) {
            while (c != null && c.moveToNext()) {
                long id = c.getLong(0);
                JSObject song = new JSObject();
                song.put("id", id);
                song.put("uri", ContentUris.withAppendedId(collection, id).toString());
                song.put("title", c.getString(1));
                song.put("artist", c.getString(2));
                song.put("album", c.getString(3));
                song.put("albumId", c.getLong(4));
                song.put("name", c.getString(5));
                song.put("size", c.getLong(6));
                song.put("added", c.getLong(7) * 1000);
                songs.put(song);
            }
        } catch (RuntimeException e) {
            call.reject("Could not read the music library: " + e.getMessage());
            return;
        }
        JSObject result = new JSObject();
        result.put("songs", songs);
        call.resolve(result);
    }
}
