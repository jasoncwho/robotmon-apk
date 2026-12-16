package com.r2studio.robotmon.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.IBinder;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.ScrollView;
import android.widget.TextView;

import com.r2studio.robotmon.R;

/** Script Controller floating window: start/stop the selected script. */
public class FloatingControllerService extends Service {
    private static final String CHANNEL = "controller";

    private WindowManager wm;
    private View root;
    private TextView status;
    private ScrollView logScroll;
    private Runnable cancelLogs;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        startInForeground();
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        addOverlay();
        subscribeLogs();
    }

    private void subscribeLogs() {
        if (cancelLogs != null) {
            cancelLogs.run();
        }
        cancelLogs = RobotmonClient.get().streamLogs(m -> appendLog(m.getMessage()));
    }

    private void appendLog(String message) {
        if (status == null) {
            return;
        }
        String text = status.getText().length() == 0 ? message : status.getText() + "\n" + message;
        String[] lines = text.split("\\n");
        if (lines.length > 2) {
            text = lines[lines.length - 2] + "\n" + lines[lines.length - 1];
        }
        status.setText(text);
        if (logScroll != null) {
            logScroll.post(() -> logScroll.fullScroll(View.FOCUS_DOWN));
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_NOT_STICKY;
    }

    private void startInForeground() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, getString(R.string.controller),
                NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_robot)
                .setContentTitle(getString(R.string.app_name))
                .setContentText(getString(R.string.controller_running))
                .setContentIntent(open)
                .build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(1, n);
        }
    }

    @SuppressLint({"InflateParams", "ClickableViewAccessibility"})
    private void addOverlay() {
        root = LayoutInflater.from(this).inflate(R.layout.floating_controller, null);
        status = root.findViewById(R.id.fc_status);
        logScroll = root.findViewById(R.id.fc_log_scroll);
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.x = 0;
        lp.y = 200;

        root.findViewById(R.id.fc_drag).setOnTouchListener(new View.OnTouchListener() {
            private int startX, startY;
            private float downX, downY;

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = lp.x;
                        startY = lp.y;
                        downX = e.getRawX();
                        downY = e.getRawY();
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        lp.x = startX + (int) (e.getRawX() - downX);
                        lp.y = startY + (int) (e.getRawY() - downY);
                        wm.updateViewLayout(root, lp);
                        return true;
                    default:
                        return false;
                }
            }
        });
        root.findViewById(R.id.fc_start).setOnClickListener(v -> startSelected());
        root.findViewById(R.id.fc_stop).setOnClickListener(v -> RobotmonClient.get().stopScript((r, e) ->
                status.setText(e == null ? getString(R.string.stopped) : e.getMessage())));
        root.findViewById(R.id.fc_settings).setOnClickListener(v -> openSettings());
        root.findViewById(R.id.fc_close).setOnClickListener(v -> stopSelf());
        wm.addView(root, lp);
    }

    private void openSettings() {
        if (ScriptSettingsActivity.saveAndCloseIfOpen()) {
            return;
        }
        String selected = new ScriptRepository(this).getSelected();
        if (selected == null) {
            appendLog(getString(R.string.no_script));
            return;
        }
        Intent intent = new Intent(this, ScriptSettingsActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(intent);
    }

    private void startSelected() {
        ScriptRepository repo = new ScriptRepository(this);
        String name = repo.getSelected();
        if (name == null) {
            status.setText(R.string.no_script);
            return;
        }
        String code;
        try {
            code = repo.read(name);
        } catch (Exception e) {
            status.setText(e.getMessage());
            return;
        }
        ScriptSettingsActivity.SaveCallback saveCallback = success -> {
            if (success) {
                startSelectedScript(repo, name, code);
            } else {
                status.setText(R.string.settings_save_failed);
            }
        };
        if (ScriptSettingsActivity.saveAndCloseIfOpen(saveCallback)) {
            return;
        }
        startSelectedScript(repo, name, code);
    }

    private void startSelectedScript(ScriptRepository repo, String name, String code) {
        status.setText(getString(R.string.starting, name));
        String settingsJson = repo.getScriptSettings(name);
        RobotmonClient.get().startScript(name, code, settingsJson == null ? "{}" : settingsJson, (r, e) -> {
            if (e != null) {
                status.setText(getString(R.string.service_unreachable));
            } else if (!r.getError().isEmpty()) {
                status.setText(r.getError());
            } else {
                subscribeLogs(); // the service may have been (re)started after the overlay opened
            }
        });
    }

    @Override
    public void onDestroy() {
        if (cancelLogs != null) {
            cancelLogs.run();
        }
        if (root != null) {
            wm.removeView(root);
        }
        super.onDestroy();
    }
}