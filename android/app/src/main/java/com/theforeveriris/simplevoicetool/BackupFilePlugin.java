package com.theforeveriris.simplevoicetool;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;

/** 只写入用户通过系统选择器创建的文件，逐块接收，避免大录音撑爆 WebView 桥。 */
@CapacitorPlugin(name = "BackupFile")
public class BackupFilePlugin extends Plugin {
    private OutputStream output;
    private boolean choosing;

    @PluginMethod
    public synchronized void create(PluginCall call) {
        if (choosing || output != null) {
            call.reject("Backup already in progress");
            return;
        }
        String name = call.getString("filename", "backup.zip");
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(name.endsWith(".zip") ? "application/zip" : "application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, name);
        choosing = true;
        try {
            startActivityForResult(call, intent, "selected");
        } catch (RuntimeException e) {
            choosing = false;
            call.reject("Cannot open document picker", e);
        }
    }

    @ActivityCallback
    private void selected(PluginCall call, ActivityResult result) {
        execute(() -> open(call, result));
    }

    private synchronized void open(PluginCall call, ActivityResult result) {
        choosing = false;
        if (call == null) return;
        JSObject response = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK) {
            response.put("cancelled", true);
            call.resolve(response);
            return;
        }
        try {
            Uri uri = result.getData() == null ? null : result.getData().getData();
            if (uri == null || !"content".equals(uri.getScheme())) throw new IOException("Missing document");
            output = getContext().getContentResolver().openOutputStream(uri, "wt");
            if (output == null) throw new IOException("Cannot open document");
            response.put("cancelled", false);
            call.resolve(response);
        } catch (IOException | RuntimeException e) {
            call.reject("Cannot open backup", e);
        }
    }

    @PluginMethod
    public synchronized void write(PluginCall call) {
        try {
            if (output == null) throw new IOException("No open document");
            output.write(Base64.decode(call.getString("data"), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("Cannot write backup", e);
        }
    }

    @PluginMethod
    public synchronized void finish(PluginCall call) {
        try {
            if (output == null) throw new IOException("No open document");
            output.close();
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("Cannot close backup", e);
        } finally {
            output = null;
        }
    }

    @Override
    protected synchronized void handleOnDestroy() {
        if (output != null) {
            try { output.close(); } catch (IOException ignored) { }
            output = null;
        }
    }
}
