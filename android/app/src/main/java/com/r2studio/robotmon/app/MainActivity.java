package com.r2studio.robotmon.app;

import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.widget.Button;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;

import com.r2studio.robotmon.R;
import com.r2studio.robotmon.grpc.LogMessage;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** Robotmon APP (process 1): service status, launch helpers, script store entry. */
public class MainActivity extends AppCompatActivity {
    static final String ACTION_HIDE_MAIN = "com.r2studio.robotmon.app.ACTION_HIDE_MAIN";
    private static final int ROOT_START_PRECHECK_ATTEMPTS = 3;
    private static final int ROOT_START_CHECK_ATTEMPTS = 10;
    private static final long ROOT_START_RECENT_HEALTH_MS = 10_000;

    private TextView status;
    private TextView logView;
    private ScrollView logScroll;
    private Button rootStartButton;
    private Runnable cancelLogs;
    private boolean connected;
    private boolean rootStartPending;
    private boolean hideReceiverRegistered;
    private long lastSuccessfulPingAt;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final BroadcastReceiver hideReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            moveTaskToBack(true);
        }
    };
    private final Runnable poll = new Runnable() {
        @Override public void run() {
            refreshStatus();
            handler.postDelayed(this, 3000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        status = findViewById(R.id.status);
        logView = findViewById(R.id.log);
        logScroll = findViewById(R.id.log_scroll);
        TextView command = findViewById(R.id.adb_command);
        command.setText(ServiceLauncher.adbCommand(this));

        Button copy = findViewById(R.id.btn_copy);
        copy.setOnClickListener(v -> {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            cm.setPrimaryClip(ClipData.newPlainText("adb", ServiceLauncher.adbCommand(this)));
            Toast.makeText(this, R.string.copied, Toast.LENGTH_SHORT).show();
        });
        rootStartButton = findViewById(R.id.btn_root);
        rootStartButton.setOnClickListener(v -> startServiceWithRoot());
        findViewById(R.id.btn_store).setOnClickListener(v -> startActivity(new Intent(this, ScriptStoreActivity.class)));
        findViewById(R.id.btn_store_local).setOnClickListener(v -> showLocalScriptStore());
        findViewById(R.id.btn_floating).setOnClickListener(v -> showFloating());
        findViewById(R.id.btn_stop_service).setOnClickListener(v -> RobotmonClient.get().shutdown((r, e) ->
                refreshStatus()));
    }

    @Override
    protected void onResume() {
        super.onResume();
        IntentFilter filter = new IntentFilter(ACTION_HIDE_MAIN);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(hideReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(hideReceiver, filter);
        }
        hideReceiverRegistered = true;
        handler.post(poll);
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(poll);
        if (hideReceiverRegistered) {
            unregisterReceiver(hideReceiver);
            hideReceiverRegistered = false;
        }
    }

    @Override
    protected void onDestroy() {
        stopLogs();
        super.onDestroy();
    }

    private void refreshStatus() {
        RobotmonClient.get().ping((r, e) -> {
            if (e != null) {
                connected = false;
                stopLogs();
                status.setText(getString(R.string.status_offline));
                return;
            }
            lastSuccessfulPingAt = SystemClock.elapsedRealtime();
            status.setText(getString(R.string.status_online, r.getVersion(), r.getPid(), r.getScreenWidth(),
                    r.getScreenHeight(), r.getScriptRunning() ? getString(R.string.running) : getString(R.string.idle)));
            if (!connected) {
                connected = true;
                startLogs();
            }
        });
    }

    private void startServiceWithRoot() {
        if (rootStartPending) {
            return;
        }
        rootStartPending = true;
        rootStartButton.setEnabled(false);
        checkServiceBeforeRootStart(0);
    }

    private void checkServiceBeforeRootStart(int attempt) {
        RobotmonClient.get().ping((response, error) -> {
            if (error == null && response != null) {
                Toast.makeText(this, getString(R.string.service_already_running, response.getPid()),
                        Toast.LENGTH_LONG).show();
                finishRootStart();
                refreshStatus();
                return;
            }
            if (attempt + 1 >= ROOT_START_PRECHECK_ATTEMPTS) {
                if (lastSuccessfulPingAt > 0
                        && SystemClock.elapsedRealtime() - lastSuccessfulPingAt < ROOT_START_RECENT_HEALTH_MS) {
                    Toast.makeText(this, R.string.service_recently_online, Toast.LENGTH_LONG).show();
                    finishRootStart();
                    refreshStatus();
                    return;
                }
                launchServiceWithRoot();
            } else {
                handler.postDelayed(() -> checkServiceBeforeRootStart(attempt + 1), 500);
            }
        });
    }

    private void launchServiceWithRoot() {
        new Thread(() -> {
            String startError = ServiceLauncher.startWithRoot(this);
            runOnUiThread(() -> {
                if (startError != null) {
                    Toast.makeText(this, startError, Toast.LENGTH_LONG).show();
                    finishRootStart();
                    refreshStatus();
                    return;
                }
                checkRootServiceStarted(0);
            });
        }).start();
    }

    private void checkRootServiceStarted(int attempt) {
        RobotmonClient.get().ping((response, error) -> {
            if (error == null && response != null) {
                Toast.makeText(this, R.string.root_started, Toast.LENGTH_LONG).show();
                finishRootStart();
                refreshStatus();
            } else if (attempt + 1 >= ROOT_START_CHECK_ATTEMPTS) {
                Toast.makeText(this, R.string.root_start_timeout, Toast.LENGTH_LONG).show();
                finishRootStart();
                refreshStatus();
            } else {
                handler.postDelayed(() -> checkRootServiceStarted(attempt + 1), 500);
            }
        });
    }

    private void finishRootStart() {
        rootStartPending = false;
        rootStartButton.setEnabled(true);
    }

    private void startLogs() {
        stopLogs();
        SimpleDateFormat fmt = new SimpleDateFormat("HH:mm:ss", Locale.US);
        cancelLogs = RobotmonClient.get().streamLogs((LogMessage m) -> {
            logView.append(fmt.format(new Date(m.getTimestampMs())) + " " + m.getLevel() + " " + m.getMessage() + "\n");
            if (logView.getLineCount() > 500) {
                CharSequence t = logView.getText();
                logView.setText(t.subSequence(t.length() / 2, t.length()));
            }
            logScroll.post(() -> logScroll.fullScroll(ScrollView.FOCUS_DOWN));
        });
    }

    private void stopLogs() {
        if (cancelLogs != null) {
            cancelLogs.run();
            cancelLogs = null;
        }
    }

    private void showFloating() {
        if (!Settings.canDrawOverlays(this)) {
            startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
            Toast.makeText(this, R.string.need_overlay, Toast.LENGTH_LONG).show();
            return;
        }
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
        }
        startForegroundService(new Intent(this, FloatingControllerService.class));
        moveTaskToBack(true);
    }

    private void showLocalScriptStore() {
        ScriptRepository repository = new ScriptRepository(this);
        List<String> scripts = repository.listBundledScripts();
        if (scripts.isEmpty()) {
            Toast.makeText(this, R.string.no_local_scripts, Toast.LENGTH_SHORT).show();
            return;
        }
        String[] names = scripts.toArray(new String[0]);
        new AlertDialog.Builder(this)
                .setTitle(R.string.local_script_store)
                .setItems(names, (dialog, which) -> {
                    repository.setSelected(names[which]);
                    Toast.makeText(this, R.string.script_activated, Toast.LENGTH_SHORT).show();
                    showFloating();
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }
}