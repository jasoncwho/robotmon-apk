package com.r2studio.robotmon.app;

import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Environment;
import android.content.SharedPreferences;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Stores installed scripts (*.js) in Download/Robotmon/scripts. */
public final class ScriptRepository {
    private static final String PREFS = "robotmon";
    private static final String KEY_SELECTED = "selected_script";

    private final Context ctx;
    private final File dir;

    public ScriptRepository(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                "Robotmon/scripts");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        seedBundledScripts();
    }

    public static boolean hasStorageAccess(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return context.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED
                    && context.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    private SharedPreferences prefs() {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void seedBundledScripts() {
        try {
            String[] names = ctx.getAssets().list("scripts");
            if (names != null) {
                for (String n : names) {
                    if (!n.endsWith(".js")) {
                        continue;
                    }
                    if (new File(dir, sanitize(n)).exists()) {
                        continue;
                    }
                    try (InputStream in = ctx.getAssets().open("scripts/" + n)) {
                        save(n, new String(readAll(in), StandardCharsets.UTF_8));
                    }
                }
            }
        } catch (IOException ignored) {
            // no bundled scripts
        }
    }

    public List<String> list() {
        String[] names = dir.list((d, n) -> n.endsWith(".js"));
        List<String> out = new ArrayList<>(names == null ? Arrays.<String>asList() : Arrays.asList(names));
        java.util.Collections.sort(out);
        return out;
    }

    public String read(String name) throws IOException {
        try (InputStream in = new java.io.FileInputStream(new File(dir, name))) {
            return new String(readAll(in), StandardCharsets.UTF_8);
        }
    }

    public void save(String name, String content) throws IOException {
        try (FileOutputStream out = new FileOutputStream(new File(dir, sanitize(name)))) {
            out.write(content.getBytes(StandardCharsets.UTF_8));
        }
    }

    public boolean delete(String name) {
        return new File(dir, name).delete();
    }

    /** Downloads a script (blocking; call off the main thread). */
    public String download(String url, String name) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        try {
            if (c.getResponseCode() / 100 != 2) {
                throw new IOException("HTTP " + c.getResponseCode());
            }
            String content;
            try (InputStream in = c.getInputStream()) {
                content = new String(readAll(in), StandardCharsets.UTF_8);
            }
            String fileName = sanitize(name);
            save(fileName, content);
            return fileName;
        } finally {
            c.disconnect();
        }
    }

    public String getSelected() {
        return prefs().getString(KEY_SELECTED, null);
    }

    public String getScriptSettings(String name) {
        return prefs().getString("settings_" + sanitize(name), null);
    }

    public void setScriptSettings(String name, String settings) {
        prefs().edit().putString("settings_" + sanitize(name), settings).apply();
    }

    public void setSelected(String name) {
        prefs().edit().putString(KEY_SELECTED, name).apply();
    }

    static String sanitize(String name) {
        String n = name.replaceAll("[^A-Za-z0-9._-]", "_");
        return n.endsWith(".js") ? n : n + ".js";
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) {
            bos.write(buf, 0, n);
        }
        return bos.toByteArray();
    }
}