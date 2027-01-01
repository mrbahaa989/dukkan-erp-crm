package com.dukkan.server;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** One button: opening the app starts the server, the button opens the system in the browser. */
public class MainActivity extends Activity {
    private static final String LOCAL = "http://127.0.0.1:3000";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView status;
    private Button open;
    private boolean visible;
    private int failures;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setGravity(Gravity.CENTER);
        layout.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        int pad = (int) (24 * getResources().getDisplayMetrics().density);
        layout.setPadding(pad, pad, pad, pad);

        status = new TextView(this);
        status.setTextSize(18);
        status.setGravity(Gravity.CENTER);
        status.setPadding(0, 0, 0, pad);
        layout.addView(status);

        open = button(layout, "افتح النظام", v -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(LOCAL))));
        button(layout, "شغّل نقطة الاتصال (Hotspot)", v -> openSettings(Settings.ACTION_WIRELESS_SETTINGS));
        button(layout, "إيقاف السيرفر", v -> {
            startService(new Intent(this, NodeService.class).setAction(NodeService.STOP));
            finish();
        });

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(layout);
        setContentView(scroll);

        if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
        Intent service = new Intent(this, NodeService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(service);
        else startService(service);
        askToIgnoreBatteryLimits();
    }

    private Button button(LinearLayout layout, String text, View.OnClickListener action) {
        Button button = new Button(this);
        button.setText(text);
        button.setTextSize(18);
        button.setOnClickListener(action);
        layout.addView(button, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        return button;
    }

    private void openSettings(String action) {
        try {
            startActivity(new Intent(action));
        } catch (Exception ignored) {
            startActivity(new Intent(Settings.ACTION_SETTINGS));
        }
    }

    private void askToIgnoreBatteryLimits() {
        PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
        if (power.isIgnoringBatteryOptimizations(getPackageName())) return;
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
        } catch (Exception ignored) {
            // Some phones have no such screen.
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        check();
    }

    @Override
    protected void onPause() {
        visible = false;
        handler.removeCallbacksAndMessages(null);
        super.onPause();
    }

    private void check() {
        new Thread(() -> {
            boolean up = false;
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(LOCAL + "/health").openConnection();
                conn.setConnectTimeout(1000);
                conn.setReadTimeout(1000);
                up = conn.getResponseCode() == 200;
                conn.disconnect();
            } catch (Exception ignored) {
                // Still starting.
            }
            final boolean running = up;
            runOnUiThread(() -> {
                if (!visible) return;
                failures = running ? 0 : failures + 1;
                open.setEnabled(running);
                status.setText(running ? "السيرفر شغال ✅\nشغّل الـ Hotspot وخلي المناديب يتصلوا بيه"
                        : failures < 15 ? "جاري تشغيل السيرفر..." : "السيرفر مشتغلش:\n" + logTail());
                handler.removeCallbacksAndMessages(null);
                handler.postDelayed(this::check, 2000);
            });
        }).start();
    }

    private String logTail() {
        try (RandomAccessFile file = new RandomAccessFile(new File(getFilesDir(), "server.log"), "r")) {
            byte[] bytes = new byte[(int) Math.min(1500, file.length())];
            file.seek(file.length() - bytes.length);
            file.readFully(bytes);
            return new String(bytes, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return e.getMessage();
        }
    }
}
