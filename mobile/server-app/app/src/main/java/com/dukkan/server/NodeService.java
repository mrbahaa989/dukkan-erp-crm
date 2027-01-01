package com.dukkan.server;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

public class NodeService extends Service {
    static final String STOP = "com.dukkan.server.STOP";
    private static boolean started;

    static {
        System.loadLibrary("node");
        System.loadLibrary("dukkanserver");
    }

    private static native int startNode(String[] arguments);

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            stopForeground(true);
            stopSelf();
            // Writes are saved within 200 ms, so ending the process is safe.
            android.os.Process.killProcess(android.os.Process.myPid());
            return START_NOT_STICKY;
        }
        showNotification();
        if (!started) {
            started = true;
            keepAwake();
            new Thread(null, this::runServer, "node", 8 * 1024 * 1024).start();
        }
        return START_STICKY;
    }

    private void runServer() {
        try {
            File home = getFilesDir();
            File app = new File(home, "app");
            unpack(app);
            startNode(new String[]{"node", new File(app, "boot.mjs").getAbsolutePath(), home.getAbsolutePath()});
        } catch (Exception e) {
            Log.e("DukkanServer", "server failed", e);
        }
    }

    /** Copies the packed server out of the APK after an install or update. Data is kept elsewhere. */
    private void unpack(File app) throws Exception {
        PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
        File marker = new File(app, ".installed-" + info.lastUpdateTime);
        if (marker.exists()) return;
        delete(app);
        copy(getAssets(), "dukkan", app);
        if (!marker.createNewFile()) throw new IOException("cannot mark install");
    }

    private static void delete(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) delete(child);
        if (file.exists() && !file.delete()) Log.w("DukkanServer", "cannot delete " + file);
    }

    private static void copy(AssetManager assets, String from, File to) throws IOException {
        String[] children = assets.list(from);
        if (children != null && children.length > 0) {
            if (!to.isDirectory() && !to.mkdirs()) throw new IOException("cannot create " + to);
            for (String child : children) copy(assets, from + "/" + child, new File(to, child));
            return;
        }
        try (InputStream in = assets.open(from); OutputStream out = new FileOutputStream(to)) {
            byte[] buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
        }
    }

    private void keepAwake() {
        PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
        power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dukkan:server").acquire();
        WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "dukkan:server").acquire();
    }

    private void showNotification() {
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(new NotificationChannel("server", "سيرفر دكان", NotificationManager.IMPORTANCE_LOW));
            builder = new Notification.Builder(this, "server");
        } else {
            builder = new Notification.Builder(this);
        }
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        startForeground(1, builder
                .setContentTitle("سيرفر دكان شغال")
                .setContentText("المناديب يقدروا يتصلوا بالموبايل ده")
                .setSmallIcon(android.R.drawable.ic_menu_upload)
                .setContentIntent(open)
                .setOngoing(true)
                .build());
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
