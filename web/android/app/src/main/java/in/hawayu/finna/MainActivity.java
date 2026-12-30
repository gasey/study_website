package in.hawayu.finna;

import android.Manifest;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "FinnaMainActivity";
    private static final String APP_ORIGIN = "https://study.hawayu.in";
    private static final String APP_HOST = "study.hawayu.in";
    private static final String FALLBACK_OFFLINE_URL = "https://localhost/index.html";
    private static final String DEFAULT_BG_HEX = "#F3F5FA";
    private static final long SPLASH_TIMEOUT_MS = 2500L;
    private static final int REQ_POST_NOTIFICATIONS = 4102;
    private static final Pattern HEX_COLOR_PATTERN = Pattern.compile("^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$");

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private volatile boolean pageReady = false;
    private boolean recoveredFromOffline = false;
    private boolean modalOpen = false;
    private int currentBgColor = Color.parseColor(DEFAULT_BG_HEX);
    private boolean currentIsDark = false;
    private OnBackPressedCallback backCallback;
    private String pendingDeepLinkRoute = null;
    private boolean awaitingNotificationSettingsReturn = false;

    private final Runnable splashTimeoutRunnable = () -> pageReady = true;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        splashScreen.setKeepOnScreenCondition(() -> !pageReady);
        mainHandler.postDelayed(splashTimeoutRunnable, SPLASH_TIMEOUT_MS);

        int initialBg = Color.parseColor(DEFAULT_BG_HEX);
        EdgeToEdge.enable(
            this,
            SystemBarStyle.light(initialBg, initialBg),
            SystemBarStyle.light(initialBg, initialBg)
        );

        super.onCreate(savedInstanceState);

        FinnaReminderScheduler.ensureNotificationChannel(this);
        pendingDeepLinkRoute = extractDeepLinkRoute(getIntent());

        applySystemBarTheme(initialBg, false);

        // Single-source edge-to-edge + IME inset handling.
        // Zero out consumed inset types via Builder instead of returning WindowInsetsCompat.CONSUMED
        // to avoid breaking Chromium safe-area recalculations (crbug.com/461332423).
        View root = findViewById(android.R.id.content);
        if (root != null) {
            ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
                return new WindowInsetsCompat.Builder(windowInsets)
                    .setInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                        Insets.NONE
                    )
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                    .build();
            });
            ViewCompat.requestApplyInsets(root);
        }

        // Predictive back & modal-aware navigation:
        // Disabled at root with no modal open so native Android 14+ predictive back-to-home works.
        backCallback = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    fallbackSystemBack();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return typeof window.__finnaHandleBack==='function'?Boolean(window.__finnaHandleBack()):false;}catch(e){return false;}})()",
                    result -> {
                        if ("true".equals(result)) {
                            updateBackState();
                            return;
                        }
                        if (webView.canGoBack()) {
                            webView.goBack();
                            webView.post(MainActivity.this::updateBackState);
                            return;
                        }
                        modalOpen = false;
                        fallbackSystemBack();
                    }
                );
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);

        Bridge activeBridge = getBridge();
        if (activeBridge != null && activeBridge.getWebView() != null) {
            WebView webView = activeBridge.getWebView();
            webView.setBackgroundColor(initialBg);
            webView.addJavascriptInterface(new FinnaNativeBridge(), "FinnaNative");
            activeBridge.setWebViewClient(new FinnaWebViewClient(activeBridge));
            configureDownloadListener(webView);
            if (pendingDeepLinkRoute != null) {
                String routeToOpen = pendingDeepLinkRoute;
                pendingDeepLinkRoute = null;
                navigateToDeepLink(routeToOpen);
            }
            if (webView.getProgress() == 100) {
                markPageReady();
            }
            updateBackState();
        } else {
            markPageReady();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String route = extractDeepLinkRoute(intent);
        if (route != null) {
            navigateToDeepLink(route);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (awaitingNotificationSettingsReturn) {
            awaitingNotificationSettingsReturn = false;
            boolean enabled = FinnaReminderScheduler.hasNotificationPermission(this);
            dispatchNotificationPermissionEvent(enabled ? "granted" : "denied");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_POST_NOTIFICATIONS) {
            boolean granted = grantResults != null
                && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED
                && NotificationManagerCompat.from(this).areNotificationsEnabled();
            dispatchNotificationPermissionEvent(granted ? "granted" : "denied");
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        try {
            CookieManager.getInstance().flush();
        } catch (Exception e) {
            Log.w(TAG, "Unable to flush cookies on pause", e);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // Re-apply the learner's active Finna theme after Capacitor's SystemBars plugin
        // runs its configuration-change style reset.
        Window window = getWindow();
        if (window != null) {
            window.getDecorView().post(() -> applySystemBarTheme(currentBgColor, currentIsDark));
        }
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacks(splashTimeoutRunnable);
        super.onDestroy();
    }

    private void markPageReady() {
        if (!pageReady) {
            pageReady = true;
            mainHandler.removeCallbacks(splashTimeoutRunnable);
        }
    }

    private String extractDeepLinkRoute(Intent intent) {
        if (intent == null) {
            return null;
        }
        String raw = intent.getStringExtra(FinnaReminderScheduler.EXTRA_FINNA_ROUTE);
        return FinnaReminderScheduler.sanitizeRouteOrNull(raw);
    }

    private void navigateToDeepLink(String rawRoute) {
        final String safeRoute = FinnaReminderScheduler.sanitizeRouteOrNull(rawRoute);
        if (safeRoute == null) {
            return;
        }
        runOnUiThread(() -> {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView == null) {
                pendingDeepLinkRoute = safeRoute;
                return;
            }
            webView.loadUrl(APP_ORIGIN + safeRoute);
        });
    }

    private void requestNotificationPermissionInternal() {
        FinnaReminderScheduler.ensureNotificationChannel(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean permGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
            boolean enabled = NotificationManagerCompat.from(this).areNotificationsEnabled();
            if (permGranted && enabled) {
                dispatchNotificationPermissionEvent("granted");
                return;
            }
            if (permGranted) {
                openAppNotificationSettings();
                return;
            }
            boolean requestedBefore = FinnaReminderScheduler.hasRequestedNotificationPermission(this);
            boolean showRationale = ActivityCompat.shouldShowRequestPermissionRationale(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            );
            if (requestedBefore && !showRationale) {
                openAppNotificationSettings();
                dispatchNotificationPermissionEvent("denied");
                return;
            }
            FinnaReminderScheduler.markNotificationPermissionRequested(this);
            ActivityCompat.requestPermissions(
                this,
                new String[] { Manifest.permission.POST_NOTIFICATIONS },
                REQ_POST_NOTIFICATIONS
            );
            return;
        }

        if (NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            dispatchNotificationPermissionEvent("granted");
        } else {
            openAppNotificationSettings();
            dispatchNotificationPermissionEvent("denied");
        }
    }

    private void openAppNotificationSettings() {
        awaitingNotificationSettingsReturn = true;
        try {
            Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            try {
                Intent fallback = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", getPackageName(), null)
                );
                startActivity(fallback);
            } catch (ActivityNotFoundException ignored) {
                awaitingNotificationSettingsReturn = false;
            }
        }
    }

    private void dispatchNotificationPermissionEvent(final String status) {
        final String safeStatus = "granted".equals(status) ? "granted" : "denied";
        runOnUiThread(() -> {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView == null) {
                return;
            }
            String js = "(function(){try{window.dispatchEvent(new CustomEvent('finna-notification-permission',{detail:{status:'"
                + safeStatus
                + "'}}));}catch(e){}})();";
            webView.evaluateJavascript(js, null);
        });
    }

    private void updateBackState() {
        if (backCallback == null) {
            return;
        }
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        boolean canGoBack = webView != null && webView.canGoBack();
        backCallback.setEnabled(modalOpen || canGoBack);
    }

    private void fallbackSystemBack() {
        if (backCallback != null) {
            backCallback.setEnabled(false);
        }
        getOnBackPressedDispatcher().onBackPressed();
    }

    private void applySystemBarTheme(int color, boolean isDark) {
        currentBgColor = color;
        currentIsDark = isDark;

        Window window = getWindow();
        if (window != null) {
            View decor = window.getDecorView();
            decor.setBackgroundColor(color);
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
            if (controller != null) {
                controller.setAppearanceLightStatusBars(!isDark);
                controller.setAppearanceLightNavigationBars(!isDark);
            }
        }
        View root = findViewById(android.R.id.content);
        if (root != null) {
            root.setBackgroundColor(color);
        }
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.setBackgroundColor(color);
        }
    }

    private void configureDownloadListener(WebView webView) {
        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url == null) {
                return;
            }
            String lower = url.toLowerCase(Locale.US);
            if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
                return;
            }
            try {
                DownloadManager downloadManager = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (downloadManager == null) {
                    Toast.makeText(this, "Download service unavailable.", Toast.LENGTH_SHORT).show();
                    return;
                }
                String fileName = sanitizeFilename(URLUtil.guessFileName(url, contentDisposition, mimetype));
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                if (mimetype != null && !mimetype.trim().isEmpty()) {
                    request.setMimeType(mimetype);
                }
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null && !cookies.isEmpty()) {
                    request.addRequestHeader("Cookie", cookies);
                }
                if (userAgent != null && !userAgent.isEmpty()) {
                    request.addRequestHeader("User-Agent", userAgent);
                }
                request.setTitle(fileName);
                request.setDescription("Downloading from Finna");
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                } else {
                    request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, fileName);
                }
                downloadManager.enqueue(request);
                Toast.makeText(this, "Downloading " + fileName, Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Log.e(TAG, "Failed to enqueue download", e);
                Toast.makeText(this, "Couldn't start download.", Toast.LENGTH_SHORT).show();
            }
        });
    }

    private static String sanitizeFilename(String raw) {
        if (raw == null) {
            return "finna-download";
        }
        String cleaned = raw
            .replaceAll("[/\\\\:*?\"<>|\\r\\n\\t]+", "_")
            .replaceAll("^\\.+", "")
            .trim();
        if (cleaned.isEmpty()) {
            return "finna-download";
        }
        if (cleaned.length() > 120) {
            int dot = cleaned.lastIndexOf('.');
            if (dot > 0 && dot >= cleaned.length() - 12) {
                String ext = cleaned.substring(dot);
                cleaned = cleaned.substring(0, 120 - ext.length()) + ext;
            } else {
                cleaned = cleaned.substring(0, 120);
            }
        }
        return cleaned;
    }

    private final class FinnaWebViewClient extends BridgeWebViewClient {
        private final Bridge activeBridge;

        FinnaWebViewClient(Bridge bridge) {
            super(bridge);
            this.activeBridge = bridge;
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            super.onPageCommitVisible(view, url);
            markPageReady();
            maybeClearHistoryAfterRecovery(view, url);
            updateBackState();
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            markPageReady();
            maybeClearHistoryAfterRecovery(view, url);
            updateBackState();
            if (pendingDeepLinkRoute != null) {
                String routeToOpen = pendingDeepLinkRoute;
                pendingDeepLinkRoute = null;
                navigateToDeepLink(routeToOpen);
            }
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            super.doUpdateVisitedHistory(view, url, isReload);
            updateBackState();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request != null && request.isForMainFrame()) {
                if (isCancelledNavigationError(error)) {
                    return;
                }
                markPageReady();
                recoveredFromOffline = true;
                modalOpen = false;
                updateBackState();
                String errorUrl = activeBridge.getErrorUrl();
                if (errorUrl != null) {
                    super.onReceivedError(view, request, error);
                } else {
                    view.loadUrl(FALLBACK_OFFLINE_URL);
                }
                return;
            }
            super.onReceivedError(view, request, error);
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
            if (request != null && request.isForMainFrame()) {
                markPageReady();
                int statusCode = errorResponse != null ? errorResponse.getStatusCode() : 0;
                // Only show the offline shell on 5xx server failures; let 4xx pages render normally.
                if (statusCode >= 500) {
                    recoveredFromOffline = true;
                    modalOpen = false;
                    updateBackState();
                    String errorUrl = activeBridge.getErrorUrl();
                    if (errorUrl != null) {
                        super.onReceivedHttpError(view, request, errorResponse);
                    } else {
                        view.loadUrl(FALLBACK_OFFLINE_URL);
                    }
                }
                return;
            }
            super.onReceivedHttpError(view, request, errorResponse);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request != null ? request.getUrl() : null;
            if (url == null) {
                return false;
            }
            if (isInternalAppUrl(url)) {
                return super.shouldOverrideUrlLoading(view, request);
            }
            try {
                Intent openIntent = new Intent(Intent.ACTION_VIEW, url);
                startActivity(openIntent);
            } catch (ActivityNotFoundException | SecurityException e) {
                Log.w(TAG, "No activity found to handle external URL: " + url, e);
                runOnUiThread(() ->
                    Toast.makeText(MainActivity.this, "No app found to open this link.", Toast.LENGTH_SHORT).show()
                );
            }
            return true;
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            Log.e(
                TAG,
                "WebView render process gone (didCrash=" + (detail != null && detail.didCrash()) + "), recreating activity"
            );
            super.onRenderProcessGone(view, detail);
            recreate();
            return true;
        }

        private void maybeClearHistoryAfterRecovery(WebView view, String url) {
            if (recoveredFromOffline && url != null && url.startsWith(APP_ORIGIN)) {
                recoveredFromOffline = false;
                view.clearHistory();
            }
        }

        private boolean isCancelledNavigationError(WebResourceError error) {
            if (error == null) {
                return false;
            }
            CharSequence description = error.getDescription();
            if (description != null) {
                String text = description.toString();
                if (text.contains("ERR_ABORTED") || text.contains("ERR_CANCELLED")) {
                    return true;
                }
            }
            return false;
        }

        private boolean isInternalAppUrl(Uri url) {
            String scheme = url.getScheme();
            if ("data".equalsIgnoreCase(scheme) || "blob".equalsIgnoreCase(scheme)) {
                return true;
            }
            String host = url.getHost();
            if (host == null) {
                return false;
            }
            if ("https".equalsIgnoreCase(scheme) && APP_HOST.equalsIgnoreCase(host)) {
                return true;
            }
            return ("https".equalsIgnoreCase(scheme) || "capacitor".equalsIgnoreCase(scheme))
                && "localhost".equalsIgnoreCase(host);
        }
    }

    public final class FinnaNativeBridge {
        @JavascriptInterface
        public void setTheme(final String bgHex, final boolean isDark) {
            if (bgHex == null) {
                return;
            }
            final String trimmed = bgHex.trim();
            if (!HEX_COLOR_PATTERN.matcher(trimmed).matches()) {
                return;
            }
            final int parsedColor;
            try {
                parsedColor = Color.parseColor(trimmed);
            } catch (IllegalArgumentException e) {
                return;
            }
            runOnUiThread(() -> applySystemBarTheme(parsedColor, isDark));
        }

        @JavascriptInterface
        public void setModalOpen(final boolean open) {
            runOnUiThread(() -> {
                modalOpen = open;
                updateBackState();
            });
        }

        @JavascriptInterface
        public void printPage() {
            runOnUiThread(() -> {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    return;
                }
                PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) {
                    Toast.makeText(MainActivity.this, "Printing is not available on this device.", Toast.LENGTH_SHORT).show();
                    return;
                }
                printManager.print(
                    "Finna",
                    webView.createPrintDocumentAdapter("Finna"),
                    new PrintAttributes.Builder().build()
                );
            });
        }

        @JavascriptInterface
        public void saveBase64File(final String filename, final String mimeType, final String base64Data) {
            if (base64Data == null || base64Data.isEmpty()) {
                return;
            }
            final String safeName = sanitizeFilename(filename);
            final String safeMime = (mimeType != null && !mimeType.trim().isEmpty())
                ? mimeType.trim()
                : "application/octet-stream";

            final byte[] bytes;
            try {
                String payload = base64Data;
                int commaIdx = payload.indexOf(',');
                if (payload.startsWith("data:") && commaIdx >= 0) {
                    payload = payload.substring(commaIdx + 1);
                }
                bytes = Base64.decode(payload, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                Log.e(TAG, "Invalid base64 payload for " + safeName, e);
                runOnUiThread(() ->
                    Toast.makeText(MainActivity.this, "Couldn't save file.", Toast.LENGTH_SHORT).show()
                );
                return;
            }

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    saveViaMediaStore(safeName, safeMime, bytes);
                } else {
                    saveViaExternalFilesDir(safeName, bytes);
                }
                runOnUiThread(() ->
                    Toast.makeText(MainActivity.this, "Saved " + safeName, Toast.LENGTH_SHORT).show()
                );
            } catch (IOException e) {
                Log.e(TAG, "Failed saving base64 file " + safeName, e);
                runOnUiThread(() ->
                    Toast.makeText(MainActivity.this, "Couldn't save file.", Toast.LENGTH_SHORT).show()
                );
            }
        }

        private void saveViaMediaStore(String safeName, String safeMime, byte[] bytes) throws IOException {
            ContentResolver resolver = getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
            values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            values.put(MediaStore.Downloads.IS_PENDING, 1);

            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IOException("MediaStore returned null URI");
            }
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) {
                    throw new IOException("Unable to open output stream");
                }
                out.write(bytes);
                out.flush();
            } catch (IOException e) {
                resolver.delete(uri, null, null);
                throw e;
            }
            ContentValues readyValues = new ContentValues();
            readyValues.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(uri, readyValues, null, null);
        }

        private void saveViaExternalFilesDir(String safeName, byte[] bytes) throws IOException {
            File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (dir == null) {
                throw new IOException("External downloads directory unavailable");
            }
            if (!dir.exists() && !dir.mkdirs()) {
                throw new IOException("Unable to create downloads directory");
            }
            File target = new File(dir, safeName);
            try (FileOutputStream out = new FileOutputStream(target)) {
                out.write(bytes);
                out.flush();
            }
        }

        @JavascriptInterface
        public String getNotificationPermissionStatus() {
            return FinnaReminderScheduler.getNotificationPermissionStatus(MainActivity.this);
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(MainActivity.this::requestNotificationPermissionInternal);
        }

        @JavascriptInterface
        public String scheduleExamReminders(final String payloadJson) {
            return FinnaReminderScheduler.scheduleFromJson(MainActivity.this, payloadJson).toString();
        }

        @JavascriptInterface
        public String cancelExamReminders(final String examId) {
            return FinnaReminderScheduler.cancelForExam(MainActivity.this, examId).toString();
        }
    }
}
