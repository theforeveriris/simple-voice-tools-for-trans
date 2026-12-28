package com.theforeveriris.simplevoicetool;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.provider.DocumentsContract;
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

/** 系统选择器授权的单个文件或备份目录；逐块接收，避免大录音撑爆 WebView 桥。 */
@CapacitorPlugin(name = "BackupFile")
public class BackupFilePlugin extends Plugin {
    private OutputStream output;
    private boolean choosing;
    private Uri pending;
    private String pendingName;
    private static final int ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("backupFolder", 0);
    }

    @Override
    public void load() {
        execute(this::recoverInterrupted);
    }

    private synchronized void recoverInterrupted() {
        for (String key : prefs().getAll().keySet()) {
            if (key.startsWith("partial:")) {
                if (key.equals("partial:" + pending)) continue;
                discardPartial(Uri.parse(key.substring("partial:".length())));
            } else if (key.startsWith("partialName:")) {
                recoverNamed(key.substring("partialName:".length()));
            }
        }
    }

    /**
     * 自动备份：文档创建后、URI 记入日志前可能中断，此时目录里会留下一个空文件。
     * 按名称在备份目录里找回并删除；已完成的那份（当前 document 指向的）保留。
     */
    private void recoverNamed(String name) {
        String key = "partialName:" + name;
        String tree = prefs().getString(key, null);
        if (tree == null) return;
        String known = prefs().getString("document", null);
        boolean cleaned = true;
        try {
            Uri treeUri = Uri.parse(tree);
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri));
            try (Cursor cursor = getContext().getContentResolver().query(children,
                    new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_DOCUMENT_ID },
                    null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    do {
                        String display = cursor.getString(0);
                        String documentId = cursor.getString(1);
                        if (!name.equals(display) || documentId == null) continue;
                        Uri document = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId);
                        if (document.toString().equals(known)) continue; // 已完成的备份
                        try {
                            if (!DocumentsContract.deleteDocument(getContext().getContentResolver(), document)) cleaned = false;
                        } catch (IOException | RuntimeException unavailable) {
                            cleaned = false;
                        }
                    } while (cursor.moveToNext());
                }
            }
        } catch (RuntimeException unavailable) {
            return; // 目录暂时不可读：保留日志等下次重试
        }
        if (cleaned) prefs().edit().remove(key).commit();
    }

    private void discardPartial(Uri uri) {
        boolean deleted = false;
        try {
            deleted = DocumentsContract.deleteDocument(getContext().getContentResolver(), uri);
        } catch (java.io.FileNotFoundException unavailable) {
            // 存储卷不可用或文档已被删除：provider 无法区分，保留日志与授权等下次重试
        } catch (RuntimeException failed) {
            // provider 暂时不可用：保留日志与授权等下次重试
        }
        if (!deleted) return;
        boolean release = prefs().getBoolean("partial:" + uri, false);
        prefs().edit().remove("partial:" + uri).commit();
        if (release) releaseExportGrant(uri);
    }

    private void releaseExportGrant(Uri uri) {
        try { getContext().getContentResolver().releasePersistableUriPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION); }
        catch (SecurityException ignored) { /* not persisted by this provider */ }
    }

    private void journalPending() throws IOException {
        if (!prefs().edit().putBoolean("partial:" + pending, pendingName == null).commit()) {
            throw new IOException("Cannot track unfinished backup");
        }
        if (pendingName == null) {
            try { getContext().getContentResolver().takePersistableUriPermission(pending, Intent.FLAG_GRANT_WRITE_URI_PERMISSION); }
            catch (SecurityException ignored) { /* transient grants still allow this export */ }
        }
    }

    /** 自动备份：先按名称记下目标目录，进程中断后可据此在目录里找回空文件。 */
    private void journalNamed(String tree) throws IOException {
        if (!prefs().edit().putString("partialName:" + pendingName, tree).commit()) {
            throw new IOException("Cannot track unfinished backup");
        }
    }

    @PluginMethod
    public synchronized void folderState(PluginCall call) {
        String tree = prefs().getString("tree", null);
        boolean granted = false;
        if (tree != null) {
            for (UriPermission p : getContext().getContentResolver().getPersistedUriPermissions()) {
                if (tree.equals(p.getUri().toString()) && p.isWritePermission() && p.isReadPermission()) granted = true;
            }
        }
        JSObject state = new JSObject();
        state.put("configured", tree != null);
        state.put("granted", granted);
        state.put("generation", Long.toString(prefs().getLong("generation", 0)));
        state.put("lastTs", prefs().getLong("lastTs", 0));
        call.resolve(state);
    }

    private void changeFolder(String tree) {
        String old = prefs().getString("tree", null);
        if (tree != null && tree.equals(old)) return;
        // 不整体 clear：partial: 日志要在换目录后仍能清理未完成的文档
        SharedPreferences.Editor changed = prefs().edit().remove("name").remove("document").remove("lastTs")
            .putString("tree", tree).putLong("generation", prefs().getLong("generation", 0) + 1);
        // 名称日志指向旧目录：旧目录授权即将撤销，日志已无法用于清理
        for (String key : prefs().getAll().keySet()) {
            if (key.startsWith("partialName:")) changed.remove(key);
        }
        changed.apply();
        if (old != null) {
            try { getContext().getContentResolver().releasePersistableUriPermission(Uri.parse(old), ACCESS); }
            catch (SecurityException ignored) { /* already revoked */ }
        }
    }

    @PluginMethod
    public synchronized void disconnect(PluginCall call) {
        if (choosing || output != null) { call.reject("Backup already in progress"); return; }
        changeFolder(null);
        call.resolve();
    }

    @PluginMethod
    public synchronized void pickFolder(PluginCall call) {
        launchPicker(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(ACCESS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION), "folderSelected");
    }

    @ActivityCallback
    private void folderSelected(PluginCall call, ActivityResult result) {
        execute(() -> persistFolder(call, result));
    }

    private synchronized void persistFolder(PluginCall call, ActivityResult result) {
        choosing = false;
        if (call == null) return;
        JSObject response = new JSObject();
        boolean cancelled = result.getResultCode() != Activity.RESULT_OK;
        if (!cancelled) {
            try {
                Uri tree = result.getData() == null ? null : result.getData().getData();
                if (tree == null || !DocumentsContract.isTreeUri(tree)) throw new IOException("Missing folder");
                getContext().getContentResolver().takePersistableUriPermission(tree, ACCESS);
                changeFolder(tree.toString());
            } catch (IOException | RuntimeException e) {
                call.reject("Cannot persist backup folder", e);
                return;
            }
        }
        response.put("cancelled", cancelled);
        call.resolve(response);
    }

    @PluginMethod
    public synchronized void createInFolder(PluginCall call) {
        if (choosing || output != null) { call.reject("Backup already in progress"); return; }
        String name = call.getString("filename", "");
        String saved = prefs().getString("tree", null);
        if (!Long.toString(prefs().getLong("generation", 0)).equals(call.getString("generation"))) {
            call.reject("Backup folder changed");
            return;
        }
        if (saved == null || !name.matches("voice-backup-[0-9]{8}\\.(zip|svtz)")) {
            call.reject("Invalid backup destination");
            return;
        }
        try {
            // 名称日志必须在创建文档之前写入：进程若在创建后、记录 URI 前中断，
            // 目录里会留下一个空文件，恢复时靠名称把它找回来。
            pendingName = name;
            journalNamed(saved);
            Uri tree = Uri.parse(saved);
            Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
            pending = DocumentsContract.createDocument(getContext().getContentResolver(), parent,
                name.endsWith(".zip") ? "application/zip" : "application/octet-stream", name);
            if (pending == null) throw new IOException("Cannot create backup");
            journalPending();
            output = getContext().getContentResolver().openOutputStream(pending, "w");
            if (output == null) throw new IOException("Cannot open backup");
            call.resolve();
        } catch (IOException | RuntimeException e) {
            completePending(false);
            call.reject("Cannot create backup", e);
        }
    }

    // Only rotate our own same-day document after its replacement closes successfully.
    private void completePending(boolean success) {
        if (pending == null) return;
        // commit 失败前先记住旧元数据：SharedPreferences.commit() 先改内存再返回磁盘结果，
        // 失败时旧引用与时间戳必须还原，否则会指向已删除的文档并跳过下次备份。
        String previousDocument = prefs().getString("document", null);
        String previousName = prefs().getString("name", null);
        long previousTs = prefs().getLong("lastTs", 0);
        String journalName = pendingName;
        Uri remove = null;
        if (!success) {
            discardPartial(pending);
        } else {
            SharedPreferences.Editor completed = prefs().edit().remove("partial:" + pending);
            if (journalName != null) {
                remove = previousDocument != null && journalName.equals(previousName)
                    && !previousDocument.equals(pending.toString()) ? Uri.parse(previousDocument) : null;
                completed.putString("name", journalName).putString("document", pending.toString())
                    .putLong("lastTs", System.currentTimeMillis());
            }
            if (!completed.commit()) {
                // 还原旧元数据，再按失败处理这份替换文件
                prefs().edit().putString("document", previousDocument).putString("name", previousName)
                    .putLong("lastTs", previousTs).commit();
                discardPartial(pending);
                pending = null;
                pendingName = null;
                if (journalName != null) prefs().edit().remove("partialName:" + journalName).commit();
                if (remove != null) {
                    try { DocumentsContract.deleteDocument(getContext().getContentResolver(), remove); }
                    catch (IOException | RuntimeException ignored) { /* provider may not support deletion */ }
                }
                throw new IllegalStateException("Cannot commit backup");
            }
            if (journalName == null) releaseExportGrant(pending);
        }
        pending = null;
        pendingName = null;
        // 名称日志只用于找回中断的空文件：成功或已删除后都不再需要
        if (journalName != null) prefs().edit().remove("partialName:" + journalName).commit();
        if (remove != null) {
            try { DocumentsContract.deleteDocument(getContext().getContentResolver(), remove); }
            catch (IOException | RuntimeException ignored) { /* provider may not support deletion */ }
        }
    }

    @PluginMethod
    public synchronized void create(PluginCall call) {
        String name = call.getString("filename", "backup.zip");
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(name.endsWith(".zip") ? "application/zip" : "application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, name);
        launchPicker(call, intent, "selected");
    }

    private void launchPicker(PluginCall call, Intent intent, String callback) {
        if (choosing || output != null) { call.reject("Backup already in progress"); return; }
        choosing = true;
        try {
            startActivityForResult(call, intent, callback);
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
            // Only ACTION_CREATE_DOCUMENT reaches this callback. Track the new
            // document before opening so a failed open cannot leave an empty export.
            pending = uri;
            pendingName = null;
            journalPending();
            output = getContext().getContentResolver().openOutputStream(uri, "wt");
            if (output == null) throw new IOException("Cannot open document");
        } catch (IOException | RuntimeException e) {
            completePending(false);
            call.reject("Cannot open backup", e);
            return;
        }
        response.put("cancelled", false);
        call.resolve(response);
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
            completePending(call.getBoolean("success", false));
            call.resolve();
        } catch (IOException | RuntimeException e) {
            completePending(false);
            call.reject("Cannot close backup", e);
        } finally {
            output = null;
        }
    }

    @Override
    protected synchronized void handleOnDestroy() {
        if (output != null) {
            try { output.close(); } catch (IOException | RuntimeException ignored) { }
            completePending(false);
            output = null;
        }
    }
}
