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
import java.util.LinkedHashSet;
import java.util.Set;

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
        Set<String> out = new LinkedHashSet<>();
        String[] names = dir.list((d, n) -> n.endsWith(".js"));
        if (names != null) {
            out.addAll(Arrays.asList(names));
        }
        File[] children = dir.listFiles(File::isDirectory);
        if (children != null) {
            for (File child : children) {
                if (new File(child, "index.js").isFile()) {
                    out.add(child.getName() + "/index.js");
                }
            }
        }
        out.addAll(listBundledScripts());
        List<String> sorted = new ArrayList<>(out);
        java.util.Collections.sort(sorted);
        return sorted;
    }

    public List<String> listBundledScripts() {
        Set<String> scripts = new LinkedHashSet<>();
        addBundledScripts("scripts", scripts);
        List<String> sorted = new ArrayList<>(scripts);
        java.util.Collections.sort(sorted);
        return sorted;
    }

    public String read(String name) throws IOException {
        try {
            File script = scriptFile(name);
            if (script.isFile()) {
                try (InputStream in = new java.io.FileInputStream(script)) {
                    return new String(readAll(in), StandardCharsets.UTF_8);
                }
            }
        } catch (IOException ignored) {
            // Fall back to scripts bundled in the APK.
        }
        try (InputStream in = ctx.getAssets().open("scripts/" + name)) {
            return new String(readAll(in), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IOException("Script not found: " + name, e);
        }
    }

    public void save(String name, String content) throws IOException {
        try (FileOutputStream out = new FileOutputStream(new File(dir, sanitize(name)))) {
            out.write(content.getBytes(StandardCharsets.UTF_8));
        }
    }

    public boolean delete(String name) {
        try {
            return scriptFile(name).delete();
        } catch (IOException e) {
            return false;
        }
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
        return prefs().getString("settings_" + name, null);
    }

    public void setScriptSettings(String name, String settings) {
        prefs().edit().putString("settings_" + name, settings).apply();
    }

    public void setSelected(String name) {
        prefs().edit().putString(KEY_SELECTED, name).apply();
    }

    public String getSettingsPageUrl(String name) throws IOException {
        if (name.contains("/") || name.contains("\\")) {
            File script = scriptFile(name);
            if (script.isFile()) {
                File html = new File(script.getParentFile(), "index.html");
                if (!html.isFile()) {
                    String fileName = name.substring(name.lastIndexOf('/') + 1);
                    html = new File(script.getParentFile(),
                            fileName.substring(0, fileName.length() - 3) + ".html");
                }
                if (!html.isFile()) {
                    throw new IOException("Missing settings page: " + html.getName());
                }
                return android.net.Uri.fromFile(html).toString();
            }
            String assetPath = "scripts/" + name;
            String parent = assetPath.substring(0, assetPath.lastIndexOf('/'));
            String htmlName = assetPath.substring(assetPath.lastIndexOf('/') + 1,
                    assetPath.length() - 3) + ".html";
            String htmlPath = parent + "/index.html";
            if (!assetExists(htmlPath)) {
                htmlPath = parent + "/" + htmlName;
            }
            if (!assetExists(htmlPath)) {
                throw new IOException("Missing settings page: " + htmlName);
            }
            return "file:///android_asset/" + htmlPath;
        }
        if (!"index.js".equals(name)) {
            throw new IOException("No settings page for script");
        }
        return "file:///android_asset/scripts/index.html";
    }

    private File scriptFile(String name) throws IOException {
        if (name == null || name.isEmpty()) {
            throw new IOException("Invalid script name");
        }
        if (name.contains("/") || name.contains("\\")) {
            if (!name.matches("[^/\\\\]+/[^/\\\\]+\\.js")) {
                throw new IOException("Invalid script path");
            }
        } else if (!name.endsWith(".js")) {
            throw new IOException("Invalid script name");
        }
        File root = dir.getCanonicalFile();
        File script = new File(root, name).getCanonicalFile();
        if (!script.toPath().startsWith(root.toPath())) {
            throw new IOException("Invalid script path");
        }
        return script;
    }

    static String sanitize(String name) {
        String n = name.replaceAll("[^A-Za-z0-9._-]", "_");
        return n.endsWith(".js") ? n : n + ".js";
    }

    private void addBundledScripts(String assetDir, Set<String> out) {
        try {
            String[] entries = ctx.getAssets().list(assetDir);
            if (entries == null) {
                return;
            }
            for (String entry : entries) {
                String path = assetDir + "/" + entry;
                String[] children = ctx.getAssets().list(path);
                if (children == null || children.length == 0) {
                    if (!entry.endsWith(".js")) {
                        continue;
                    }
                    out.add(path.substring("scripts/".length()));
                } else {
                    addBundledScripts(path, out);
                }
            }
        } catch (IOException ignored) {
            // Ignore unavailable or non-directory asset paths.
        }
    }

    private boolean assetExists(String assetPath) {
        try (InputStream in = ctx.getAssets().open(assetPath)) {
            return true;
        } catch (IOException e) {
            return false;
        }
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