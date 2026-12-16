package com.r2studio.robotmon.app;

import android.app.AlertDialog;
import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.provider.Settings;
import android.text.InputType;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import com.r2studio.robotmon.R;

import java.util.List;

/** Script store: install scripts from URL, select the active one, delete. */
public class ScriptStoreActivity extends AppCompatActivity {
    private static final int STORAGE_PERMISSION_REQUEST = 41;

    private ScriptRepository repo;
    private ArrayAdapter<String> adapter;
    private TextView selected;
    private boolean showControllerAfterPermission;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_store);
        repo = new ScriptRepository(this);
        selected = findViewById(R.id.selected);
        ListView list = findViewById(R.id.list);
        adapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1);
        list.setAdapter(adapter);
        list.setOnItemClickListener((p, v, pos, id) -> {
            String name = adapter.getItem(pos);
            repo.setSelected(name);
            reload();
            Toast.makeText(this, R.string.script_activated, Toast.LENGTH_SHORT).show();
            showFloatingController();
        });
        list.setOnItemLongClickListener((p, v, pos, id) -> {
            String name = adapter.getItem(pos);
            new AlertDialog.Builder(this).setTitle(getString(R.string.delete_q, name))
                    .setPositiveButton(android.R.string.ok, (d, w) -> {
                        repo.delete(name);
                        reload();
                    })
                    .setNegativeButton(android.R.string.cancel, null).show();
            return true;
        });
        findViewById(R.id.btn_install).setOnClickListener(v -> showInstallDialog());
        reload();
        requestStorageAccess();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (repo != null && ScriptRepository.hasStorageAccess(this)) {
            repo = new ScriptRepository(this);
            reload();
        }
        if (showControllerAfterPermission && Settings.canDrawOverlays(this)) {
            showControllerAfterPermission = false;
            startFloatingControllerAndHide();
        }
    }

    private void requestStorageAccess() {
        if (ScriptRepository.hasStorageAccess(this)) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Toast.makeText(this, R.string.storage_access_required, Toast.LENGTH_LONG).show();
            Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:" + getPackageName()));
            try {
                startActivity(intent);
            } catch (ActivityNotFoundException e) {
                startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
            }
            return;
        }
        requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE}, STORAGE_PERMISSION_REQUEST);
    }

    private void showFloatingController() {
        if (!Settings.canDrawOverlays(this)) {
            showControllerAfterPermission = true;
            Toast.makeText(this, R.string.need_overlay, Toast.LENGTH_LONG).show();
            startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getPackageName())));
            return;
        }
        startFloatingControllerAndHide();
    }

    private void startFloatingControllerAndHide() {
        startForegroundService(new Intent(this, FloatingControllerService.class));
        moveTaskToBack(true);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == STORAGE_PERMISSION_REQUEST) {
            if (ScriptRepository.hasStorageAccess(this)) {
                repo = new ScriptRepository(this);
                reload();
            } else {
                Toast.makeText(this, R.string.storage_access_required, Toast.LENGTH_LONG).show();
            }
        }
    }

    private void reload() {
        List<String> names = repo.list();
        adapter.clear();
        adapter.addAll(names);
        String s = repo.getSelected();
        selected.setText(getString(R.string.selected_script, s == null ? "-" : s));
    }

    private void showInstallDialog() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, 0);
        EditText url = new EditText(this);
        url.setHint(R.string.hint_url);
        url.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        url.setText(R.string.default_script_url);
        EditText name = new EditText(this);
        name.setHint(R.string.hint_name);
        box.addView(url);
        box.addView(name);
        new AlertDialog.Builder(this).setTitle(R.string.install_script).setView(box)
                .setPositiveButton(R.string.install, (d, w) -> install(url.getText().toString().trim(),
                        name.getText().toString().trim()))
                .setNegativeButton(android.R.string.cancel, null).show();
    }

    private void install(String url, String name) {
        if (url.isEmpty()) {
            return;
        }
        if (name.isEmpty()) {
            String[] parts = url.split("/");
            name = parts.length >= 2 && parts[parts.length - 1].equals("index.js")
                    ? parts[parts.length - 2] : parts[parts.length - 1];
        }
        final String fileName = name;
        new Thread(() -> {
            String msg;
            try {
                msg = getString(R.string.installed, repo.download(url, fileName));
            } catch (Exception e) {
                msg = getString(R.string.install_failed, e.getMessage());
            }
            final String m = msg;
            runOnUiThread(() -> {
                Toast.makeText(this, m, Toast.LENGTH_LONG).show();
                reload();
            });
        }).start();
    }
}