package com.r2studio.robotmon.app;

import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import com.r2studio.robotmon.R;

import org.json.JSONException;
import org.json.JSONObject;

import java.lang.ref.WeakReference;

public final class ScriptSettingsActivity extends AppCompatActivity {
    public interface SaveCallback {
        void onSaved(boolean success);
    }

    private static WeakReference<ScriptSettingsActivity> activeActivity = new WeakReference<>(null);

    private ScriptRepository repository;
    private WebView webView;
    private String selectedScript;
    private boolean pageReady;
    private boolean saveRequested;
    private SaveCallback pendingSaveCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        repository = new ScriptRepository(this);
        selectedScript = repository.getSelected();
        if (selectedScript == null) {
            finish();
            return;
        }

        final String settingsPage;
        try {
            settingsPage = repository.getSettingsPageUrl(selectedScript);
        } catch (java.io.IOException e) {
            Toast.makeText(this, e.getMessage(), Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        setContentView(R.layout.activity_script_settings);
        Button back = findViewById(R.id.settings_back);
        back.setOnClickListener(v -> finish());
        webView = findViewById(R.id.settings_webview);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageReady = true;
                if (saveRequested) {
                    saveRequested = false;
                    saveSettingsFromPage();
                }
            }
        });
        webView.addJavascriptInterface(new SettingsBridge(), "RobotmonSettings");
        webView.addJavascriptInterface(new LegacySettingsBridge(), "JavaScriptInterface");
        webView.loadUrl(settingsPage);
    }

    @Override
    protected void onResume() {
        super.onResume();
        activeActivity = new WeakReference<>(this);
    }

    @Override
    protected void onPause() {
        if (activeActivity.get() == this) {
            activeActivity.clear();
        }
        super.onPause();
    }

    public static boolean saveAndCloseIfOpen() {
        return saveAndCloseIfOpen(null);
    }

    public static boolean saveAndCloseIfOpen(SaveCallback callback) {
        ScriptSettingsActivity activity = activeActivity.get();
        if (activity == null) {
            return false;
        }
        activity.requestSave(callback);
        return true;
    }

    private void requestSave(SaveCallback callback) {
        pendingSaveCallback = callback;
        if (!pageReady) {
            saveRequested = true;
            return;
        }
        saveSettingsFromPage();
    }

    private void saveSettingsFromPage() {
        webView.evaluateJavascript("(function(){try{" +
                "var command=genStartCommand(settings);" +
                "RobotmonSettings.saveSettings(command.substring(6, command.length - 2));" +
                "}catch(e){RobotmonSettings.saveFailed(String(e));}})();", null);
    }

    private final class SettingsBridge {
        @JavascriptInterface
        public void saveSettings(String json) {
            try {
                new JSONObject(json);
            } catch (JSONException e) {
                runOnUiThread(() -> {
                    Toast.makeText(ScriptSettingsActivity.this,
                            R.string.settings_save_failed, Toast.LENGTH_LONG).show();
                    completePendingSave(false);
                });
                return;
            }
            repository.setScriptSettings(selectedScript, json);
            runOnUiThread(() -> {
                Toast.makeText(ScriptSettingsActivity.this, R.string.settings_saved, Toast.LENGTH_SHORT).show();
                finish();
                completePendingSave(true);
            });
        }

        @JavascriptInterface
        public void saveFailed(String error) {
            runOnUiThread(() -> {
                Toast.makeText(ScriptSettingsActivity.this,
                        getString(R.string.settings_save_failed) + ": " + error, Toast.LENGTH_LONG).show();
                completePendingSave(false);
            });
        }
    }

    private void completePendingSave(boolean success) {
        SaveCallback callback = pendingSaveCallback;
        pendingSaveCallback = null;
        if (callback != null) {
            callback.onSaved(success);
        }
    }

    private static final class LegacySettingsBridge {
        @JavascriptInterface
        public void showMenu() {}

        @JavascriptInterface
        public void hideMenu() {}
    }
}