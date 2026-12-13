package app.thelazyinn;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * The Android device layer. One method takes every channel the desktop main process takes
 * (`DESKTOP_CHANNELS` in packages/platform/src/electron/api.ts), plus `localNetwork` and
 * `pageStarted`. Keys and files stay here; the page only ever gets answers.
 */
@CapacitorPlugin(
    name = "LazyInn",
    permissions = {
        @Permission(alias = "lan", strings = {"android.permission.ACCESS_LOCAL_NETWORK"}),
        @Permission(alias = "notify", strings = {Manifest.permission.POST_NOTIFICATIONS}),
    })
public class InnPlugin extends Plugin {
    private static final Set<String> DB_OPS = new HashSet<>(Arrays.asList(
        "open", "query", "batch", "createWork", "promoteWork", "discardWork",
        "listSafetyCopies", "restoreSafetyCopy", "deleteSafetyCopy"));

    interface Job {
        Object run() throws Exception;
    }

    private final ExecutorService dbThread = Executors.newSingleThreadExecutor();
    private final ExecutorService vaultThread = Executors.newSingleThreadExecutor();
    private final ExecutorService ioThreads = Executors.newFixedThreadPool(2);
    private DbHost db;
    private FileStore files;
    private Vault vault;
    private Fetcher fetcher;
    private final Set<Integer> keeps = new HashSet<>();
    private int nextKeep = 1;
    private byte[] pendingSave;

    @Override
    public void load() {
        File root = new File(getContext().getNoBackupFilesDir(), "lazyinn");
        files = new FileStore(new File(root, "files"));
        vault = new Vault(new File(root, "vault.json"));
        fetcher = new Fetcher(new Fetcher.Secrets() {
            @Override
            public JSONObject readKey(String connectionId) throws Exception {
                return vaultThread.submit(() -> vault.readKey(connectionId)).get();
            }

            @Override
            public JSONObject readAddonSecret(String addonId, String name) throws Exception {
                return vaultThread.submit(() -> vault.readAddonSecret(addonId, name)).get();
            }
        }, event -> {
            try {
                notifyListeners("fetch", JSObject.fromJSONObject((JSONObject) Codec.toJson(event)));
            } catch (org.json.JSONException broken) {
                fetcher.abortAll();
            }
        });
        dbThread.execute(() -> db = new DbHost(new File(root, "db")));
        KeepService.onStopped = () -> {
            fetcher.abortAll();
            synchronized (keeps) {
                keeps.clear();
            }
        };
    }

    @Override
    protected void handleOnDestroy() {
        fetcher.abortAll();
        stopKeeping();
        dbThread.execute(() -> {
            if (db != null) db.close();
        });
    }

    private static Throwable root(Throwable error) {
        Throwable t = error;
        while (t instanceof java.util.concurrent.ExecutionException && t.getCause() != null) t = t.getCause();
        return t;
    }

    private void answer(PluginCall call, ExecutorService thread, Job job) {
        thread.execute(() -> {
            try {
                call.resolve(new JSObject().put("value", Codec.toJson(job.run())));
            } catch (Throwable error) {
                Throwable cause = root(error);
                if (cause instanceof PlatformException) {
                    call.reject(cause.getMessage(), ((PlatformException) cause).code);
                } else {
                    call.reject(String.valueOf(cause.getMessage()), "STORAGE_UNAVAILABLE");
                }
            }
        });
    }

    private static Object arg(List<Object> args, int i) {
        return i < args.size() ? args.get(i) : null;
    }

    @PluginMethod
    public void call(PluginCall call) {
        String channel = call.getString("channel", "");
        List<Object> args;
        try {
            args = Codec.list(Codec.fromJson(call.getArray("args")));
        } catch (Exception error) {
            call.reject("The request could not be read", "STORAGE_UNAVAILABLE");
            return;
        }
        String op = arg(args, 0) instanceof String ? (String) arg(args, 0) : "";
        switch (channel) {
            case "pageStarted":
                fetcher.abortAll();
                stopKeeping();
                call.resolve(new JSObject().put("value", JSONObject.NULL));
                return;
            case "db":
                answer(call, dbThread, () -> database(op, args.subList(1, args.size())));
                return;
            case "files":
                answer(call, ioThreads, () -> fileStore(op, arg(args, 1)));
                return;
            case "vault":
                answer(call, vaultThread, () -> vaultOp(op, args));
                return;
            case "addonSecrets":
                answer(call, vaultThread, () -> addonSecrets(op, args));
                return;
            case "fetch:start":
                answer(call, ioThreads, () -> {
                    fetcher.start(Codec.map(arg(args, 0)));
                    return true;
                });
                return;
            case "fetch:abort":
                fetcher.abort(String.valueOf(arg(args, 0)));
                call.resolve(new JSObject().put("value", JSONObject.NULL));
                return;
            case "keepRunning":
                answer(call, ioThreads, () -> keepRunning(op, arg(args, 1)));
                return;
            case "notify":
                answer(call, ioThreads, () -> {
                    notifyDone(Codec.map(arg(args, 0)));
                    return null;
                });
                return;
            case "notifications":
                notifications(call, arg(args, 0));
                return;
            case "saveFile":
                saveFile(call, op, arg(args, 1));
                return;
            case "freeSpace":
                answer(call, ioThreads, () -> getContext().getNoBackupFilesDir().getUsableSpace());
                return;
            case "localNetwork":
                localNetwork(call, op, arg(args, 1));
                return;
            default:
                call.reject("Unknown request: " + channel, "STORAGE_UNAVAILABLE");
        }
    }

