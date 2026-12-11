package vn.gap.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.Gravity;
import android.webkit.PermissionRequest;
import android.webkit.GeolocationPermissions;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.JavascriptInterface;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;

public final class MainActivity extends Activity {
    private static final int MICROPHONE_REQUEST = 10;
    private static final int IMAGE_PICKER = 11;
    private static final int STARTUP_PERMISSIONS = 12;
    private static final String MESSAGE_CHANNEL = "gap-messages";
    static final String OPEN_INBOX = "vn.gap.app.OPEN_INBOX";
    private static final String DEFAULT_SERVER = "https://v2.snapfyp.pro";
    private static final int PURPLE = Color.rgb(84, 42, 176);
    private static final int INK = Color.rgb(36, 26, 59);
    private static final int CANVAS = Color.rgb(250, 248, 255);

    private FrameLayout content;
    private WebView browser;
    private LinearLayout launchScreen;
    private final Uri endpoint = Uri.parse(DEFAULT_SERVER);
    private PermissionRequest microphone;
    private boolean askingForMicrophone;
    private ValueCallback<Uri[]> photoSelection;
    private WebMessagePort notificationPort;
    private volatile boolean resumed;
    private boolean callAudioActive;
    private boolean callSpeakerEnabled;
    private PowerManager.WakeLock proximityWakeLock;

    @Override
    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(CANVAS);

