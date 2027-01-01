package com.dukkan.rep;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Persistent foreground tracking service.
 * Runs ONLY between "ابدأ اليوم" and "أنهي اليوم" with a visible notification
 * to honor rep privacy and Android background location rules.
 */
public class TrackingForegroundService extends Service implements LocationListener {
    private static final String CHANNEL_ID = "dukkan_rep_tracking";
    private static final int NOTIF_ID = 4201;

    private LocationManager locationManager;
    private String apiUrl = "";
    private String deviceToken = "";
    private long intervalMs = 60000L;
    private long lastSentAt = 0L;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String u = intent.getStringExtra("apiUrl");
            String t = intent.getStringExtra("deviceToken");
            if (u != null) apiUrl = u.replaceAll("/+$", "");
            if (t != null) deviceToken = t;
            intervalMs = Math.max(30000L, intent.getIntExtra("intervalMs", 60000));
        }
        createNotificationChannel();
        Notification notif = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("يوم العمل نشط — تتبع الموقع مفعّل")
                .setContentText("يتوقف التتبع تلقائيًا فور الضغط على «أنهي اليوم»")
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIF_ID, notif);
        }
        startLocationUpdates();
        return START_REDELIVER_INTENT;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "تتبع موقع يوم العمل",
                    NotificationManager.IMPORTANCE_LOW
            );
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private void startLocationUpdates() {
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (locationManager == null) return;
        try {
            locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, intervalMs, 20f, this);
            locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, intervalMs, 50f, this);
        } catch (SecurityException ignored) {
        }
    }

    private boolean isMock(Location loc) {
        if (loc == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return loc.isMock();
        return loc.isFromMockProvider();
    }

    private int readBattery() {
        Intent status = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (status == null) return -1;
        int lvl = status.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = status.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
        return (lvl >= 0 && scale > 0) ? Math.round((lvl * 100f) / scale) : -1;
    }

    @Override
    public void onLocationChanged(Location loc) {
        long now = System.currentTimeMillis();
        if (now - lastSentAt < (intervalMs - 5000L) && !isMock(loc)) return;
        lastSentAt = now;
        if (apiUrl.isEmpty() || deviceToken.isEmpty()) return;

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(apiUrl + "/api/rep/location");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("x-rep-device-token", deviceToken);
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setDoOutput(true);

                SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                sdf.setTimeZone(TimeZone.getTimeZone("UTC"));

                JSONObject body = new JSONObject();
                body.put("lat", loc.getLatitude());
                body.put("lng", loc.getLongitude());
                if (loc.hasAccuracy()) body.put("accuracy", Math.round(loc.getAccuracy()));
                if (loc.hasSpeed()) body.put("speed", loc.getSpeed());
                body.put("isMock", isMock(loc));
                int bat = readBattery();
                if (bat >= 0) body.put("battery", bat);
                body.put("capturedAt", sdf.format(new Date(loc.getTime() > 0 ? loc.getTime() : now)));

                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onProviderEnabled(String provider) {}

    @Override
    public void onProviderDisabled(String provider) {}

    @Override
    public void onDestroy() {
        if (locationManager != null) {
            try { locationManager.removeUpdates(this); } catch (SecurityException ignored) {}
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
