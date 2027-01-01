package com.dukkan.rep;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.journeyapps.barcodescanner.ScanOptions;

import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;

/**
 * Native Android bridge exposed as window.Capacitor.Plugins.DukkanNative
 * Provides:
 *  - GPS location with isMock (Fake GPS) detection
 *  - Foreground shift-only tracking service start/stop
 *  - Native Bluetooth Classic (SPP) ESC/POS thermal printer output
 *  - Device info + version/buildCode + battery level
 *  - Camera barcode / QR scanner (ZXing)
 *  - Shop server discovery on the local network
 */
@CapacitorPlugin(name = "DukkanNative")
public class DukkanNativePlugin extends Plugin {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    private static String isoNow(long ms) {
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date(ms));
    }

    private boolean isLocationMocked(Location loc) {
        if (loc == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return loc.isMock();
        }
        return loc.isFromMockProvider();
    }

    @PluginMethod
    public void getDeviceInfo(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("native", true);
        ret.put("platform", "android");
        ret.put("label", Build.MANUFACTURER + " " + Build.MODEL);
        ret.put("sdk", Build.VERSION.SDK_INT);
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            ret.put("appVersion", pi.versionName);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
            ret.put("buildCode", code);
        } catch (Exception e) {
            ret.put("appVersion", "1.0.0");
            ret.put("buildCode", 1);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getBatteryLevel(PluginCall call) {
        IntentFilter ifilter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
        Intent batteryStatus = getContext().registerReceiver(null, ifilter);
        int level = -1;
        if (batteryStatus != null) {
            int raw = batteryStatus.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = batteryStatus.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
            if (raw >= 0 && scale > 0) {
                level = Math.round((raw * 100f) / scale);
            }
        }
        JSObject ret = new JSObject();
        ret.put("level", level >= 0 ? level : null);
        call.resolve(ret);
    }

    @PluginMethod
    public void getLocation(PluginCall call) {
        Context ctx = getContext();
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
                && ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            if (getActivity() != null) {
                ActivityCompat.requestPermissions(getActivity(), new String[]{
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                }, 901);
            }
            call.reject("صلاحية الموقع غير ممنوحة بعد");
            return;
        }
        LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            call.reject("خدمة الموقع غير متاحة");
            return;
        }
        Location best = null;
        try {
            Location gps = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
            Location net = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
            if (gps != null && net != null) best = gps.getTime() >= net.getTime() ? gps : net;
            else best = gps != null ? gps : net;
        } catch (SecurityException se) {
            call.reject("صلاحية الموقع مرفوضة");
            return;
        }
        if (best == null) {
            call.reject("لم يتم التقاط إشارة GPS بعد");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("lat", best.getLatitude());
        ret.put("lng", best.getLongitude());
        ret.put("accuracy", best.hasAccuracy() ? best.getAccuracy() : null);
        ret.put("speed", best.hasSpeed() ? best.getSpeed() : null);
        ret.put("isMock", isLocationMocked(best));
        ret.put("capturedAt", isoNow(best.getTime() > 0 ? best.getTime() : System.currentTimeMillis()));
        call.resolve(ret);
    }

    @PluginMethod
    public void startTracking(PluginCall call) {
        String apiUrl = call.getString("apiUrl", "");
        String deviceToken = call.getString("deviceToken", "");
        int intervalMs = call.getInt("intervalMs", 60000);
        String shiftId = call.getString("shiftId", "");

        if (apiUrl == null || apiUrl.isEmpty() || deviceToken == null || deviceToken.isEmpty()) {
            call.reject("بيانات الاتصال بالتتبع غير مكتملة");
            return;
        }
        // Android 14 crashes the app if a location service starts without the permission.
        boolean hasLocation = granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION);
        boolean needsNotif = Build.VERSION.SDK_INT >= 33 && !granted("android.permission.POST_NOTIFICATIONS");
        if ((!hasLocation || needsNotif) && getActivity() != null) {
            ActivityCompat.requestPermissions(getActivity(), needsNotif
                    ? new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, "android.permission.POST_NOTIFICATIONS"}
                    : new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 903);
        }
        if (!hasLocation) {
            call.reject("صلاحية الموقع غير ممنوحة بعد");
            return;
        }
        Intent svc = new Intent(getContext(), TrackingForegroundService.class);
        svc.putExtra("apiUrl", apiUrl);
        svc.putExtra("deviceToken", deviceToken);
        svc.putExtra("intervalMs", Math.max(30000, intervalMs));
        svc.putExtra("shiftId", shiftId);
        ContextCompat.startForegroundService(getContext(), svc);

        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopTracking(PluginCall call) {
        Intent svc = new Intent(getContext(), TrackingForegroundService.class);
        getContext().stopService(svc);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void printEscPos(PluginCall call) {
        String b64 = call.getString("base64", "");
        String preferredName = call.getString("deviceName", "");
        if (b64 == null || b64.isEmpty()) {
            call.reject("بيانات الفاتورة فارغة");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            if (getActivity() != null) {
                ActivityCompat.requestPermissions(getActivity(), new String[]{
                        Manifest.permission.BLUETOOTH_CONNECT,
                        Manifest.permission.BLUETOOTH_SCAN
                }, 902);
            }
            call.reject("يلزم منح صلاحية البلوتوث أولًا");
            return;
        }
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null || !adapter.isEnabled()) {
            call.reject("البلوتوث مغلق على الجهاز");
            return;
        }
        new Thread(() -> {
            BluetoothSocket socket = null;
            try {
                Set<BluetoothDevice> bonded = adapter.getBondedDevices();
                BluetoothDevice target = null;
                for (BluetoothDevice d : bonded) {
                    String n = d.getName() != null ? d.getName() : "";
                    if (!preferredName.isEmpty() && n.equalsIgnoreCase(preferredName)) { target = d; break; }
                    if (target == null) target = d;
                    if (n.toLowerCase(Locale.US).contains("print") || n.toLowerCase(Locale.US).contains("pos") || n.toLowerCase(Locale.US).contains("mtp")) {
                        target = d;
                        break;
                    }
                }
                if (target == null) {
                    call.reject("لا توجد طابعة بلوتوث مقترنة بهذا الموبايل");
                    return;
                }
                byte[] data = Base64.decode(b64, Base64.DEFAULT);
                socket = target.createRfcommSocketToServiceRecord(SPP_UUID);
                socket.connect();
                OutputStream os = socket.getOutputStream();
                os.write(data);
                os.flush();
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("device", target.getName());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("فشلت الطباعة عبر البلوتوث: " + e.getMessage());
            } finally {
                if (socket != null) {
                    try { socket.close(); } catch (Exception ignored) {}
                }
            }
        }).start();
    }

    @PluginMethod
    public void scanBarcode(PluginCall call) {
        ScanOptions options = new ScanOptions();
        options.setOrientationLocked(false);
        options.setPrompt("وجّه الكاميرا نحو الباركود أو رمز QR");
        startActivityForResult(call, options.createScanIntent(getContext()), "onScanResult");
    }

    @ActivityCallback
    private void onScanResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        String value = data != null ? data.getStringExtra("SCAN_RESULT") : null;
        JSObject ret = new JSObject();
        ret.put("value", value != null ? value : "");
        call.resolve(ret);
    }

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Finds the Dukkan server on the current Wi-Fi: the hotspot owner first, then the whole subnet. */
    @PluginMethod
    public void findServer(PluginCall call) {
        final int port = call.getInt("port", 3000);
        new Thread(() -> {
            JSObject ret = new JSObject();
            ret.put("url", ServerFinder.find(port));
            call.resolve(ret);
        }).start();
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }
}