        content = new FrameLayout(this);
        root.addView(content, new LinearLayout.LayoutParams(-1, -1));
        setContentView(root);
        openApp();
        requestStartupPermissions();
    }

    private void requestStartupPermissions() {
        if (getPreferences(MODE_PRIVATE).getBoolean("startup_permissions_requested",false)) return;
        getPreferences(MODE_PRIVATE).edit().putBoolean("startup_permissions_requested",true).apply();
        ArrayList<String> missing = new ArrayList<>();
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            missing.add(Manifest.permission.RECORD_AUDIO);
            askingForMicrophone = true;
        }
        if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            missing.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            missing.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!missing.isEmpty()) requestPermissions(missing.toArray(new String[0]),STARTUP_PERMISSIONS);
    }

    private void openApp() {
        removeBrowser();
        browser = new WebView(this);
        browser.setBackgroundColor(CANVAS);
        browser.getSettings().setJavaScriptEnabled(true);
        browser.getSettings().setDomStorageEnabled(true);
        browser.getSettings().setAllowFileAccess(false);
        browser.getSettings().setAllowContentAccess(false);
        browser.getSettings().setMediaPlaybackRequiresUserGesture(false);
        browser.addJavascriptInterface(new CallAudioBridge(),"GapCallAudio");
        browser.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                if (view == browser && launchScreen != null) {
                    content.removeView(launchScreen);
                    launchScreen = null;
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (view == browser && url != null && sameOrigin(Uri.parse(url))) registerNotifications(view);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !sameOrigin(request.getUrl());
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (view == browser && request.isForMainFrame()) showConnectionError();
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (view != browser || !request.isForMainFrame()) return;
                if (response.getStatusCode() == 401 || response.getStatusCode() == 403) {
                    view.post(() -> {
                        if (view == browser) showWelcome("Máy chủ yêu cầu quyền truy cập",
                            "Vui lòng thử lại sau.");
                    });
                } else if (response.getStatusCode() >= 400) {
                    showConnectionError();
                }
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin,sameOrigin(Uri.parse(origin)) &&
                    checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED,false);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (view != browser || view.getUrl() == null || !sameOrigin(Uri.parse(view.getUrl()))) return false;
                if (photoSelection != null) photoSelection.onReceiveValue(null);
                photoSelection = callback;
                boolean postMedia = false;
                for (String accepted : params.getAcceptTypes()) {
                    if (accepted.contains("image/gif")) postMedia = true;
                }
                String[] formats = postMedia
                    ? new String[]{"image/jpeg","image/png","image/webp","image/gif","image/vnd.microsoft.icon","image/x-icon"}
                    : new String[]{"image/jpeg","image/png","image/webp"};
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("image/*")
                    .putExtra(Intent.EXTRA_MIME_TYPES,formats);
                try {
                    startActivityForResult(picker, IMAGE_PICKER);
                } catch (ActivityNotFoundException error) {
                    photoSelection.onReceiveValue(null);
                    photoSelection = null;
                }
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (!sameOrigin(request.getOrigin()) || microphone != null || askingForMicrophone ||
                    !java.util.Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.deny();
                    return;
                }
                microphone = request;
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    completeMicrophoneRequest();
                } else {
                    askingForMicrophone = true;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE_REQUEST);
                }
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (microphone == request) microphone = null;
            }
        });
        content.addView(browser, new FrameLayout.LayoutParams(-1, -1));
        launchScreen = new LinearLayout(this);
        launchScreen.setOrientation(LinearLayout.VERTICAL);
        launchScreen.setGravity(Gravity.CENTER);
        launchScreen.setPadding(dp(24),dp(24),dp(24),dp(24));
        launchScreen.setBackgroundColor(CANVAS);
        ImageView photo = new ImageView(this);
        photo.setImageResource(R.drawable.welcome);
        photo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        launchScreen.addView(photo,new LinearLayout.LayoutParams(-1,dp(210)));
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.gap_icon);
        LinearLayout.LayoutParams mark = new LinearLayout.LayoutParams(dp(46),dp(46));
        mark.topMargin = dp(18);
        launchScreen.addView(logo,mark);
        TextView brand = text("Gặp", 30);
        brand.setTypeface(null,Typeface.BOLD);
        brand.setTextColor(PURPLE);
        launchScreen.addView(brand);
        launchScreen.addView(text("Giao lưu và kết bạn", 15));
        content.addView(launchScreen,new FrameLayout.LayoutParams(-1,-1));
        browser.loadUrl(OPEN_INBOX.equals(getIntent().getAction()) ? inboxUrl() : endpoint.toString());
    }

    private final class CallAudioBridge {
        @JavascriptInterface public void setNotificationSession(String token, long cursor, long messageCursor,
                boolean visible, boolean callSound, boolean messageSound, boolean messageNotifications, boolean messagePreview) {
            CallForegroundService.updateSession(MainActivity.this,endpoint.toString(),token,cursor,messageCursor,
                visible && resumed,callSound,messageSound,messageNotifications,messagePreview);
        }
        @JavascriptInterface public long getSignalCursor() { return CallForegroundService.getSignalCursor(MainActivity.this); }
        @JavascriptInterface public String consumePendingCall() { return CallForegroundService.consumePendingCall(MainActivity.this); }
        @JavascriptInterface public boolean hasNotificationSession() { return CallForegroundService.hasSession(MainActivity.this); }

        @JavascriptInterface public void setCallAudio(boolean active, boolean speaker, boolean useProximity) {
            runOnUiThread(() -> {
                AudioManager audio = getSystemService(AudioManager.class);
                if (audio == null) return;
                if (active) {
                    callAudioActive = true;
                    callSpeakerEnabled = speaker;
                    CallForegroundService.start(MainActivity.this);
                    audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
                    routeCallAudio(audio,speaker);
                    PowerManager power = getSystemService(PowerManager.class);
                    if (speaker || !useProximity) {
                        if (proximityWakeLock != null && proximityWakeLock.isHeld()) proximityWakeLock.release();
                    } else if (power != null && (proximityWakeLock == null || !proximityWakeLock.isHeld())) {
                        proximityWakeLock = power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK,getPackageName()+":call");
                        proximityWakeLock.setReferenceCounted(false);
                        proximityWakeLock.acquire();
                    }
                } else {
                    callAudioActive = false;
                    CallForegroundService.stop(MainActivity.this);
                    if (proximityWakeLock != null && proximityWakeLock.isHeld()) proximityWakeLock.release();
                    proximityWakeLock = null;
                    if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
                    else audio.setSpeakerphoneOn(false);
                    audio.setMode(AudioManager.MODE_NORMAL);
                }
            });
        }
    }

    private void routeCallAudio(AudioManager audio, boolean speaker) {
        if (Build.VERSION.SDK_INT >= 31) {
            int desired = speaker ? AudioDeviceInfo.TYPE_BUILTIN_SPEAKER : AudioDeviceInfo.TYPE_BUILTIN_EARPIECE;
            for (AudioDeviceInfo device : audio.getAvailableCommunicationDevices()) {
                if (device.getType() == desired && audio.setCommunicationDevice(device)) return;
            }
        }
        audio.setSpeakerphoneOn(speaker);
    }

    private String inboxUrl() {
        Uri.Builder url = endpoint.buildUpon().appendQueryParameter("inbox","1");
        Intent intent = getIntent();
        if (intent!=null && intent.hasExtra("gap-call-action")) {
            url.appendQueryParameter("callAction",intent.getStringExtra("gap-call-action"));
            url.appendQueryParameter("callId",intent.getStringExtra("gap-call-id"));
            url.appendQueryParameter("callPeer",intent.getStringExtra("gap-call-peer"));
        }
        return url.build().toString();
    }

    private void registerNotifications(WebView view) {
        if (notificationPort != null) notificationPort.close();
        WebMessagePort[] ports = view.createWebMessageChannel();
        notificationPort = ports[0];
        notificationPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override
            public void onMessage(WebMessagePort port, WebMessage message) {
                String data = message.getData();
                if (port != notificationPort) return;
                if ("call-ended".equals(data)) {
                    CallForegroundService.clearCallNotification(MainActivity.this,"");
                } else if (!resumed && data.startsWith("incoming-call")) {
                    showMessageNotification(true,!data.endsWith("-silent"),"Cuộc gọi đến","Người dùng Gặp");
                } else if (!resumed && data.startsWith("{")) {
                    try {
                        org.json.JSONObject payload = new org.json.JSONObject(data);
                        if ("incoming-call".equals(payload.optString("type"))) {
                            String caller = payload.optString("caller","Người dùng Gặp");
                            String peer = payload.optString("peer","");
                            String callId = payload.optString("callId","");
                            org.json.JSONObject row = payload.optJSONObject("row");
                            if (row!=null) {
                                CallForegroundService.savePendingCall(MainActivity.this,row.toString());
                                CallForegroundService.showIncomingCallNotification(MainActivity.this,caller,peer,callId,row.toString(),payload.optBoolean("sound",true));
                            } else showMessageNotification(true,payload.optBoolean("sound",true),"Cuộc gọi đến",caller);
                        } else if ("new-message".equals(payload.optString("type"))) {
                            boolean preview = payload.optBoolean("preview",true);
                            String text = preview ? payload.optString("text","Bạn có tin nhắn mới") : "Bạn có tin nhắn mới";
                            CallForegroundService.showMessageNotification(MainActivity.this,text,
                                payload.optLong("id",0),payload.optBoolean("sound",true));
                        }
                    } catch (org.json.JSONException ignored) { }
                }
            }
        });
        view.postWebMessage(new WebMessage("gap-notification-channel",new WebMessagePort[]{ports[1]}),endpoint);
    }

    private void showMessageNotification(boolean incomingCall, boolean withSound, String content, String title) {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null || (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled())) return;
        Uri sound = Uri.parse("android.resource://"+getPackageName()+"/"+
            (incomingCall ? R.raw.call_ringtone : R.raw.new_message));
        Notification.Builder notification;
        if (Build.VERSION.SDK_INT >= 26) {
            String channelId = MESSAGE_CHANNEL+(incomingCall?"-call-v2":"-message-v2")+(withSound?"-sound":"-silent");
            NotificationChannel channel = new NotificationChannel(channelId,incomingCall?"Cuộc gọi Gặp":"Tin nhắn Gặp",
                incomingCall?NotificationManager.IMPORTANCE_HIGH:NotificationManager.IMPORTANCE_DEFAULT);
            if (withSound) channel.setSound(sound,new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
            else channel.setSound(null,null);
            manager.createNotificationChannel(channel);
            notification = new Notification.Builder(this,channelId);
        } else {
            notification = new Notification.Builder(this);
            if (withSound) notification.setSound(sound);
        }
        Intent inbox = new Intent(this,MainActivity.class).setAction(OPEN_INBOX)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(this,0,inbox,PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        notification.setCategory(incomingCall?Notification.CATEGORY_CALL:Notification.CATEGORY_MESSAGE)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setOnlyAlertOnce(false);
        if (incomingCall && Build.VERSION.SDK_INT < 26) notification.setPriority(Notification.PRIORITY_HIGH);
        manager.notify(incomingCall ? 2 : 1,notification.setSmallIcon(R.drawable.message_notification).setContentTitle(title)
            .setContentText(content).setContentIntent(open).setAutoCancel(true).build());
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        CallForegroundService.setAppVisible(this,true);
        content.postDelayed(this::promptFullScreenIntentAccess,1200);
        if (callAudioActive) {
            AudioManager audio = getSystemService(AudioManager.class);
            if (audio != null) {
                audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
                routeCallAudio(audio,callSpeakerEnabled);
            }
        }
    }

    private void promptFullScreenIntentAccess() {
        if (Build.VERSION.SDK_INT < 34 || isFinishing()) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null || manager.canUseFullScreenIntent()) return;
        new AlertDialog.Builder(this)
            .setTitle("Bật thông báo cuộc gọi trên màn hình khóa")
            .setMessage("Android đang chặn Gặp đánh thức màn hình cho cuộc gọi đến. Hãy cho phép thông báo toàn màn hình để thấy người gọi khi điện thoại khóa.")
            .setPositiveButton("Mở cài đặt",(dialog,which) -> {
                Intent settings = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
                    .setData(Uri.parse("package:"+getPackageName()));
                try { startActivity(settings); } catch (ActivityNotFoundException ignored) { }
            })
            .setNegativeButton("Để sau",null)
            .show();
    }

    @Override
    protected void onPause() {
        resumed = false;
        CallForegroundService.setAppVisible(this,false);
        super.onPause();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (browser != null && OPEN_INBOX.equals(intent.getAction())) browser.loadUrl(inboxUrl());
    }

    private int port(Uri origin) {
        if (origin.getPort() != -1) return origin.getPort();
        return "https".equalsIgnoreCase(origin.getScheme()) ? 443 : 80;
    }

    private boolean sameOrigin(Uri origin) {
        return origin != null &&
            endpoint.getScheme().equalsIgnoreCase(origin.getScheme()) &&
            endpoint.getHost().equalsIgnoreCase(origin.getHost()) && port(endpoint) == port(origin);
    }

    private void completeMicrophoneRequest() {
        if (microphone == null || askingForMicrophone || !hasWindowFocus()) return;
        PermissionRequest request = microphone;
        microphone = null;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            && sameOrigin(request.getOrigin())) {
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else {
            request.deny();
        }
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) completeMicrophoneRequest();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != MICROPHONE_REQUEST && code != STARTUP_PERMISSIONS) return;
        askingForMicrophone = false;
        completeMicrophoneRequest();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != IMAGE_PICKER || photoSelection == null) return;
        ValueCallback<Uri[]> callback = photoSelection;
        photoSelection = null;
        Uri selected = resultCode == RESULT_OK && data != null ? data.getData() : null;
        callback.onReceiveValue(selected != null && "content".equals(selected.getScheme()) ? new Uri[]{selected} : null);
    }

    private void showConnectionError() {
        WebView failed = browser;
        failed.post(() -> {
            if (browser == failed) showWelcome("Chưa kết nối được",
                "Kiểm tra kết nối Internet, sau đó thử lại.");
        });
    }

    private void showWelcome(String heading, String description) {
        removeBrowser();
        LinearLayout panel = new LinearLayout(this);
        panel.setGravity(Gravity.CENTER_HORIZONTAL);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(28), dp(24), dp(28), dp(24));
        TextView badge = text("✦", 44);
        badge.setTextColor(PURPLE);
        panel.addView(badge);
        TextView title = text(heading, 27);
        title.setTypeface(null, Typeface.BOLD);
        title.setGravity(Gravity.CENTER);
        panel.addView(title);
        TextView info = text(description, 16);
        info.setGravity(Gravity.CENTER);
        info.setPadding(0, dp(12), 0, dp(18));
        panel.addView(info);
        Button retry = new Button(this);
        retry.setAllCaps(false);
        retry.setText("Thử lại");
        retry.setBackgroundTintList(ColorStateList.valueOf(PURPLE));
        retry.setTextColor(Color.WHITE);
        retry.setOnClickListener(view -> openApp());
        panel.addView(retry);
        FrameLayout.LayoutParams position = new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER);
        content.addView(panel, position);
    }

    private TextView text(String value, int size) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(INK);
        return text;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void removeBrowser() {
        if (notificationPort != null) {
            notificationPort.close();
            notificationPort = null;
        }
        if (photoSelection != null) {
            photoSelection.onReceiveValue(null);
            photoSelection = null;
        }
        if (microphone != null) {
            microphone.deny();
            microphone = null;
        }
        content.removeAllViews();
        launchScreen = null;
        if (browser != null) {
            browser.destroy();
            browser = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (browser != null && browser.canGoBack()) browser.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (proximityWakeLock != null && proximityWakeLock.isHeld()) proximityWakeLock.release();
        AudioManager audio = getSystemService(AudioManager.class);
        if (audio != null) {
            if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
            else audio.setSpeakerphoneOn(false);
            audio.setMode(AudioManager.MODE_NORMAL);
        }
        removeBrowser();
        super.onDestroy();
    }
}
