package app.thelazyinn;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * Keeps the app running while a reply is being written, so locking the phone or switching apps
 * doesn't stop it. Swiping the app away ends it and cancels the reply (Decision #57).
 */
public class KeepService extends Service {
    static final String CHANNEL = "working";
    /** Set by the plugin: cancels every running request. */
    static volatile Runnable onStopped;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Writing replies", NotificationManager.IMPORTANCE_LOW));
        Notification note = new Notification.Builder(this, CHANNEL)
            .setContentTitle("Writing a reply")
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setOngoing(true)
            .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(1, note);
        return START_NOT_STICKY;
    }

    private void end() {
        Runnable stop = onStopped;
        if (stop != null) stop.run();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        end();
    }

    /** Android ends long-running work after its time limit; the reply keeps what arrived. */
    @Override
    public void onTimeout(int startId, int fgsType) {
        end();
    }
}
