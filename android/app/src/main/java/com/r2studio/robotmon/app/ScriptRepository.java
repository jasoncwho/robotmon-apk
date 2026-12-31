package com.r2studio.robotmon.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Stores installed scripts in the app's private storage (files/scripts). Catalogue scripts are
 * extracted per version to files/scripts/&lt;Name&gt;-&lt;Version&gt;/ so older versions remain as backups.
 */
public final class ScriptRepository {
    public static final String CATALOGUE_URL =
            "https://jasoncwho.github.io/tsum/catalogue.json";

    private static final String PREFS = "robotmon";
    private static final String KEY_SELECTED = "selected_script";
    private static final String SETTINGS_PREFIX = "settings_";
    private static final String META_FILE = ".script.json";
    private static final String INDEX_JS = "index.js";

    private final Context ctx;
    private final File dir;

    public ScriptRepository(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.dir = new File(this.ctx.getFilesDir(), "scripts");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        seedBundledScripts();
    }

    /** One script from catalogue.json. */
    public static final class CatalogueEntry {
        public final String name;
        public final String version;
        public final String file;
        public final String hash;
        public final String message;

        CatalogueEntry(JSONObject o) {
            name = o.optString("Name");
            version = o.optString("Version");
            file = o.optString("File");
            hash = o.optString("Hash");
            message = o.optString("Message");
        }

        /** Installation folder, unique per script name and version. */
        public String folder() {
            return safe(name) + "-" + safe(version);
        }

        public String scriptName() {
            return folder() + "/" + INDEX_JS;
        }
    }

