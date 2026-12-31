package com.r2studio.robotmon.app;

import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import com.r2studio.robotmon.R;

import java.util.ArrayList;
import java.util.List;

/** Script store: download scripts from the online catalogue, select the active one, delete. */
public class ScriptStoreActivity extends AppCompatActivity {
    private ScriptRepository repo;
    private ArrayAdapter<String> availableAdapter;
    private ArrayAdapter<String> installedAdapter;
    private final List<ScriptRepository.CatalogueEntry> catalogue = new ArrayList<>();
    private final List<String> installedNames = new ArrayList<>();
    private TextView selected;
    private TextView availableStatus;
    private boolean showControllerAfterPermission;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_store);
        repo = new ScriptRepository(this);
        selected = findViewById(R.id.selected);
        availableStatus = findViewById(R.id.available_status);

        ListView available = findViewById(R.id.available_list);
        availableAdapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1);
        available.setAdapter(availableAdapter);
        available.setOnItemClickListener((p, v, pos, id) -> confirmInstall(catalogue.get(pos)));
        findViewById(R.id.btn_refresh).setOnClickListener(v -> loadCatalogue());

        ListView installed = findViewById(R.id.installed_list);
        installedAdapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1);
        installed.setAdapter(installedAdapter);
        installed.setOnItemClickListener((p, v, pos, id) -> {
            repo.setSelected(installedNames.get(pos));
            reload();
            Toast.makeText(this, R.string.script_activated, Toast.LENGTH_SHORT).show();
            showFloatingController();
        });
        installed.setOnItemLongClickListener((p, v, pos, id) -> {
            String name = installedNames.get(pos);
            new AlertDialog.Builder(this).setTitle(getString(R.string.delete_q, repo.label(name)))
                    .setPositiveButton(android.R.string.ok, (d, w) -> {
                        repo.delete(name);
                        reload();
                    })
                    .setNegativeButton(android.R.string.cancel, null).show();
            return true;
        });

        reload();
        loadCatalogue();
    }

    @Override
    protected void onResume() {
        super.onResume();
        reload();
        if (showControllerAfterPermission && Settings.canDrawOverlays(this)) {
            showControllerAfterPermission = false;
            startFloatingControllerAndHide();
        }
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

    private void loadCatalogue() {
        availableStatus.setText(R.string.catalogue_loading);
        new Thread(() -> {
            try {
                List<ScriptRepository.CatalogueEntry> list =
                        repo.fetchCatalogue(ScriptRepository.CATALOGUE_URL);
                runOnUiThread(() -> {
                    catalogue.clear();
                    catalogue.addAll(list);
                    renderAvailable();
                    availableStatus.setText(list.isEmpty() ? getString(R.string.catalogue_empty) : "");
                });
            } catch (Exception e) {
                runOnUiThread(() -> availableStatus.setText(
                        getString(R.string.catalogue_failed, e.getMessage())));
            }
        }).start();
    }

    private void renderAvailable() {
        availableAdapter.clear();
        for (ScriptRepository.CatalogueEntry e : catalogue) {
            String row = e.name + " v" + e.version;
            if (repo.isInstalled(e)) {
                row += getString(R.string.tag_installed);
            } else if (!repo.installedVersions(e.name).isEmpty()) {
                row += getString(R.string.tag_update);
            }
            availableAdapter.add(row);
        }
    }

    private void reload() {
        installedNames.clear();
        installedNames.addAll(repo.list());
        installedAdapter.clear();
        for (String n : installedNames) {
            installedAdapter.add(repo.label(n));
        }
        String s = repo.getSelected();
        selected.setText(getString(R.string.selected_script, s == null ? "-" : repo.label(s)));
        renderAvailable();
    }

    private void confirmInstall(ScriptRepository.CatalogueEntry e) {
        String title = getString(repo.isInstalled(e) ? R.string.reinstall_q : R.string.download_q,
                e.name, e.version);
        new AlertDialog.Builder(this)
                .setTitle(title)
                .setMessage(e.message.isEmpty() ? null : e.message)
                .setPositiveButton(R.string.download, (d, w) -> install(e))
                .setNegativeButton(android.R.string.cancel, null).show();
    }

    private void install(ScriptRepository.CatalogueEntry e) {
        Toast.makeText(this, getString(R.string.downloading, e.name, e.version), Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            String msg;
            try {
                repo.install(e);
                msg = getString(R.string.installed, e.name + " v" + e.version);
            } catch (Exception ex) {
                msg = getString(R.string.install_failed, ex.getMessage());
            }
            final String m = msg;
            runOnUiThread(() -> {
                Toast.makeText(this, m, Toast.LENGTH_LONG).show();
                reload();
            });
        }).start();
    }
}
