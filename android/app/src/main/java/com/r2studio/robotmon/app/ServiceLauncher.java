package com.r2studio.robotmon.app;

import android.content.Context;

import java.io.BufferedReader;
import java.io.InputStreamReader;

/** Builds the commands that start the privileged Robotmon Service process. */
public final class ServiceLauncher {
    public static final int PORT = 8081;
    private static final String MAIN = "com.r2studio.robotmon.service.Main";
    private static final String LOG = "/data/local/tmp/robotmon-service.log";

    private ServiceLauncher() {}

    /** Command to run from a PC with adb. */
    public static String adbCommand(Context ctx) {
        return "adb shell \"CLASSPATH=\\$(pm path " + ctx.getPackageName()
                + " | head -n1 | cut -d: -f2) nohup app_process /system/bin " + MAIN
                + " --port " + PORT + " >> " + LOG + " 2>&1 </dev/null &\"";
    }

    /** Shell command (for su / on-device shell) using the known APK path. */
    public static String shellCommand(Context ctx) {
        return "CLASSPATH=" + ctx.getApplicationInfo().sourceDir
                + " nohup app_process /system/bin " + MAIN + " --port " + PORT
                + " >> " + LOG + " 2>&1 </dev/null &";
    }

    /** Starts the service with root. Returns null on success or an error message. */
    public static String startWithRoot(Context ctx) {
        try {
            Process p = new ProcessBuilder("su", "-c", shellCommand(ctx)).redirectErrorStream(true).start();
            StringBuilder out = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                String line;
                while ((line = r.readLine()) != null) {
                    out.append(line).append('\n');
                }
            }
            int code = p.waitFor();
            return code == 0 ? null : "su exited with " + code + ": " + out;
        } catch (Exception e) {
            return "Root not available: " + e.getMessage();
        }
    }
}