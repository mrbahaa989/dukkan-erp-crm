package com.dukkan.rep;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Probes /health on every address of the private Wi-Fi subnet. */
final class ServerFinder {
    private ServerFinder() {}

    static String find(int port) {
        Set<String> hosts = new LinkedHashSet<>();
        try {
            for (NetworkInterface nic : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nic.isUp() || !(nic.getName().startsWith("wlan") || nic.getName().startsWith("ap") || nic.getName().startsWith("swlan"))) continue;
                for (InetAddress address : Collections.list(nic.getInetAddresses())) {
                    if (!(address instanceof Inet4Address) || !address.isSiteLocalAddress()) continue;
                    String ip = address.getHostAddress();
                    String prefix = ip.substring(0, ip.lastIndexOf('.') + 1);
                    hosts.add(prefix + "1");
                    for (int i = 2; i < 255; i++) hosts.add(prefix + i);
                }
            }
        } catch (Exception ignored) {
            return "";
        }
        if (hosts.isEmpty()) return "";
        ExecutorService pool = Executors.newFixedThreadPool(48);
        ExecutorCompletionService<String> results = new ExecutorCompletionService<>(pool);
        for (String host : hosts) results.submit(() -> probe("http://" + host + ":" + port));
        try {
            for (int i = 0; i < hosts.size(); i++) {
                String found = results.take().get();
                if (!found.isEmpty()) return found;
            }
        } catch (Exception ignored) {
            return "";
        } finally {
            pool.shutdownNow();
        }
        return "";
    }

    private static String probe(String base) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(base + "/health").openConnection();
            conn.setConnectTimeout(700);
            conn.setReadTimeout(1500);
            if (conn.getResponseCode() != 200) return "";
            BufferedReader in = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
            String line = in.readLine();
            return line != null && line.contains("\"ok\":true") && line.contains("\"storage\"") ? base : "";
        } catch (Exception e) {
            return "";
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
