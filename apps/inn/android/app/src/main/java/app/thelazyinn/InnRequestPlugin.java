package app.thelazyinn;

import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/** Requests with any method and bytes both ways, whole for sync's storage and in pieces for media. */
@CapacitorPlugin(name = "InnRequest")
public class InnRequestPlugin extends Plugin {

    private static final int LIMIT = 64 * 1024 * 1024;

    private final OkHttpClient client = new OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .retryOnConnectionFailure(false)
        .build();
    /** A picture can take minutes before its first byte. */
    private final OkHttpClient patient = client.newBuilder().readTimeout(5, TimeUnit.MINUTES).build();
    private final Map<String, Call> calls = new ConcurrentHashMap<>();

    private final Set<Network> working = ConcurrentHashMap.newKeySet();

    /** The page isn't told that the internet is gone or back while a VPN is on, since the VPN stays. */
    private final ConnectivityManager.NetworkCallback network = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(Network found) {
            working.add(found);
            notifyListeners("online", new JSObject());
        }

        @Override
        public void onLost(Network lost) {
            working.remove(lost);
            if (working.isEmpty()) notifyListeners("offline", new JSObject());
        }
    };

    @Override
    public void load() {
        // A request leaves VPNs out unless it asks for them.
        NetworkRequest request = new NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            .build();
        connectivity().registerNetworkCallback(request, network);
    }

    @Override
    protected void handleOnDestroy() {
        connectivity().unregisterNetworkCallback(network);
        super.handleOnDestroy();
    }

    private ConnectivityManager connectivity() {
        return (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    @PluginMethod
    public void request(PluginCall call) {
        final Call pending = prepare(call, client);
        if (pending == null) return;
        final String id = call.getString("id");
        pending.enqueue(new Callback() {
            @Override
            public void onFailure(Call failed, IOException error) {
                calls.remove(id);
                call.reject(error.getMessage());
            }

            @Override
            public void onResponse(Call done, Response response) {
                try (Response reply = response) {
                    JSObject result = new JSObject();
                    result.put("status", reply.code());
                    result.put("headers", headersOf(reply));
                    result.put("body", Base64.encodeToString(read(reply), Base64.NO_WRAP));
                    call.resolve(result);
                } catch (IOException error) {
                    call.reject(error.getMessage());
                } finally {
                    calls.remove(id);
                }
            }
        });
    }

    /** A reply that is handed over while it arrives, for sound and pictures. */
    @PluginMethod
    public void stream(PluginCall call) {
        final Call pending = prepare(call, patient);
        if (pending == null) return;
        final String id = call.getString("id");
        call.resolve();
        pending.enqueue(new Callback() {
            @Override
            public void onFailure(Call failed, IOException error) {
                calls.remove(id);
                tell(id, "error", "message", String.valueOf(error.getMessage()));
            }

            @Override
            public void onResponse(Call done, Response response) {
                try (Response reply = response) {
                    JSObject head = new JSObject();
                    head.put("id", id);
                    head.put("type", "head");
                    head.put("status", reply.code());
                    head.put("headers", headersOf(reply));
                    notifyListeners("reply", head);
                    if (reply.body() != null) {
                        InputStream stream = reply.body().byteStream();
                        byte[] chunk = new byte[32 * 1024];
                        for (int size = stream.read(chunk); size >= 0; size = stream.read(chunk)) {
                            if (size > 0) tell(id, "chunk", "bytes", Base64.encodeToString(chunk, 0, size, Base64.NO_WRAP));
                        }
                    }
                    tell(id, "end", null, null);
                } catch (IOException error) {
                    tell(id, "error", "message", String.valueOf(error.getMessage()));
                } finally {
                    calls.remove(id);
                }
            }
        });
    }

    private void tell(String id, String type, String name, String value) {
        JSObject event = new JSObject();
        event.put("id", id);
        event.put("type", type);
        if (name != null) event.put(name, value);
        notifyListeners("reply", event);
    }

    /** Null when the call was refused because something in it is missing or wrong. */
    private Call prepare(PluginCall call, OkHttpClient with) {
        String id = call.getString("id");
        String url = call.getString("url");
        String method = call.getString("method");
        if (id == null || url == null || method == null) {
            call.reject("A request needs an id, an address and a method");
            return null;
        }
        Request request;
        try {
            Request.Builder builder = new Request.Builder().url(url);
            JSObject headers = call.getObject("headers", new JSObject());
            for (Iterator<String> names = headers.keys(); names.hasNext();) {
                String name = names.next();
                builder.header(name, headers.getString(name));
            }
            String body = call.getString("body");
            byte[] bytes = body == null ? new byte[0] : Base64.decode(body, Base64.DEFAULT);
            // OkHttp refuses a PUT, PROPFIND or MKCOL with no body at all, and a GET with one.
            boolean hasBody = !method.equals("GET") && (body != null || !method.equals("DELETE"));
            builder.method(method, hasBody ? RequestBody.create(bytes) : null);
            request = builder.build();
        } catch (IllegalArgumentException error) {
            call.reject(error.getMessage());
            return null;
        }
        boolean follow = Boolean.TRUE.equals(call.getBoolean("followRedirects", false));
        Call pending = with.newBuilder().followRedirects(follow).followSslRedirects(false).build().newCall(request);
        calls.put(id, pending);
        return pending;
    }

    private static JSObject headersOf(Response reply) {
        JSObject headers = new JSObject();
        for (String name : reply.headers().names()) {
            headers.put(name.toLowerCase(java.util.Locale.ROOT), reply.header(name));
        }
        return headers;
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        Call pending = id == null ? null : calls.remove(id);
        if (pending != null) pending.cancel();
        call.resolve();
    }

    @PluginMethod
    public void openBrowser(PluginCall call) {
        String url = call.getString("url");
        if (url == null || (!url.startsWith("https://") && !url.startsWith("http://"))) {
            call.reject("A web address is required");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (data != null && "thelazyinn".equals(data.getScheme())) {
            JSObject payload = new JSObject();
            payload.put("url", data.toString());
            notifyListeners("redirect", payload);
        }
    }

    private static byte[] read(Response reply) throws IOException {
        if (reply.body() == null) return new byte[0];
        InputStream stream = reply.body().byteStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] chunk = new byte[64 * 1024];
        for (int size = stream.read(chunk); size >= 0; size = stream.read(chunk)) {
            out.write(chunk, 0, size);
            if (out.size() > LIMIT) throw new IOException("The reply is too large");
        }
        return out.toByteArray();
    }
}