    private SharedPreferences prefs() {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void seedBundledScripts() {
        try {
            String[] names = ctx.getAssets().list("scripts");
            if (names != null) {
                for (String n : names) {
                    if (!n.endsWith(".js") || new File(dir, sanitize(n)).exists()) {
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
        List<String> out = new ArrayList<>();
        String[] names = dir.list((d, n) -> n.endsWith(".js"));
        if (names != null) {
            out.addAll(Arrays.asList(names));
        }
        File[] children = dir.listFiles(f -> f.isDirectory() && !f.getName().startsWith("."));
        if (children != null) {
            for (File child : children) {
                if (new File(child, INDEX_JS).isFile()) {
                    out.add(child.getName() + "/" + INDEX_JS);
                }
            }
        }
        Collections.sort(out);
        return out;
    }

    /** Human readable label, e.g. "Tsum Tsum v6.1", for an installed script name. */
    public String label(String name) {
        JSONObject meta = readMeta(name);
        if (meta == null) {
            return name;
        }
        return meta.optString("Name", name) + " v" + meta.optString("Version", "?");
    }

    /** Installed versions of a catalogue script, identified by its catalogue name. */
    public List<String> installedVersions(String catalogueName) {
        List<String> out = new ArrayList<>();
        for (String n : list()) {
            JSONObject meta = readMeta(n);
            if (meta != null && catalogueName.equals(meta.optString("Name"))) {
                out.add(meta.optString("Version"));
            }
        }
        return out;
    }

    public boolean isInstalled(CatalogueEntry e) {
        return new File(new File(dir, e.folder()), INDEX_JS).isFile();
    }

    public String read(String name) throws IOException {
        try (InputStream in = new FileInputStream(scriptFile(name))) {
            return new String(readAll(in), StandardCharsets.UTF_8);
        }
    }

    public void save(String name, String content) throws IOException {
        writeBytes(new File(dir, sanitize(name)), content.getBytes(StandardCharsets.UTF_8));
    }

    /** Deletes a script; for catalogue scripts only that version's folder is removed. */
    public boolean delete(String name) {
        try {
            File script = scriptFile(name);
            boolean ok;
            if (name.contains("/")) {
                deleteRecursive(script.getParentFile());
                ok = !script.getParentFile().exists();
            } else {
                ok = script.delete();
            }
            if (ok) {
                SharedPreferences.Editor ed = prefs().edit().remove(SETTINGS_PREFIX + name);
                if (name.equals(getSelected())) {
                    ed.remove(KEY_SELECTED);
                }
                ed.apply();
            }
            return ok;
        } catch (IOException e) {
            return false;
        }
    }

    /** Downloads and parses the catalogue (blocking; call off the main thread). */
    public List<CatalogueEntry> fetchCatalogue(String url) throws IOException {
        String json = new String(httpGet(url), StandardCharsets.UTF_8);
        try {
            JSONArray arr = new JSONObject(json).getJSONArray("Scripts");
            List<CatalogueEntry> out = new ArrayList<>();
            for (int i = 0; i < arr.length(); i++) {
                CatalogueEntry e = new CatalogueEntry(arr.getJSONObject(i));
                if (!e.name.isEmpty() && !e.file.isEmpty()) {
                    out.add(e);
                }
            }
            return out;
        } catch (JSONException e) {
            throw new IOException("Invalid catalogue: " + e.getMessage());
        }
    }

    /**
     * Downloads the script zip, verifies its SHA-256 and extracts it to its own version folder
     * (blocking; call off the main thread). Other installed versions are left untouched.
     *
     * @return the installed script name, e.g. "Tsum_Tsum-6.1/index.js"
     */
    public String install(CatalogueEntry e) throws IOException {
        byte[] zip = httpGet(e.file);
        if (!e.hash.isEmpty() && !e.hash.equalsIgnoreCase(sha256(zip))) {
            throw new IOException("Hash mismatch");
        }
        File target = new File(dir, e.folder());
        File tmp = new File(dir, "." + e.folder() + ".tmp");
        deleteRecursive(tmp);
        try {
            unzip(zip, tmp);
            File root = findIndexRoot(tmp, 2);
            if (root == null) {
                throw new IOException("index.js not found in zip");
            }
            JSONObject meta = new JSONObject();
            try {
                meta.put("Name", e.name).put("Version", e.version).put("Hash", e.hash);
            } catch (JSONException ex) {
                throw new IOException(ex.getMessage());
            }
            writeBytes(new File(root, META_FILE), meta.toString().getBytes(StandardCharsets.UTF_8));
            deleteRecursive(target);
            if (!root.renameTo(target)) {
                throw new IOException("Could not move script into place");
            }
        } finally {
            deleteRecursive(tmp);
        }
        String installed = e.scriptName();
        inheritSettings(e.name, installed);
        return installed;
    }

    /** Copies settings from the selected (or another) installed version of the same script. */
    private void inheritSettings(String catalogueName, String installed) {
        if (getScriptSettings(installed) != null) {
            return;
        }
        String selected = getSelected();
        List<String> candidates = new ArrayList<>();
        if (selected != null) {
            candidates.add(selected);
        }
        List<String> all = list();
        Collections.reverse(all);
        candidates.addAll(all);
        for (String c : candidates) {
            if (c.equals(installed)) {
                continue;
            }
            JSONObject meta = readMeta(c);
            String settings = getScriptSettings(c);
            if (meta != null && catalogueName.equals(meta.optString("Name")) && settings != null) {
                setScriptSettings(installed, settings);
                return;
            }
        }
    }

    public String getSelected() {
        return prefs().getString(KEY_SELECTED, null);
    }

    public void setSelected(String name) {
        prefs().edit().putString(KEY_SELECTED, name).apply();
    }

    public String getScriptSettings(String name) {
        return prefs().getString(SETTINGS_PREFIX + name, null);
    }

    public void setScriptSettings(String name, String settings) {
        prefs().edit().putString(SETTINGS_PREFIX + name, settings).apply();
    }

    public String getSettingsPageUrl(String name) throws IOException {
        if (name.contains("/") || name.contains("\\")) {
            File script = scriptFile(name);
            File html = new File(script.getParentFile(), "index.html");
            if (!html.isFile()) {
                throw new IOException("Missing settings page: " + html.getName());
            }
            return android.net.Uri.fromFile(html).toString();
        }
        if (!INDEX_JS.equals(name)) {
            throw new IOException("No settings page for script");
        }
        return "file:///android_asset/scripts/index.html";
    }

    private JSONObject readMeta(String name) {
        try {
            File script = scriptFile(name);
            if (!name.contains("/")) {
                return null;
            }
            File meta = new File(script.getParentFile(), META_FILE);
            if (!meta.isFile()) {
                return null;
            }
            try (InputStream in = new FileInputStream(meta)) {
                return new JSONObject(new String(readAll(in), StandardCharsets.UTF_8));
            }
        } catch (IOException | JSONException e) {
            return null;
        }
    }

    private File scriptFile(String name) throws IOException {
        if (name == null || name.isEmpty()) {
            throw new IOException("Invalid script name");
        }
        if (name.contains("/") || name.contains("\\")) {
            if (!name.matches("[^/\\\\]+/index\\.js")) {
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
        String n = safe(name);
        return n.endsWith(".js") ? n : n + ".js";
    }

    private static String safe(String s) {
        String n = s.trim().replaceAll("[^A-Za-z0-9._-]", "_");
        return n.isEmpty() || n.startsWith(".") ? "_" + n : n;
    }

    private static byte[] httpGet(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        c.setInstanceFollowRedirects(true);
        try {
            int code = c.getResponseCode();
            if (code / 100 != 2) {
                throw new IOException("HTTP " + code);
            }
            try (InputStream in = c.getInputStream()) {
                return readAll(in);
            }
        } finally {
            c.disconnect();
        }
    }

    static void unzip(byte[] data, File dest) throws IOException {
        if (!dest.mkdirs() && !dest.isDirectory()) {
            throw new IOException("Cannot create " + dest);
        }
        String root = dest.getCanonicalPath() + File.separator;
        try (ZipInputStream zin = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry ze;
            byte[] buf = new byte[8192];
            while ((ze = zin.getNextEntry()) != null) {
                File out = new File(dest, ze.getName());
                if (!out.getCanonicalPath().startsWith(root)) {
                    throw new IOException("Invalid zip entry: " + ze.getName());
                }
                if (ze.isDirectory()) {
                    //noinspection ResultOfMethodCallIgnored
                    out.mkdirs();
                    continue;
                }
                //noinspection ResultOfMethodCallIgnored
                out.getParentFile().mkdirs();
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    int n;
                    while ((n = zin.read(buf)) > 0) {
                        fos.write(buf, 0, n);
                    }
                }
            }
        }
    }

    /** Finds the folder holding index.js: the zip root or a nested top-level folder. */
    static File findIndexRoot(File d, int depth) {
        if (new File(d, INDEX_JS).isFile()) {
            return d;
        }
        if (depth <= 0) {
            return null;
        }
        File[] kids = d.listFiles(f -> f.isDirectory() && !f.getName().equals("__MACOSX"));
        if (kids != null) {
            Arrays.sort(kids);
            for (File k : kids) {
                File r = findIndexRoot(k, depth - 1);
                if (r != null) {
                    return r;
                }
            }
        }
        return null;
    }

    private static void deleteRecursive(File f) {
        File[] kids = f.listFiles();
        if (kids != null) {
            for (File k : kids) {
                deleteRecursive(k);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private static void writeBytes(File f, byte[] data) throws IOException {
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(data);
        }
    }

    private static String sha256(byte[] data) throws IOException {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(data);
            StringBuilder sb = new StringBuilder(d.length * 2);
            for (byte b : d) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e.getMessage());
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
