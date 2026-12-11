package vn.gap.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public final class CallForegroundService extends Service {
    private static final String PREFS = "gap-background-session";
    private static final String CHANNEL = "gap-background-connection-v2";
    private static final String CALL_CHANNEL = "gap-messages-call-v5-sound";
    private static final String CALL_SILENT_CHANNEL = "gap-messages-call-v5-silent";
    private static final String MESSAGE_CHANNEL = "gap-messages-message-v5-sound";
    private static final String MESSAGE_SILENT_CHANNEL = "gap-messages-message-v5-silent";
    private static final int FOREGROUND_ID = 7;
    private static final int CALL_ID = 2;
    private static final int MESSAGE_ID = 1;
    private static volatile boolean running;
    private ScheduledExecutorService worker;

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS,Context.MODE_PRIVATE);
    }

    private static void ensureStarted(Context context) {
        if (running) return;
        Intent intent = new Intent(context,CallForegroundService.class);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
        else context.startService(intent);
    }

    private static void updateForeground(Context context) {
        Intent intent = new Intent(context,CallForegroundService.class);
        if (running) context.startService(intent);
        else ensureStarted(context);
    }

    public static void updateSession(Context context, String server, String token, long cursor,
            long messageCursor, boolean visible, boolean callSound, boolean messageSound, boolean messageNotifications, boolean messagePreview) {
        SharedPreferences p = prefs(context);
        SharedPreferences.Editor edit = p.edit().putString("server",server).putString("token",token)
            .putBoolean("visible",visible).putBoolean("call-sound",callSound).putBoolean("message-sound",messageSound)
            .putBoolean("message-notifications",messageNotifications).putBoolean("message-preview",messagePreview);
        // While hidden, leave cursors for the native poller; advancing them here can lose an alert
        // if the WebView posts its notification message just before going to sleep.
        if (visible) edit.putLong("signal-cursor",Math.max(cursor,p.getLong("signal-cursor",0)))
            .putLong("message-cursor",Math.max(messageCursor,p.getLong("message-cursor",0)));
        edit.apply();
        if (token == null || token.isEmpty()) {
            if (!p.getBoolean("call-active",false)) context.stopService(new Intent(context,CallForegroundService.class));
        } else ensureStarted(context);
    }

    public static void setAppVisible(Context context, boolean visible) {
        prefs(context).edit().putBoolean("visible",visible).apply();
    }

    public static void start(Context context) {
        prefs(context).edit().putBoolean("call-active",true).apply();
        updateForeground(context);
    }

    public static void stop(Context context) {
        SharedPreferences p = prefs(context);
        p.edit().putBoolean("call-active",false).apply();
        if (p.getString("token","").isEmpty()) context.stopService(new Intent(context,CallForegroundService.class));
        else updateForeground(context);
    }

    public static long getSignalCursor(Context context) {
        return prefs(context).getLong("signal-cursor",0);
    }

    public static boolean hasSession(Context context) {
        return !prefs(context).getString("token","").isEmpty();
    }

    public static String consumePendingCall(Context context) {
        SharedPreferences p = prefs(context);
        String row = p.getString("pending-call",null);
        if (row != null) {
            p.edit().remove("pending-call").apply();
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager != null) manager.cancel(CALL_ID);
        }
        return row;
    }

    public static void savePendingCall(Context context, String row) {
        if (row != null && !row.isEmpty()) prefs(context).edit().putString("pending-call",row).apply();
    }

    @Override public void onCreate() {
        super.onCreate();
        running = true;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && manager != null) {
            NotificationChannel background = new NotificationChannel(CHANNEL,"Dịch vụ nền Gặp",NotificationManager.IMPORTANCE_LOW);
            background.setSound(null,null);
            background.setShowBadge(false);
            background.setDescription("Thông báo trạng thái im lặng để Android duy trì nhận cuộc gọi và tin nhắn nền.");
            manager.createNotificationChannel(background);
            NotificationChannel calls = new NotificationChannel(CALL_CHANNEL,"Cuộc gọi đến",NotificationManager.IMPORTANCE_HIGH);
            calls.setSound(Uri.parse("android.resource://"+getPackageName()+"/"+R.raw.call_ringtone),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build());
            manager.createNotificationChannel(calls);
            NotificationChannel silentCalls = new NotificationChannel(CALL_SILENT_CHANNEL,"Cuộc gọi đến (im lặng)",NotificationManager.IMPORTANCE_HIGH);
            silentCalls.setSound(null,null);
            manager.createNotificationChannel(silentCalls);
            NotificationChannel messages = new NotificationChannel(MESSAGE_CHANNEL,"Tin nhắn Gặp",NotificationManager.IMPORTANCE_HIGH);
            messages.setSound(Uri.parse("android.resource://"+getPackageName()+"/"+R.raw.new_message),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
            manager.createNotificationChannel(messages);
            NotificationChannel silentMessages = new NotificationChannel(MESSAGE_SILENT_CHANNEL,"Tin nhắn Gặp (im lặng)",NotificationManager.IMPORTANCE_DEFAULT);
            silentMessages.setSound(null,null);
            manager.createNotificationChannel(silentMessages);
        }
        worker = Executors.newSingleThreadScheduledExecutor();
        worker.scheduleWithFixedDelay(this::pollSafely,0,2,TimeUnit.SECONDS);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences p = prefs(this);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this,CHANNEL) : new Notification.Builder(this);
        boolean callActive = p.getBoolean("call-active",false);
        Notification notification = builder.setSmallIcon(R.drawable.message_notification)
            .setContentTitle("Gặp").setContentText(" ")
            .setCategory(Notification.CATEGORY_SERVICE).setOnlyAlertOnce(true).setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 29) {
            int type = p.getString("token","").isEmpty()?0:ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
            if (callActive) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            startForeground(FOREGROUND_ID,notification,type);
        } else startForeground(FOREGROUND_ID,notification);
        return START_STICKY;
    }

    private void pollSafely() {
        SharedPreferences p = prefs(this);
        String token = p.getString("token","");
        if (token.isEmpty() || p.getBoolean("visible",true) || p.getBoolean("call-active",false)) return;
        HttpURLConnection connection = null;
        try {
            String server = p.getString("server","https://v2.snapfyp.pro");
            String query = server+"/api/notifications?after="+p.getLong("signal-cursor",0)+
                "&messagesAfter="+p.getLong("message-cursor",0)+
                "&recallsAfterAt="+p.getLong("recall-cursor-at",0)+"&recallsAfterId="+p.getLong("recall-cursor-id",0);
            connection = (HttpURLConnection)new URL(query).openConnection();
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setRequestProperty("Authorization","Bearer "+token);
            connection.setRequestProperty("Accept","application/json");
            if (connection.getResponseCode()!=200) return;
            InputStream input = connection.getInputStream();
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int count;
            while ((count=input.read(buffer))!=-1) output.write(buffer,0,count);
            JSONObject state = new JSONObject(new String(output.toByteArray(),StandardCharsets.UTF_8));
            processSignals(state.optJSONArray("signals"),state.optJSONArray("people"));
            processRecalls(state.optJSONArray("recalls"));
            JSONObject settings = state.optJSONObject("settings");
            if (settings!=null) {
                p.edit().putBoolean("call-sound",settings.optBoolean("callSound",true))
                    .putBoolean("message-sound",settings.optBoolean("messageSound",true))
                    .putBoolean("message-notifications",settings.optBoolean("messageNotifications",true))
                    .putBoolean("message-preview",settings.optBoolean("messagePreview",true)).apply();
            }
            processMessages(state.optJSONArray("messages"),state.optJSONArray("people"));
        } catch (Exception ignored) {
        } finally { if (connection!=null) connection.disconnect(); }
    }

    private void processSignals(JSONArray signals, JSONArray people) throws Exception {
        if (signals == null) return;
        SharedPreferences p = prefs(this);
        long cursor = p.getLong("signal-cursor",0);
        for (int i=0;i<signals.length();i++) {
            JSONObject row = signals.getJSONObject(i);
            long id = row.optLong("id",0);
            if (id<=cursor) continue;
            String sender = row.optString("sender","");
            JSONObject payload = new JSONObject(row.optString("body","{}"));
            String kind = payload.optString("kind","");
            if ("offer".equals(kind) && !p.getBoolean("visible",true)) {
                p.edit().putString("pending-call",row.toString()).apply();
                String name = callerName(sender,people);
                showIncomingCall(name,sender,payload.optString("callId",""),row.toString(),p.getBoolean("call-sound",true));
            } else if ("answer".equals(kind) || "end".equals(kind) || "reject".equals(kind)) {
                clearCallNotification(payload.optString("callId",""));
            }
            cursor = id;
        }
        p.edit().putLong("signal-cursor",cursor).apply();
    }

    private String callerName(String id, JSONArray people) {
        try { if (people!=null) for (int i=0;i<people.length();i++) {
            JSONObject person = people.getJSONObject(i);
            if (id.equals(person.optString("id"))) return person.optString("name","Người dùng Gặp");
        }} catch (Exception ignored) { }
        return "Người dùng Gặp";
    }

    private static PendingIntent callIntent(Context context, String action, String callId, String peer, int requestCode) {
        Intent intent = new Intent(context,MainActivity.class).setAction(MainActivity.OPEN_INBOX)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("gap-call-action",action).putExtra("gap-call-id",callId).putExtra("gap-call-peer",peer)
            .setData(Uri.parse("gapcall://"+action+"/"+callId));
        return PendingIntent.getActivity(context,requestCode,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void showIncomingCall(String name, String peer, String callId, String row, boolean withSound) {
        showIncomingCallNotification(this,name,peer,callId,row,withSound);
    }

    public static void showIncomingCallNotification(Context context, String name, String peer, String callId, String row, boolean withSound) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled())) return;
        SharedPreferences p = prefs(context);
        String previousCallId = p.getString("notified-call-id", "");
        if (!callId.isEmpty() && callId.equals(previousCallId)) return;
        manager.cancel(CALL_ID);
        p.edit().putString("notified-call-id",callId).apply();
        savePendingCall(context,row);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(context,withSound?CALL_CHANNEL:CALL_SILENT_CHANNEL) : new Notification.Builder(context);
        PendingIntent open = callIntent(context,"show",callId,peer,200);
        PendingIntent answer = callIntent(context,"answer",callId,peer,201);
        PendingIntent decline = callIntent(context,"decline",callId,peer,202);
        builder.setSmallIcon(R.drawable.message_notification).setContentTitle(name).setContentText("Cuộc gọi đến")
            .setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(false).setOngoing(true)
            .setPriority(Notification.PRIORITY_MAX);
        if (!withSound && Build.VERSION.SDK_INT < 26) builder.setSound(null);
        if (Build.VERSION.SDK_INT >= 31) {
            Person caller = new Person.Builder().setName(name).setImportant(true).build();
            builder.setStyle(Notification.CallStyle.forIncomingCall(caller,decline,answer));
        } else {
            builder.addAction(android.R.drawable.ic_menu_close_clear_cancel,"Từ chối",decline)
                .addAction(android.R.drawable.ic_menu_call,"Nghe",answer);
        }
        manager.notify(CALL_ID,builder.build());
    }

    public static void clearCallNotification(Context context, String callId) {
        SharedPreferences p = prefs(context);
        String activeCallId = p.getString("notified-call-id", "");
        if (!callId.isEmpty() && !activeCallId.isEmpty() && !callId.equals(activeCallId)) return;
        String pending = p.getString("pending-call",null);
        if (pending!=null) {
            try { if (callId.isEmpty() || callId.equals(new JSONObject(new JSONObject(pending).optString("body","{}")).optString("callId"))) p.edit().remove("pending-call").apply(); }
            catch (Exception ignored) { p.edit().remove("pending-call").apply(); }
        }
        p.edit().remove("notified-call-id").apply();
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager!=null) manager.cancel(CALL_ID);
    }

    private void clearCallNotification(String callId) {
        clearCallNotification(this,callId);
    }

    private void processMessages(JSONArray messages, JSONArray people) throws Exception {
        if (messages == null) return;
        SharedPreferences p = prefs(this);
        long cursor = p.getLong("message-cursor",0), newest = cursor;
        JSONObject latest = null;
        for (int i=0;i<messages.length();i++) {
            JSONObject message = messages.getJSONObject(i);
            long id = message.optLong("id",0);
            if (id>newest) newest=id;
            if (id>cursor && message.optLong("recalledAt",0)==0) latest=message;
        }
        if (latest!=null && !p.getBoolean("visible",true) && p.getBoolean("message-notifications",true)) {
            String text = p.getBoolean("message-preview",true)?latest.optString("body","Bạn có tin nhắn mới"):"Bạn có tin nhắn mới";
            showMessage(callerName(latest.optString("sender",""),people),text,
                latest.optLong("id",0),p.getBoolean("message-sound",true));
        }
        if (newest>cursor) p.edit().putLong("message-cursor",newest).apply();
    }

    private void processRecalls(JSONArray recalls) throws Exception {
        if (recalls==null) return;
        SharedPreferences p = prefs(this);
        long cursorAt = p.getLong("recall-cursor-at",0), cursorId = p.getLong("recall-cursor-id",0);
        NotificationManager manager = getSystemService(NotificationManager.class);
        for (int i=0;i<recalls.length();i++) {
            JSONObject recall = recalls.getJSONObject(i);
            long at = recall.optLong("recalledAt",0), id = recall.optLong("id",0);
            if (at<cursorAt || (at==cursorAt && id<=cursorId)) continue;
            if (p.getLong("notified-message-id",0)==id) {
                if (manager!=null) manager.cancel(MESSAGE_ID);
                p.edit().remove("notified-message-id").apply();
            }
            cursorAt=at;
            cursorId=id;
        }
        p.edit().putLong("recall-cursor-at",cursorAt).putLong("recall-cursor-id",cursorId).apply();
    }

    public static void showMessageNotification(Context context, String title, String text, long messageId, boolean withSound) {
        showMessageNotificationInternal(context,title,text,messageId,withSound);
    }

    private void showMessage(String title, String text, long messageId, boolean withSound) {
        showMessageNotificationInternal(this,title,text,messageId,withSound);
    }

    private static void showMessageNotificationInternal(Context context, String title, String text, long messageId, boolean withSound) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled())) return;
        SharedPreferences p = prefs(context);
        if (messageId > 0 && messageId <= p.getLong("notified-message-id",0)) return;
        manager.cancel(MESSAGE_ID);
        if (messageId > 0) p.edit().putLong("notified-message-id",messageId).apply();
        PendingIntent open = callIntent(context,"show","","",100);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(context,withSound?MESSAGE_CHANNEL:MESSAGE_SILENT_CHANNEL) : new Notification.Builder(context);
        if (Build.VERSION.SDK_INT < 26 && withSound) builder.setSound(Uri.parse("android.resource://"+context.getPackageName()+"/"+R.raw.new_message));
        manager.notify(MESSAGE_ID,builder.setSmallIcon(R.drawable.message_notification).setContentTitle(title)
            .setContentText(text).setCategory(Notification.CATEGORY_MESSAGE).setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(false).setPriority(Notification.PRIORITY_HIGH).build());
    }

    @Override public void onDestroy() {
        running = false;
        if (worker!=null) worker.shutdownNow();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
