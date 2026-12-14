package app.mousiki.player;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Plays songs from the phone with Android's own player instead of the web view's. The web view's media stack
 * cannot jump around inside a long file reliably. The lock-screen notification and keeping the app alive come from
 * the media session plugin, which the page keeps informed.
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
    private final java.util.ArrayDeque<String> upcoming = new java.util.ArrayDeque<>(); // songs to move on to by itself
    private String currentUri = "";
    private boolean loop;
    private float fade = 1f;
    private long sleepAt;
    private boolean sleepAfter;
    private Runnable sleepTick;
    private boolean eqOn;
    private double[] gains = new double[5];
    private AudioFocusRequest focusRequest;
    private BroadcastReceiver receiver;

    @Override
    public void load() {
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                    pausePlayer(); // headphones pulled out
                    notifyListeners("paused", new JSObject());
                }
            }
        };
        IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else context.registerReceiver(receiver, filter);
    }

    @Override
    protected void handleOnDestroy() {
        try { getContext().unregisterReceiver(receiver); } catch (RuntimeException ignored) { }
        main.post(() -> { releasePlayer(); abandonFocus(); });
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
            prepare(uri, call, false);
        });
    }

    /**
     * Loads a song. With a call it is the page's request and the call answers when the song is ready; without one the
     * player is moving on to the next song by itself (the page may be asleep while the screen is off) and tells the
     * page afterwards.
     */
    private void prepare(final String uri, final PluginCall call, final boolean autoplay) {
        releasePlayer();
        final int mine = ++generation;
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
                m.start();
                result.put("uri", uri);
                notifyListeners("advanced", result);
            }
        });
        mp.setOnCompletionListener(m -> {
            if (mine != generation) return;
            if (sleepAfter) { // the sleep timer was set to stop after this song
                cancelSleep();
                notifyListeners("sleepstop", new JSObject());
                return;
            }
            String next = upcoming.poll();
            if (next != null) prepare(next, null, true);
            else notifyListeners("ended", new JSObject());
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
        String next = upcoming.poll();
        if (next != null) prepare(next, null, true);
        else {
            JSObject data = new JSObject();
            data.put("what", -1);
            data.put("extra", 0);
            notifyListeners("error", data);
        }
    }

    /** The songs to move on to without the page, in order. Only applied if it still follows the song named in "after". */
    @PluginMethod
    public void setUpcoming(final PluginCall call) {
        onMain(call, () -> {
            boolean accepted = currentUri.equals(call.getString("after"));
            if (accepted) {
                upcoming.clear();
                JSArray list = call.getArray("uris");
                try {
                    for (int i = 0; list != null && i < list.length(); i++) upcoming.add(list.getString(i));
                } catch (Exception ignored) { /* keep what was read */ }
            }
            JSObject result = new JSObject();
            result.put("accepted", accepted);
            call.resolve(result);
        });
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
                            pausePlayer();
                            cancelSleep();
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
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(final PluginCall call) {
        onMain(call, () -> { pausePlayer(); call.resolve(); });
    }

    @PluginMethod
    public void seek(final PluginCall call) {
        onMain(call, () -> {
            if (player != null && prepared) {
                int ms = call.getInt("ms", 0);
                if (Build.VERSION.SDK_INT >= 26) player.seekTo(ms, MediaPlayer.SEEK_CLOSEST);
                else player.seekTo(ms);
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
