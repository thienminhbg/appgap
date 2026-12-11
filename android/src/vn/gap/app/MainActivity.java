package vn.gap.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.net.URI;
import java.net.URISyntaxException;

public final class MainActivity extends Activity {
    private static final int MICROPHONE_REQUEST = 10;
    private static final int PURPLE = Color.rgb(84, 42, 176);
    private static final int INK = Color.rgb(36, 26, 59);
    private static final int CANVAS = Color.rgb(250, 248, 255);

    private FrameLayout content;
    private WebView browser;
    private Uri endpoint;
    private PermissionRequest microphone;

    @Override
    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(CANVAS);

        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.setPadding(dp(18), dp(6), dp(12), dp(6));
        toolbar.setBackgroundColor(Color.WHITE);
        TextView title = text("✦  Gặp", 21);
        title.setTypeface(null, Typeface.BOLD);
        title.setTextColor(PURPLE);
        toolbar.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        Button settings = new Button(this);
        settings.setText("Máy chủ");
        settings.setTextColor(PURPLE);
        settings.setAllCaps(false);
        settings.setOnClickListener(view -> showSettings());
        toolbar.addView(settings);
        root.addView(toolbar);

        content = new FrameLayout(this);
        root.addView(content, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        String savedAddress = getPreferences(MODE_PRIVATE).getString("address", "");
        endpoint = parseEndpoint(savedAddress);
        if (endpoint == null) {
            showWelcome("Kết nối với Gặp", "Nhập địa chỉ máy chủ Gặp để mở bảng tin, tin nhắn và hồ sơ.");
        } else {
            openApp();
        }
    }

    private void showSettings() {
        EditText address = new EditText(this);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setSingleLine(true);
        address.setHint("https://… hoặc http://192.168.1.10:3000");
        if (endpoint != null) address.setText(endpoint.toString());

        LinearLayout field = new LinearLayout(this);
        field.setPadding(dp(20), 0, dp(20), 0);
        field.addView(address, new LinearLayout.LayoutParams(-1, -2));
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("Địa chỉ máy chủ Gặp")
            .setMessage("Dùng HTTPS cho gọi thoại. Có thể dùng địa chỉ Wi-Fi nội bộ để thử nhắn tin và bảng tin.")
            .setView(field)
            .setNegativeButton("Hủy", null)
            .setPositiveButton("Kết nối", null)
            .create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            .setOnClickListener(view -> {
                Uri chosen = parseEndpoint(address.getText().toString());
                if (chosen == null) {
                    address.setError("Nhập URL HTTPS hoặc địa chỉ HTTP nội bộ hợp lệ.");
                    return;
                }
                endpoint = chosen;
                getPreferences(MODE_PRIVATE).edit().putString("address", chosen.toString()).apply();
                dialog.dismiss();
                openApp();
            }));
        dialog.show();
    }

    private static Uri parseEndpoint(String raw) {
        try {
            URI uri = new URI(raw.trim());
            String host = uri.getHost();
            String scheme = uri.getScheme();
            int port = uri.getPort();
            if (host == null || uri.getUserInfo() != null || port == 0 || port > 65535) return null;
            if (!"https".equalsIgnoreCase(scheme) &&
                !("http".equalsIgnoreCase(scheme) && localHost(host))) return null;
            // The web app and its API live at the origin root.
            return Uri.parse(new URI(scheme.toLowerCase(java.util.Locale.ROOT),
                null, host, port, "/", null, null).toString());
        } catch (URISyntaxException error) {
            return null;
        }
    }

    private static boolean localHost(String host) {
        if (host.equalsIgnoreCase("localhost") || host.equals("[::1]")) return true;
        String[] parts = host.split("\\.");
        if (parts.length != 4) return false;
        try {
            for (String part : parts) {
                if (!part.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(part) > 255) return false;
            }
            int first = Integer.parseInt(parts[0]), second = Integer.parseInt(parts[1]);
            return first == 10 || first == 127 || (first == 192 && second == 168)
                || (first == 172 && second >= 16 && second <= 31);
        } catch (NumberFormatException error) {
            return false;
        }
    }

    private void openApp() {
        removeBrowser();
        browser = new WebView(this);
        browser.setBackgroundColor(CANVAS);
        browser.getSettings().setJavaScriptEnabled(true);
        browser.getSettings().setDomStorageEnabled(true);
        browser.getSettings().setAllowFileAccess(false);
        browser.getSettings().setAllowContentAccess(false);
        browser.setWebViewClient(new WebViewClient() {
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
                            "Hãy nhập địa chỉ máy chủ Gặp mà ứng dụng Android có thể truy cập.");
                    });
                } else if (response.getStatusCode() >= 400) {
                    showConnectionError();
                }
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (!sameOrigin(request.getOrigin()) || microphone != null ||
                    !java.util.Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.deny();
                } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    allowMicrophone(request);
                } else {
                    microphone = request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE_REQUEST);
                }
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (microphone == request) microphone = null;
            }
        });
        content.addView(browser, new FrameLayout.LayoutParams(-1, -1));
        browser.loadUrl(endpoint.toString());
    }

    private int port(Uri origin) {
        if (origin.getPort() != -1) return origin.getPort();
        return "https".equalsIgnoreCase(origin.getScheme()) ? 443 : 80;
    }

    private boolean sameOrigin(Uri origin) {
        return endpoint != null && origin != null &&
            endpoint.getScheme().equalsIgnoreCase(origin.getScheme()) &&
            endpoint.getHost().equalsIgnoreCase(origin.getHost()) && port(endpoint) == port(origin);
    }

    private void allowMicrophone(PermissionRequest request) {
        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != MICROPHONE_REQUEST || microphone == null) return;
        PermissionRequest request = microphone;
        microphone = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED
            && sameOrigin(request.getOrigin())) {
            allowMicrophone(request);
        } else {
            request.deny();
        }
    }

    private void showConnectionError() {
        WebView failed = browser;
        failed.post(() -> {
            if (browser == failed) showWelcome("Chưa kết nối được",
                "Kiểm tra địa chỉ máy chủ và mạng Wi-Fi, sau đó thử lại.");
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
        Button configure = new Button(this);
        configure.setAllCaps(false);
        configure.setText("Nhập địa chỉ máy chủ");
        configure.setBackgroundTintList(ColorStateList.valueOf(PURPLE));
        configure.setTextColor(Color.WHITE);
        configure.setOnClickListener(view -> showSettings());
        panel.addView(configure);
        if (endpoint != null) {
            Button retry = new Button(this);
            retry.setText("Thử lại");
            retry.setAllCaps(false);
            retry.setOnClickListener(view -> openApp());
            panel.addView(retry);
        }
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
        if (microphone != null) {
            microphone.deny();
            microphone = null;
        }
        content.removeAllViews();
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
        removeBrowser();
        super.onDestroy();
    }
}
