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
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.ImageButton;
import android.widget.ScrollView;
import android.widget.TextView;

import com.r2studio.robotmon.R;

/** Script Controller floating window: start/stop the selected script. */
public class FloatingControllerService extends Service {
    private static final String CHANNEL = "controller";

    private WindowManager wm;
    private View root;
    private TextView status;
    private ImageButton toggleButton;
    private ScrollView logScroll;
    private Runnable cancelLogs;
    private boolean scriptRunning;
    private boolean togglePending;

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
        toggleButton = root.findViewById(R.id.fc_toggle);
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.x = 0;
        lp.y = 0;

        root.findViewById(R.id.fc_drag).setOnTouchListener(new View.OnTouchListener() {
            private int startX, startY;
            private float downX, downY;
            private boolean dragging;
            private final int touchSlop = ViewConfiguration.get(FloatingControllerService.this)
                    .getScaledTouchSlop();

            @Override
            public boolean onTouch(View v, MotionEvent e) {
                switch (e.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = lp.x;
                        startY = lp.y;
                        downX = e.getRawX();
                        downY = e.getRawY();
                        dragging = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        if (!dragging && (Math.abs(e.getRawX() - downX) > touchSlop
                                || Math.abs(e.getRawY() - downY) > touchSlop)) {
                            dragging = true;
                        }
                        if (!dragging) {
                            return true;
                        }
                        lp.x = startX + (int) (e.getRawX() - downX);
                        lp.y = startY + (int) (e.getRawY() - downY);
                        wm.updateViewLayout(root, lp);
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!dragging) {
                            v.performClick();
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        return true;
                    default:
                        return true;
                }
            }
        });
        root.findViewById(R.id.fc_drag).setOnClickListener(v -> openMainActivity());
        toggleButton.setOnClickListener(v -> {
            if (togglePending) {
                return;
            }
            hideMainActivity();
            if (scriptRunning) {
                stopSelected();
            } else {
                startSelected();
            }
        });
        root.findViewById(R.id.fc_settings).setOnClickListener(v -> openSettings());
        root.findViewById(R.id.fc_close).setOnClickListener(v -> stopSelf());
        wm.addView(root, lp);
        RobotmonClient.get().ping((r, e) -> {
            if (e == null && r != null && !togglePending) {
                setScriptRunning(r.getScriptRunning());
            }
        });
    }

    private void openMainActivity() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(intent);
    }

    private void hideMainActivity() {
        Intent intent = new Intent(MainActivity.ACTION_HIDE_MAIN);
        intent.setPackage(getPackageName());
        sendBroadcast(intent);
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

    private void stopSelected() {
        togglePending = true;
        toggleButton.setEnabled(false);
        RobotmonClient.get().stopScript((r, e) -> {
            togglePending = false;
            toggleButton.setEnabled(true);
            if (e == null) {
                setScriptRunning(false);
                status.setText(R.string.stopped);
            } else {
                status.setText(e.getMessage());
            }
        });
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
        togglePending = true;
        toggleButton.setEnabled(false);
        ScriptSettingsActivity.SaveCallback saveCallback = success -> {
            if (success) {
                startSelectedScript(repo, name, code);
            } else {
                togglePending = false;
                toggleButton.setEnabled(true);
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
                setScriptRunning(true);
                subscribeLogs(); // the service may have been (re)started after the overlay opened
            }
            togglePending = false;
            toggleButton.setEnabled(true);
        });
    }

    private void setScriptRunning(boolean running) {
        scriptRunning = running;
        toggleButton.setImageResource(running ? R.drawable.fc_stop : R.drawable.fc_start);
        toggleButton.setContentDescription(getString(running ? R.string.stop_script : R.string.start_script));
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