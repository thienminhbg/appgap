package vn.gap.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

public final class CallForegroundService extends Service {
    private static final String CHANNEL = "gap-active-call";
    private static final int NOTIFICATION_ID = 7;

    public static void start(Context context) {
        Intent intent = new Intent(context,CallForegroundService.class);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
        else context.startService(intent);
    }

    public static void stop(Context context) {
        context.stopService(new Intent(context,CallForegroundService.class));
    }

    @Override public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL,"Cuộc gọi đang diễn ra",NotificationManager.IMPORTANCE_LOW);
            channel.setSound(null,null);
            channel.setShowBadge(false);
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this,CHANNEL) : new Notification.Builder(this);
        Notification notification = builder.setSmallIcon(R.drawable.message_notification)
            .setContentTitle("Gặp").setContentText("Đang giữ kết nối cuộc gọi")
            .setCategory(Notification.CATEGORY_SERVICE).setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID,notification,ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        else startForeground(NOTIFICATION_ID,notification);
        return START_NOT_STICKY;
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