    private Object database(String op, List<Object> rest) throws Exception {
        if (!DB_OPS.contains(op)) throw new PlatformException("DB_ERROR", "Unknown request: " + op);
        switch (op) {
            case "open":
                return db.open();
            case "query":
                return db.query(Codec.string(arg(rest, 0)), Codec.string(arg(rest, 1)), Codec.list(arg(rest, 2)));
            case "batch": {
                Object options = arg(rest, 2);
                boolean erase = options != null && Boolean.TRUE.equals(Codec.map(options).get("erase"));
                db.batch(Codec.string(arg(rest, 0)), Codec.list(arg(rest, 1)), erase);
                return null;
            }
            case "createWork":
                db.createWork(Codec.string(arg(rest, 0)));
                return null;
            case "promoteWork":
                db.promoteWork(Codec.string(arg(rest, 0)));
                return null;
            case "discardWork":
                db.discardWork();
                return null;
            case "listSafetyCopies":
                return db.listSafetyCopies();
            case "restoreSafetyCopy":
                db.restoreSafetyCopy(Codec.string(arg(rest, 0)));
                return null;
            default:
                db.deleteSafetyCopy(Codec.string(arg(rest, 0)));
                return null;
        }
    }

    private Object fileStore(String op, Object value) throws Exception {
        switch (op) {
            case "put":
                if (!(value instanceof byte[])) throw new PlatformException("STORAGE_UNAVAILABLE", "Expected file bytes");
                return files.put((byte[]) value);
            case "get":
                return files.get(Codec.string(value));
            case "delete":
                files.delete(Codec.string(value));
                return null;
            case "list":
                return files.list();
            default:
                throw new PlatformException("STORAGE_UNAVAILABLE", "Unknown request: " + op);
        }
    }

    private Object vaultOp(String op, List<Object> args) throws Exception {
        switch (op) {
            case "saveSecret":
                vault.saveSecret(Codec.string(arg(args, 1)), Codec.map(arg(args, 2)));
                return null;
            case "hasSecret":
                return vault.hasSecret(Codec.string(arg(args, 1)));
            case "deleteSecret":
                vault.deleteSecret(Codec.string(arg(args, 1)));
                return null;
            case "status":
                return vault.status();
            case "unlock":
                vault.unlock(Codec.string(arg(args, 1)));
                return null;
            case "setPassphrase":
                vault.setPassphrase(arg(args, 1) == null ? null : Codec.string(arg(args, 1)));
                return null;
            case "reset":
                vault.reset();
                return null;
            default:
                throw new PlatformException("STORAGE_UNAVAILABLE", "Unknown request: " + op);
        }
    }

    private Object addonSecrets(String op, List<Object> args) throws Exception {
        switch (op) {
            case "set":
                vault.setAddonSecret(Codec.string(arg(args, 1)), Codec.string(arg(args, 2)),
                    Codec.string(arg(args, 3)), Codec.string(arg(args, 4)));
                return null;
            case "list":
                return vault.listAddonSecrets(Codec.string(arg(args, 1)));
            case "delete":
                vault.deleteAddonSecret(Codec.string(arg(args, 1)), arg(args, 2) == null ? null : Codec.string(arg(args, 2)));
                return null;
            default:
                throw new PlatformException("STORAGE_UNAVAILABLE", "Unknown request: " + op);
        }
    }

    private Object keepRunning(String op, Object id) throws Exception {
        synchronized (keeps) {
            if (op.equals("start")) {
                if (keeps.isEmpty()) {
                    getContext().startForegroundService(new Intent(getContext(), KeepService.class));
                }
                int token = nextKeep++;
                keeps.add(token);
                return token;
            }
            if (op.equals("stop") && id instanceof Number && keeps.remove(((Number) id).intValue()) && keeps.isEmpty()) {
                getContext().stopService(new Intent(getContext(), KeepService.class));
            }
            return null;
        }
    }

