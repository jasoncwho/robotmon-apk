package com.r2studio.robotmon.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.widget.Button;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import com.r2studio.robotmon.R;
import com.r2studio.robotmon.grpc.LogMessage;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Robotmon APP (process 1): service status, launch helpers, script store entry. */
public class MainActivity extends AppCompatActivity {
    private TextView status;
    private TextView logView;
    private ScrollView logScroll;
    private Runnable cancelLogs;
    private boolean connected;
    private final Handler handler = new Handler(Looper.getMainLooper());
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
        findViewById(R.id.btn_root).setOnClickListener(v -> new Thread(() -> {
            String err = ServiceLauncher.startWithRoot(this);
            runOnUiThread(() -> {
                Toast.makeText(this, err == null ? getString(R.string.root_started) : err, Toast.LENGTH_LONG).show();
                handler.postDelayed(this::refreshStatus, 1500);
            });
        }).start());
        findViewById(R.id.btn_store).setOnClickListener(v -> startActivity(new Intent(this, ScriptStoreActivity.class)));
        findViewById(R.id.btn_floating).setOnClickListener(v -> showFloating());
        findViewById(R.id.btn_stop_service).setOnClickListener(v -> RobotmonClient.get().shutdown((r, e) ->
                refreshStatus()));
    }

    @Override
    protected void onResume() {
        super.onResume();
        handler.post(poll);
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(poll);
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
            status.setText(getString(R.string.status_online, r.getVersion(), r.getPid(), r.getScreenWidth(),
                    r.getScreenHeight(), r.getScriptRunning() ? getString(R.string.running) : getString(R.string.idle)));
            if (!connected) {
                connected = true;
                startLogs();
            }
        });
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
}