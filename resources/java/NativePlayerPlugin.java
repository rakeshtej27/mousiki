package app.mousiki.player;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.MediaMetadata;
import android.media.audiofx.Equalizer;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.lang.reflect.Method;
import java.util.List;
import java.util.UUID;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import org.json.JSONObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Plays songs from the phone with Android's own player instead of the web view's. The web view's media stack
 * cannot jump around inside a long file reliably. It also owns the queue window, the lock-screen session and the
 * notification, because the page is put to sleep with the screen off and cannot answer buttons or change the title.
 */
@CapacitorPlugin(
    name = "NativePlayer",
    permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class NativePlayerPlugin extends Plugin implements AudioManager.OnAudioFocusChangeListener {
    private static final double[] BAND_HZ = { 60, 230, 910, 3600, 14000 };

    private final Handler main = new Handler(Looper.getMainLooper());
    private MediaPlayer player;
    private boolean prepared;
    private int generation;
    private float volume = 1f;
    private float duck = 1f;
    private Equalizer equalizer;
    /** A song the player can go to without the page: its address and what to show for it. */
    private static final class Item {
        final String uri, title, artist;
        Item(String uri, String title, String artist) { this.uri = uri; this.title = title == null ? "" : title; this.artist = artist == null ? "" : artist; }
    }
    private final java.util.ArrayDeque<Item> upcoming = new java.util.ArrayDeque<>(); // songs after this one
    private final java.util.ArrayDeque<Item> history = new java.util.ArrayDeque<>();  // songs before it, nearest first
    private boolean viaButton; // the song change came from the lock screen or notification, not from the song ending
    private Item current = new Item("", "", "");
    private String currentUri = "";
    private MediaSession session;
    private Runnable stopService;
    private boolean loop;
    private float fade = 1f;
    private long sleepAt;
    private boolean sleepAfter;
    private Runnable sleepTick;
    private boolean eqOn;
    private AudioDeviceInfo bitPerfectDevice; // the USB device that has been asked for bit-perfect playback
    private AudioAttributes bitPerfectAttributes;
    private double[] gains = new double[5];
    private AudioFocusRequest focusRequest;
    private BroadcastReceiver receiver;
    private boolean receiverRegistered;
    private boolean destroyPending;

    @Override
    public void load() {
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                String what = intent.getAction();
                if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(what)) {
                    main.post(() -> { pausePlayer(); notifyListeners("paused", new JSObject()); }); // headphones pulled out
                } else if (PlaybackService.NEXT.equals(what)) {
                    main.post(() -> skip(1));
                } else if (PlaybackService.PREVIOUS.equals(what)) {
                    main.post(() -> skip(-1));
                } else if (PlaybackService.TOGGLE.equals(what)) {
                    main.post(() -> toggle());
                }
            }
        };
        IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        filter.addAction(PlaybackService.NEXT);
        filter.addAction(PlaybackService.PREVIOUS);
        filter.addAction(PlaybackService.TOGGLE);
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else context.registerReceiver(receiver, filter);
        receiverRegistered = true;
    }

    @Override
    protected void handleOnDestroy() {
        destroyPending = true;
        // The media player and its sleep deadline live here, while PlaybackService keeps the process
        // alive in the foreground. Destroying the Activity must not tear either down during playback.
        // The session callback and notification receiver still need this plugin instance for controls.
        if (running && ((player != null && prepared && player.isPlaying()) || sleepAt > 0 || sleepAfter || !upcoming.isEmpty())) return;
        unregisterReceiver();
        main.post(() -> { releasePlayer(); abandonFocus(); endSession(); });
    }

    private void unregisterReceiver() {
        if (!receiverRegistered) return;
        try { getContext().unregisterReceiver(receiver); } catch (RuntimeException ignored) { }
        receiverRegistered = false;
    }

    /** Runs on the main thread, where the player must be used, and turns any failure into a rejected call. */
    private void onMain(PluginCall call, Runnable work) {
        main.post(() -> {
            try {
                work.run();
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void open(final PluginCall call) {
        onMain(call, () -> {
            String uri = call.getString("uri");
            if (uri == null) { call.reject("No song"); return; }
            volume = call.getFloat("volume", 1f);
            upcoming.clear();
            history.clear();
            viaButton = false;
            prepare(new Item(uri, call.getString("title"), call.getString("artist")), call, false, 0);
        });
    }

    /** Stores an imported song in app-private files so Android's player can own playback while the screen is locked. */
    private File localFile(String id, boolean partial) {
        String name = UUID.nameUUIDFromBytes(id.getBytes(StandardCharsets.UTF_8)).toString();
        File dir = new File(getContext().getFilesDir(), "mousiki-audio");
        return new File(dir, name + (partial ? ".part" : ".audio"));
    }

    @PluginMethod
    public void beginLocal(final PluginCall call) {
        onMain(call, () -> {
            String id = call.getString("id");
            if (id == null || id.isEmpty()) { call.reject("Missing song id"); return; }
            File part = localFile(id, true);
            File dir = part.getParentFile();
            if (!dir.isDirectory() && !dir.mkdirs()) { call.reject("Could not create local music storage"); return; }
            if (part.exists() && !part.delete()) { call.reject("Could not replace local music file"); return; }
            try {
                if (!part.createNewFile()) { call.reject("Could not create local music file"); return; }
            } catch (IOException e) { call.reject("Could not create local music file"); return; }
            call.resolve();
        });
    }

    @PluginMethod
    public void writeLocal(final PluginCall call) {
        onMain(call, () -> {
            String id = call.getString("id");
            String encoded = call.getString("data");
            long offset = call.getLong("offset", -1L);
            if (id == null || encoded == null || offset < 0) { call.reject("Invalid local music chunk"); return; }
            File part = localFile(id, true);
            byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
            if (!part.isFile() || part.length() != offset) { call.reject("Local music chunks arrived out of order"); return; }
            try (FileOutputStream out = new FileOutputStream(part, true)) {
                out.write(bytes);
            } catch (IOException e) { call.reject("Could not write local music file"); return; }
            call.resolve();
        });
    }

    @PluginMethod
    public void finishLocal(final PluginCall call) {
        onMain(call, () -> {
            String id = call.getString("id");
            long size = call.getLong("size", -1L);
            if (id == null || size < 0) { call.reject("Invalid local music file"); return; }
            File part = localFile(id, true);
            File target = localFile(id, false);
            if (!part.isFile() || part.length() != size) { call.reject("Local music file is incomplete"); return; }
            if (target.exists() && !target.delete()) { call.reject("Could not replace local music file"); return; }
            if (!part.renameTo(target)) { call.reject("Could not save local music file"); return; }
            JSObject result = new JSObject();
            result.put("uri", target.toURI().toString());
            call.resolve(result);
        });
    }

    @PluginMethod
    public void removeLocal(final PluginCall call) {
        onMain(call, () -> {
            String id = call.getString("id");
            if (id != null) { localFile(id, true).delete(); localFile(id, false).delete(); }
            call.resolve();
        });
    }

    /**
     * Loads a song. With a call it is the page's request and the call answers when the song is ready; without one the
     * player is moving on to the next song by itself (the page may be asleep while the screen is off) and tells the
     * page afterwards.
     */
    private void prepare(final Item item, final PluginCall call, final boolean autoplay, final int direction) {
        final String uri = item.uri;
        releasePlayer();
        final int mine = ++generation;
        current = item;
        currentUri = uri;
        final MediaPlayer mp = new MediaPlayer();
        player = mp;
        prepared = false;
        try {
            mp.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
            mp.setWakeMode(getContext(), PowerManager.PARTIAL_WAKE_LOCK);
            mp.setDataSource(getContext(), Uri.parse(uri));
        } catch (Exception e) {
            releasePlayer();
            failed(call, "Could not open the song: " + e.getMessage());
            return;
        }
        applyVolume();
        mp.setLooping(loop);
        mp.setOnPreparedListener(m -> {
            if (mine != generation) return;
            prepared = true;
            attachEqualizer(m);
            JSObject result = new JSObject();
            result.put("duration", m.getDuration());
            if (call != null) call.resolve(result);
            if (autoplay) {
                requestFocus();
                m.start();
                if (!running) startNotification();
                result.put("uri", uri);
                result.put("direction", direction);
                result.put("button", viaButton);
                viaButton = false;
                notifyListeners("advanced", result);
                updateSession();
            }
        });
        mp.setOnCompletionListener(m -> {
            if (mine != generation) return;
            if (sleepAfter) { // the sleep timer was set to stop after this song
                upcoming.clear();
                history.clear();
                cancelSleep();
                updateSession();
                notifyListeners("sleepstop", new JSObject());
                return;
            }
            Item next = upcoming.poll();
            if (next != null) { history.push(current); prepare(next, null, true, 1); }
            else { notifyListeners("ended", new JSObject()); updateSession(); }
        });
        mp.setOnErrorListener((m, what, extra) -> {
            if (mine != generation) return true;
            if (!prepared) {
                failed(call, "Player error " + what + "/" + extra);
            } else {
                JSObject data = new JSObject();
                data.put("what", what);
                data.put("extra", extra);
                notifyListeners("error", data);
            }
            return true;
        });
        mp.prepareAsync();
    }

    /** A song would not load: answer the page's call, or when moving on alone, try the song after it. */
    private void failed(PluginCall call, String why) {
        if (call != null) { call.reject(why); return; }
        Item next = upcoming.poll();
        if (next != null) prepare(next, null, true, 1);
        else {
            JSObject data = new JSObject();
            data.put("what", -1);
            data.put("extra", 0);
            notifyListeners("error", data);
        }
    }

    /**
     * The songs around the current one, so the player can go to the next or previous song by itself and show their
     * titles. Only applied if it is still about the song named in "after".
     */
    @PluginMethod
    public void setWindow(final PluginCall call) {
        onMain(call, () -> {
            boolean accepted = currentUri.equals(call.getString("after"));
            if (accepted) {
                upcoming.clear();
                history.clear();
                try {
                    JSArray next = call.getArray("next");
                    for (int i = 0; next != null && i < next.length(); i++) upcoming.add(item(next.getJSONObject(i)));
                    JSArray before = call.getArray("previous");
                    for (int i = 0; before != null && i < before.length(); i++) history.add(item(before.getJSONObject(i)));
                } catch (Exception ignored) { /* keep what was read */ }
            }
            JSObject result = new JSObject();
            result.put("accepted", accepted);
            call.resolve(result);
        });
    }

    private static Item item(JSONObject o) {
        return new Item(o.optString("uri"), o.optString("title"), o.optString("artist"));
    }

    /** Go to the next (1) or previous (-1) song, from the lock screen or the notification. */
    private void skip(int direction) {
        if (player == null || !prepared) return;
        if (direction > 0) {
            Item next = upcoming.poll();
            if (next == null) return;
            history.push(current);
            viaButton = true;
            prepare(next, null, true, 1);
        } else {
            Item before = history.peek();
            if (before == null || player.getCurrentPosition() > 3000) {
                player.seekTo(0);
                updateSession();
                return;
            }
            history.pop();
            upcoming.addFirst(current);
            viaButton = true;
            prepare(before, null, true, -1);
        }
    }

    private void toggle() {
        if (player == null || !prepared) return;
        if (player.isPlaying()) {
            pausePlayer();
            notifyListeners("paused", new JSObject());
        } else {
            requestFocus();
            player.start();
            notifyListeners("resumed", new JSObject());
        }
        updateSession();
    }

    @PluginMethod
    public void setLoop(final PluginCall call) {
        onMain(call, () -> {
            loop = Boolean.TRUE.equals(call.getBoolean("on", false));
            if (player != null) player.setLooping(loop);
            call.resolve();
        });
    }

    /** Sleep timer kept here, because the page's timers are slowed down with the screen off. at = time in ms since 1970. */
    @PluginMethod
    public void sleep(final PluginCall call) {
        onMain(call, () -> {
            cancelSleep();
            sleepAfter = Boolean.TRUE.equals(call.getBoolean("afterTrack", false));
            double at = call.getDouble("at", 0.0);
            if (at > 0) {
                sleepAt = (long) at;
                sleepTick = new Runnable() {
                    @Override public void run() {
                        long left = sleepAt - System.currentTimeMillis();
                        if (left <= 0) {
                            // A playlist can be between songs here: the old player has completed and the next
                            // MediaPlayer is still preparing. pausePlayer() cannot pause an unprepared player,
                            // so its onPrepared callback would start the next song after the timer had expired.
                            // Drop the native queue and invalidate that pending load before reporting the stop.
                            upcoming.clear();
                            history.clear();
                            if (player != null && !prepared) releasePlayer();
                            else pausePlayer();
                            cancelSleep();
                            updateSession();
                            notifyListeners("sleepstop", new JSObject());
                            return;
                        }
                        fade = Math.max(0f, Math.min(1f, left / 30000f));
                        applyVolume();
                        main.postDelayed(this, 1000);
                    }
                };
                main.post(sleepTick);
            }
            call.resolve();
        });
    }

    private void cancelSleep() {
        if (sleepTick != null) main.removeCallbacks(sleepTick);
        sleepTick = null;
        sleepAt = 0;
        sleepAfter = false;
        fade = 1f;
        applyVolume();
    }

    @PluginMethod
    public void play(final PluginCall call) {
        onMain(call, () -> {
            if (player == null || !prepared) { call.reject("Nothing is loaded"); return; }
            requestFocus();
            player.start();
            startNotification();
            updateSession();
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(final PluginCall call) {
        onMain(call, () -> { pausePlayer(); updateSession(); call.resolve(); });
    }

    @PluginMethod
    public void seek(final PluginCall call) {
        onMain(call, () -> {
            if (player != null && prepared) {
                int ms = call.getInt("ms", 0);
                if (Build.VERSION.SDK_INT >= 26) player.seekTo(ms, MediaPlayer.SEEK_CLOSEST);
                else player.seekTo(ms);
                updateSession();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setVolume(final PluginCall call) {
        onMain(call, () -> { volume = call.getFloat("volume", 1f); applyVolume(); call.resolve(); });
    }

    @PluginMethod
    public void status(final PluginCall call) {
        onMain(call, () -> {
            JSObject result = new JSObject();
            boolean ready = player != null && prepared;
            result.put("position", ready ? player.getCurrentPosition() : 0);
            result.put("duration", ready ? player.getDuration() : 0);
            result.put("playing", ready && player.isPlaying());
            call.resolve(result);
        });
    }

    @PluginMethod
    public void release(final PluginCall call) {
        onMain(call, () -> { releasePlayer(); call.resolve(); });
    }

    /** The queue is over or playback was stopped for good: remove the notification after a short while. */
    @PluginMethod
    public void finish(final PluginCall call) {
        onMain(call, () -> {
            releasePlayer();
            clearBitPerfect();
            if (Boolean.TRUE.equals(call.getBoolean("now", false))) endSession();
            else { updateSession(); scheduleStop(); }
            call.resolve();
        });
    }

    /**
     * Experimental bit-perfect output (Android 14 and newer, USB DAC only). Asks Android to send the audio to the USB device without
     * mixing, volume scaling or effects, in the sample rate of the song. The Android 14 calls are made by name so that nothing
     * here can stop the app from building or starting on older Android versions.
     */
    @PluginMethod
    public void setBitPerfect(final PluginCall call) {
        onMain(call, () -> {
            JSObject result = new JSObject();
            boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
            int rate = call.getInt("rate", 0);
            int bits = call.getInt("bits", 16);
            result.put("supported", Build.VERSION.SDK_INT >= 34);
            result.put("active", false);
            if (Build.VERSION.SDK_INT < 34) {
                result.put("message", on ? "Needs Android 14 or newer." : "");
                call.resolve(result);
                return;
            }
            clearBitPerfect();
            if (!on) { result.put("message", ""); call.resolve(result); return; }
            try {
                result.put("message", enableBitPerfect(rate, bits));
                result.put("active", bitPerfectDevice != null);
            } catch (Throwable e) {
                clearBitPerfect();
                result.put("message", "Bit-perfect is not available on this phone (" + e.getClass().getSimpleName() + ").");
            }
            call.resolve(result);
        });
    }

    private String enableBitPerfect(int rate, int bits) throws Exception {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        AudioDeviceInfo usb = null;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (d.getType() == AudioDeviceInfo.TYPE_USB_DEVICE || d.getType() == AudioDeviceInfo.TYPE_USB_HEADSET) usb = d;
        }
        if (usb == null) return "Connect a USB DAC to use bit-perfect output.";
        AudioAttributes attributes = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build();
        List<?> supported = (List<?>) AudioManager.class.getMethod("getSupportedMixerAttributes", AudioDeviceInfo.class).invoke(am, usb);
        if (supported == null) supported = java.util.Collections.emptyList();
        // 16-bit songs are sent as 16-bit; anything higher is tried as 24-bit, 32-bit and float, in that order.
        int[] wanted = bits > 16
            ? new int[] { AudioFormat.ENCODING_PCM_24BIT_PACKED, AudioFormat.ENCODING_PCM_32BIT, AudioFormat.ENCODING_PCM_FLOAT, AudioFormat.ENCODING_PCM_16BIT }
            : new int[] { AudioFormat.ENCODING_PCM_16BIT, AudioFormat.ENCODING_PCM_FLOAT };
        Object chosen = null;
        for (int encoding : wanted) {
            for (Object a : supported) {
                int behavior = (Integer) a.getClass().getMethod("getMixerBehavior").invoke(a);
                AudioFormat f = (AudioFormat) a.getClass().getMethod("getFormat").invoke(a);
                boolean rateOk = rate <= 0 || f.getSampleRate() == rate;
                if (behavior == 1 && rateOk && f.getEncoding() == encoding && f.getChannelMask() == AudioFormat.CHANNEL_OUT_STEREO) { chosen = a; break; }
            }
            if (chosen != null) break;
        }
        if (chosen == null) {
            return "This DAC does not offer bit-perfect output" + (rate > 0 ? " at " + (rate / 1000.0) + " kHz" : "") + " for this song.";
        }
        Class<?> mixerClass = chosen.getClass();
        Method set = AudioManager.class.getMethod("setPreferredMixerAttributes", AudioAttributes.class, AudioDeviceInfo.class, mixerClass);
        set.invoke(am, attributes, usb, chosen);
        bitPerfectDevice = usb;
        bitPerfectAttributes = attributes;
        AudioFormat f = (AudioFormat) mixerClass.getMethod("getFormat").invoke(chosen);
        // Whether Android accepted the request is checked by asking what is set now.
        try {
            Object now = AudioManager.class.getMethod("getPreferredMixerAttributes", AudioAttributes.class, AudioDeviceInfo.class).invoke(am, attributes, usb);
            if (now == null || (Integer) now.getClass().getMethod("getMixerBehavior").invoke(now) != 1) {
                clearBitPerfect();
                return "Android did not accept bit-perfect output for this DAC.";
            }
        } catch (NoSuchMethodException ignored) { /* cannot be checked: the request itself did not fail */ }
        return "Bit-perfect requested from the USB DAC at " + (f.getSampleRate() / 1000.0) + " kHz. Volume and the equalizer do not apply.";
    }

    private void clearBitPerfect() {
        if (bitPerfectDevice == null || Build.VERSION.SDK_INT < 34) return;
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            AudioManager.class.getMethod("clearPreferredMixerAttributes", AudioAttributes.class, AudioDeviceInfo.class).invoke(am, bitPerfectAttributes, bitPerfectDevice);
        } catch (Throwable ignored) { /* nothing more to do */ }
        bitPerfectDevice = null;
        bitPerfectAttributes = null;
    }

    /** The equalizer: five gains in dB for 60, 230, 910, 3600 and 14000 Hz. */
    @PluginMethod
    public void setEq(final PluginCall call) {
        onMain(call, () -> {
            eqOn = Boolean.TRUE.equals(call.getBoolean("on", false));
            try {
                JSArray list = call.getArray("gains");
                for (int i = 0; list != null && i < 5 && i < list.length(); i++) gains[i] = list.getDouble(i);
            } catch (Exception ignored) { }
            if (player != null && prepared) attachEqualizer(player);
            call.resolve();
        });
    }

    @PluginMethod
    public void askNotifications(final PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsDone");
        } else {
            call.resolve();
        }
    }

    @PermissionCallback
    private void notificationsDone(PluginCall call) {
        call.resolve();
    }

    private void ensureSession() {
        if (session != null) return;
        session = new MediaSession(getContext(), "mousiki");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { toggleTo(true); }
            @Override public void onPause() { toggleTo(false); }
            @Override public void onSkipToNext() { skip(1); }
            @Override public void onSkipToPrevious() { skip(-1); }
            @Override public void onSeekTo(long pos) {
                if (player != null && prepared) { player.seekTo((int) pos); updateSession(); }
            }
        }, main);
        session.setActive(true);
        PlaybackService.session = session;
    }

    private void toggleTo(boolean play) {
        if (player == null || !prepared || player.isPlaying() == play) return;
        toggle();
    }

    /** Keeps the lock screen and notification in step with what is playing, without the page. */
    private void updateSession() {
        ensureSession();
        boolean ready = player != null && prepared;
        boolean playing = ready && player.isPlaying();
        PlaybackService.title = current.title;
        PlaybackService.artist = current.artist;
        PlaybackService.playing = playing;
        session.setMetadata(new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, current.title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, current.artist)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, ready ? player.getDuration() : 0)
            .build());
        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SEEK_TO;
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(actions)
            .setState(!ready ? PlaybackState.STATE_NONE : playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                ready ? player.getCurrentPosition() : 0, playing ? 1f : 0f)
            .build());
        if (running) PlaybackService.refresh(getContext());
        if (playing) cancelStop(); else if (ready) scheduleStop();
    }

    private boolean running;

    private void startNotification() {
        ensureSession();
        cancelStop();
        try {
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), PlaybackService.class));
            running = true;
        } catch (RuntimeException ignored) { /* playback still works while the app is open */ }
    }

    private void scheduleStop() {
        cancelStop();
        stopService = () -> endSession();
        main.postDelayed(stopService, 10 * 60 * 1000); // a long pause: let the notification go
    }

    private void cancelStop() {
        if (stopService != null) main.removeCallbacks(stopService);
        stopService = null;
    }

    private void endSession() {
        cancelStop();
        running = false;
        try { getContext().stopService(new Intent(getContext(), PlaybackService.class)); } catch (RuntimeException ignored) { }
        if (session != null) { session.setActive(false); session.release(); session = null; PlaybackService.session = null; }
        if (destroyPending) unregisterReceiver();
    }

    private void pausePlayer() {
        if (player != null && prepared && player.isPlaying()) player.pause();
    }

    private void applyVolume() {
        if (player == null) return;
        float v = Math.max(0f, Math.min(1f, volume * duck * fade));
        player.setVolume(v, v);
    }

    private void releasePlayer() {
        generation++;
        prepared = false;
        if (equalizer != null) { try { equalizer.release(); } catch (RuntimeException ignored) { } equalizer = null; }
        if (player != null) {
            try { player.reset(); } catch (RuntimeException ignored) { }
            try { player.release(); } catch (RuntimeException ignored) { }
            player = null;
        }
    }

    private void attachEqualizer(MediaPlayer mp) {
        try {
            if (equalizer != null) { equalizer.release(); equalizer = null; }
            if (!eqOn) return;
            equalizer = new Equalizer(0, mp.getAudioSessionId());
            short[] range = equalizer.getBandLevelRange();
            for (short band = 0; band < equalizer.getNumberOfBands(); band++) {
                double hz = equalizer.getCenterFreq(band) / 1000.0;
                int nearest = 0;
                for (int i = 1; i < BAND_HZ.length; i++) {
                    if (Math.abs(Math.log(hz / BAND_HZ[i])) < Math.abs(Math.log(hz / BAND_HZ[nearest]))) nearest = i;
                }
                int level = (int) Math.round(gains[nearest] * 100);
                equalizer.setBandLevel(band, (short) Math.max(range[0], Math.min(range[1], level)));
            }
            equalizer.setEnabled(true);
        } catch (RuntimeException e) {
            equalizer = null; // some phones have no equalizer: the song still plays
        }
    }

    private void requestFocus() {
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            if (focusRequest == null) {
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                    .setOnAudioFocusChangeListener(this, main).build();
            }
            audio.requestAudioFocus(focusRequest);
        } else {
            audio.requestAudioFocus(this, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        }
    }

    private void abandonFocus() {
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return;
        if (Build.VERSION.SDK_INT >= 26) { if (focusRequest != null) audio.abandonAudioFocusRequest(focusRequest); }
        else audio.abandonAudioFocus(this);
    }

    @Override
    public void onAudioFocusChange(int change) {
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            pausePlayer();
            notifyListeners("paused", new JSObject());
        } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            duck = 0.3f;
            applyVolume();
        } else if (change == AudioManager.AUDIOFOCUS_GAIN) {
            duck = 1f;
            applyVolume();
        }
    }
}