    private void stopKeeping() {
        synchronized (keeps) {
            if (keeps.isEmpty()) return;
            keeps.clear();
        }
        getContext().stopService(new Intent(getContext(), KeepService.class));
    }

    private String notificationState() {
        if (Build.VERSION.SDK_INT < 33) {
            return getContext().getSystemService(NotificationManager.class).areNotificationsEnabled() ? "granted" : "denied";
        }
        PermissionState state = getPermissionState("notify");
        if (state == PermissionState.GRANTED) return "granted";
        if (state == PermissionState.DENIED) return "denied";
        return "unknown";
    }

    private void notifications(PluginCall call, Object options) {
        boolean ask = false;
        try {
            ask = options != null && Boolean.TRUE.equals(Codec.map(options).get("ask"));
        } catch (PlatformException ignored) {
            ask = false;
        }
        if (ask && Build.VERSION.SDK_INT >= 33 && getPermissionState("notify") != PermissionState.GRANTED) {
            requestPermissionForAlias("notify", call, "notifyAnswered");
            return;
        }
        call.resolve(new JSObject().put("value", notificationState()));
    }

    @PermissionCallback
    private void notifyAnswered(PluginCall call) {
        call.resolve(new JSObject().put("value", notificationState()));
    }

    private void notifyDone(Map<String, Object> note) throws PlatformException {
        if (!notificationState().equals("granted")) return;
        NotificationManager manager = getContext().getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("replies", "Finished replies", NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(getContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(getContext(), 0, open, PendingIntent.FLAG_IMMUTABLE);
        String body = Codec.optString(note, "body");
        Notification shown = new Notification.Builder(getContext(), "replies")
            .setContentTitle(Codec.string(note.get("title")))
            .setContentText(body == null ? "" : body)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .build();
        manager.notify((int) (System.currentTimeMillis() & 0x7fffffff), shown);
    }

    private static String mimeFor(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".zip")) return "application/zip";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".jsonl")) return "application/jsonl";
        if (lower.endsWith(".md")) return "text/markdown";
        return "application/octet-stream";
    }

    private void saveFile(PluginCall call, String name, Object bytes) {
        if (!(bytes instanceof byte[])) {
            call.reject("Expected file bytes", "STORAGE_UNAVAILABLE");
            return;
        }
        pendingSave = (byte[]) bytes;
        Intent pick = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mimeFor(name))
            .putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, pick, "savePicked");
    }

    @ActivityCallback
    private void savePicked(PluginCall call, ActivityResult result) {
        byte[] bytes = pendingSave;
        pendingSave = null;
        Uri target = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || target == null || bytes == null) {
            call.resolve(new JSObject().put("value", "cancelled"));
            return;
        }
        ioThreads.execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
                if (out == null) throw new PlatformException("STORAGE_UNAVAILABLE", "Could not open the chosen file");
                out.write(bytes);
                call.resolve(new JSObject().put("value", "saved"));
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), "STORAGE_UNAVAILABLE");
            }
        });
    }

    private boolean osHasLanPermission() {
        try {
            getContext().getPackageManager().getPermissionInfo("android.permission.ACCESS_LOCAL_NETWORK", 0);
            return true;
        } catch (PackageManager.NameNotFoundException missing) {
            return false;
        }
    }

    private String lanState() {
        PermissionState state = getPermissionState("lan");
        if (state == PermissionState.GRANTED) return "granted";
        if (state == PermissionState.DENIED) return "denied";
        return "unknown";
    }

    private void localNetwork(PluginCall call, String url, Object options) {
        String kind;
        try {
            kind = Addresses.classifyHost(Addresses.hostOf(Addresses.parse(url)));
        } catch (PlatformException error) {
            call.reject(error.getMessage(), error.code);
            return;
        }
        if (!kind.equals(Addresses.HOME) || !osHasLanPermission()) {
            call.resolve(new JSObject().put("value", "not-needed"));
            return;
        }
        boolean ask = false;
        try {
            ask = options != null && Boolean.TRUE.equals(Codec.map(options).get("ask"));
        } catch (PlatformException ignored) {
            ask = false;
        }
        if (ask && getPermissionState("lan") != PermissionState.GRANTED) {
            requestPermissionForAlias("lan", call, "lanAnswered");
            return;
        }
        call.resolve(new JSObject().put("value", lanState()));
    }

    @PermissionCallback
    private void lanAnswered(PluginCall call) {
        call.resolve(new JSObject().put("value", lanState()));
    }
}
