package com.r2studio.robotmon.service;

import android.os.Looper;

import com.r2studio.robotmon.core.mobile.Mobile;

/** Runs inside the shell/root-privileged process; hosts the Go core. */
public final class ServiceMain {
    public static final int DEFAULT_PORT = 8081;

    private ServiceMain() {}

    @SuppressWarnings("deprecation") // Looper.prepareMainLooper is required outside a normal app process
    public static void main(String[] args) {
        String host = "127.0.0.1";
        int port = DEFAULT_PORT;
        String storage = "/sdcard/Robotmon";
        for (int i = 0; i + 1 < args.length; i += 2) {
            switch (args[i]) {
                case "--host": host = args[i + 1]; break;
                case "--port": port = Integer.parseInt(args[i + 1]); break;
                case "--storage": storage = args[i + 1]; break;
                default: break;
            }
        }
        if (Looper.getMainLooper() == null) {
            Looper.prepareMainLooper();
        }
        ServiceBridge bridge = new ServiceBridge();
        Runtime.getRuntime().addShutdownHook(new Thread(bridge::release));
        Mobile.setBridge(bridge);
        bridge.log("I", "Robotmon service " + Mobile.version() + " starting, uid=" + android.os.Process.myUid());
        int exitCode = 0;
        try {
            Mobile.start(host + ":" + port, storage);
        } catch (Exception e) {
            bridge.log("E", "service stopped: " + e.getMessage());
            exitCode = 1;
        }
        bridge.release();
        System.exit(exitCode);
    }
}