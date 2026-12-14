package app.mousiki.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.media.session.MediaSession;
import android.os.Build;
import android.os.IBinder;

/**
 * Keeps the app running while music plays and owns the "now playing" notification (lock screen and shade) with
 * previous / play-pause / next. It is driven by NativePlayerPlugin, which plays the music and keeps the
 * session and notification up to date itself, so none of it depends on the web page being awake.
 */
public class PlaybackService extends Service {
    static final String CHANNEL = "mousiki-now-playing";
    static final int ID = 7731;
    static final String PREVIOUS = "app.mousiki.player.PREVIOUS";
    static final String TOGGLE = "app.mousiki.player.TOGGLE";
    static final String NEXT = "app.mousiki.player.NEXT";

    static volatile MediaSession session;
    static volatile String title = "";
    static volatile String artist = "";
    static volatile boolean playing = true;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification notification = build(this);
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, notification, 2 /* FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK */);
            else startForeground(ID, notification);
        } catch (RuntimeException e) {
            stopSelf(); // not allowed to run in the foreground right now: playback still works while the app is open
        }
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        stopForeground(true);
        super.onDestroy();
    }

    static Notification build(Context context) {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && manager != null && manager.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Now playing", NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
        }
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, CHANNEL) : new Notification.Builder(context);
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launch != null) {
            builder.setContentIntent(PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        Notification.MediaStyle style = new Notification.MediaStyle().setShowActionsInCompactView(0, 1, 2);
        if (session != null) style.setMediaSession(session.getSessionToken());
        builder.setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(title == null || title.isEmpty() ? "mousikí" : title)
            .setContentText(artist == null ? "" : artist)
            .setOngoing(playing)
            .setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(action(context, android.R.drawable.ic_media_previous, "Previous", PREVIOUS, 1))
            .addAction(action(context, playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, playing ? "Pause" : "Play", TOGGLE, 2))
            .addAction(action(context, android.R.drawable.ic_media_next, "Next", NEXT, 3))
            .setStyle(style);
        return builder.build();
    }

    /** Shows the current title and play state without restarting the service. */
    static void refresh(Context context) {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(ID, build(context));
    }

    private static Notification.Action action(Context context, int icon, String label, String name, int code) {
        Intent intent = new Intent(name).setPackage(context.getPackageName());
        PendingIntent pending = PendingIntent.getBroadcast(context, code, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Action.Builder(Icon.createWithResource(context, icon), label, pending).build();
    }
}
