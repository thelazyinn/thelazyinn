package app.thelazyinn;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.URI;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Dns;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONObject;

/**
 * AI and addon requests with the rules of `nodeStreamFetch` and `nodeAddonFetch`: keys only to the
 * origin they were saved for, no redirects with a key, plain http only at home, and the address
 * actually connected to is checked, not only the name. The reply streams to the page in pieces.
 */
public final class Fetcher {
    /** Where keys come from. Only native code calls it. */
    public interface Secrets {
        JSONObject readKey(String connectionId) throws Exception;

        JSONObject readAddonSecret(String addonId, String name) throws Exception;
    }

    public interface Events {
        void send(Map<String, Object> event);
    }

    interface Checker {
        void check(String address) throws PlatformException;
    }

    /** Carries a refused address through OkHttp, which only lets name lookups fail this way. */
    static final class Refused extends UnknownHostException {
        private static final long serialVersionUID = 1L;
        final PlatformException reason;

        Refused(PlatformException reason) {
            super(reason.getMessage());
            this.reason = reason;
        }
    }

    public static final int ADDON_RESPONSE_LIMIT = 25 * 1024 * 1024;
    public static final int ADDON_PARALLEL_LIMIT = 6;

    private final OkHttpClient base = new OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .proxy(Proxy.NO_PROXY)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Map<String, Call> live = new ConcurrentHashMap<>();
    private final Map<String, Boolean> cancelled = new ConcurrentHashMap<>();
    private final Map<String, Semaphore> addonSlots = new ConcurrentHashMap<>();
    private final Secrets secrets;
    private final Events events;

    public Fetcher(Secrets secrets, Events events) {
        this.secrets = secrets;
        this.events = events;
    }

    private static Dns checkedDns(Checker checker) {
        return hostname -> {
            List<InetAddress> found = Dns.SYSTEM.lookup(hostname);
            if (found.isEmpty()) throw new UnknownHostException(hostname + " has no address");
            for (InetAddress address : found) {
                try {
                    checker.check(address.getHostAddress());
                } catch (PlatformException refused) {
                    throw new Refused(refused);
                }
            }
            return found;
        };
    }

    private static boolean isRedirect(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    private Map<String, Object> event(String id, String type) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", id);
        out.put("type", type);
        return out;
    }

    /** Starts a request; its answer arrives as `head`, `chunk`, `end` or `error` events. */
    public void start(Map<String, Object> request) throws PlatformException {
        String id = Codec.string(request.get("id"));
        String kind = Codec.string(request.get("kind"));
        Semaphore slots = "addon".equals(kind)
            ? addonSlots.computeIfAbsent(Codec.string(request.get("addonId")), k -> new Semaphore(ADDON_PARALLEL_LIMIT, true))
            : null;
        pool.execute(() -> {
            boolean holding = false;
            try {
                if (slots != null) {
                    slots.acquire();
                    holding = true;
                }
                Response response = "addon".equals(kind) ? addon(id, request) : stream(id, request);
                try (Response closing = response) {
                    send(id, closing, "addon".equals(kind) ? ADDON_RESPONSE_LIMIT : Long.MAX_VALUE);
                }
            } catch (Throwable error) {
                Map<String, Object> failure = new LinkedHashMap<>();
                PlatformException known = unwrap(error);
                boolean aborted = cancelled.containsKey(id);
                failure.put("name", aborted ? "AbortError" : "Error");
                failure.put("message", aborted ? "The request was cancelled" : known != null ? known.getMessage() : String.valueOf(error.getMessage()));
                failure.put("code", aborted ? null : known != null ? known.code : "NETWORK_ERROR");
                Map<String, Object> out = event(id, "error");
                out.put("error", failure);
                events.send(out);
            } finally {
                if (holding) slots.release();
                live.remove(id);
                cancelled.remove(id);
            }
        });
    }

    private static PlatformException unwrap(Throwable error) {
        for (Throwable t = error; t != null; t = t.getCause()) {
            if (t instanceof PlatformException) return (PlatformException) t;
            if (t instanceof Refused) return ((Refused) t).reason;
            for (Throwable s : t.getSuppressed()) {
                PlatformException inner = unwrap(s);
                if (inner != null) return inner;
            }
        }
        return null;
    }

    public void abort(String id) {
        cancelled.put(id, true);
        Call call = live.get(id);
        if (call != null) call.cancel();
    }

    /** The page went away: nobody can save these replies any more. */
    public void abortAll() {
        for (String id : new ArrayList<>(live.keySet())) abort(id);
    }

    private void send(String id, Response response, long limit) throws IOException, PlatformException {
        Map<String, Object> head = event(id, "head");
        head.put("status", Math.max(response.code(), 200));
        head.put("statusText", response.message());
        List<Object> headers = new ArrayList<>();
        for (kotlin.Pair<? extends String, ? extends String> pair : response.headers()) {
            List<Object> entry = new ArrayList<>();
            entry.add(pair.getFirst().toLowerCase(Locale.ROOT));
            entry.add(pair.getSecond());
            headers.add(entry);
        }
        head.put("headers", headers);
        events.send(head);
        ResponseBody body = response.body();
        int status = response.code();
        if (body != null && status >= 200 && status != 204 && status != 304) {
            InputStream in = body.byteStream();
            byte[] buffer = new byte[16384];
            long seen = 0;
            int n;
            while ((n = in.read(buffer)) != -1) {
                seen += n;
                if (seen > limit) throw new PlatformException("NETWORK_ERROR", "The response is larger than 25 MB");
                byte[] piece = new byte[n];
                System.arraycopy(buffer, 0, piece, 0, n);
                Map<String, Object> chunk = event(id, "chunk");
                chunk.put("bytes", piece);
                events.send(chunk);
            }
        }
        events.send(event(id, "end"));
    }

    private Response execute(String id, URI uri, String method, Map<String, String> headers, Object body, Checker checker)
            throws IOException, PlatformException {
        String host = Addresses.hostOf(uri);
        if (Addresses.classifyIp(host) != null) checker.check(host);
        Request.Builder builder = new Request.Builder().url(uri.toString());
        for (Map.Entry<String, String> header : headers.entrySet()) builder.header(header.getKey(), header.getValue());
        RequestBody payload = null;
        if (body != null && !method.equals("GET") && !method.equals("HEAD")) {
            byte[] bytes = body instanceof byte[] ? (byte[]) body : String.valueOf(body).getBytes(StandardCharsets.UTF_8);
            payload = RequestBody.create(bytes, null, 0, bytes.length);
        } else if (method.equals("POST") || method.equals("PUT") || method.equals("PATCH")) {
            payload = RequestBody.create(new byte[0], null, 0, 0);
        }
        builder.method(method, payload);
        Call call = base.newBuilder().dns(checkedDns(checker)).build().newCall(builder.build());
        live.put(id, call);
        if (cancelled.containsKey(id)) call.cancel();
        return call.execute();
    }

    private static Map<String, String> headers(Object value) throws PlatformException {
        Map<String, String> out = new LinkedHashMap<>();
        if (value == null) return out;
        for (Map.Entry<String, Object> entry : Codec.map(value).entrySet()) {
            out.put(entry.getKey(), Codec.string(entry.getValue()));
        }
        return out;
    }

    private Response stream(String id, Map<String, Object> request) throws Exception {
        String url = Codec.string(request.get("url"));
        String connectionId = Codec.optString(request, "connectionId");
        Map<String, String> headers = headers(request.get("headers"));
        if (connectionId != null) {
            JSONObject key = secrets.readKey(connectionId);
            String origin = Addresses.originOf(url);
            if (!origin.equals(key.getString("origin"))) {
                throw new PlatformException("ORIGIN_MISMATCH",
                    "This key was saved for " + key.getString("origin") + " and is never sent to " + origin);
            }
            String headerName = key.getString("headerName");
            headers.keySet().removeIf(k -> k.equalsIgnoreCase(headerName));
            headers.put(headerName, key.optString("headerPrefix", "") + key.getString("secret"));
        }
        Addresses.checkPlainHttp(url, null);
        String method = request.get("method") == null ? "GET" : Codec.string(request.get("method"));
        Response response = execute(id, Addresses.parse(url), method, headers, request.get("body"),
            address -> Addresses.checkPlainHttp(url, address));
        if (connectionId != null && isRedirect(response.code())) {
            response.close();
            throw new PlatformException("REDIRECT_BLOCKED", "A request carrying a key was redirected, so it stopped");
        }
        return response;
    }

    private Response addon(String id, Map<String, Object> request) throws Exception {
        String addonId = Codec.string(request.get("addonId"));
        List<String> allowed = new ArrayList<>();
        for (Object entry : Codec.list(request.get("allowed"))) allowed.add(Codec.string(entry));
        Map<String, String> secretHeaders = headers(request.get("secretHeaders"));
        String url = Codec.string(request.get("url"));
        String method = request.get("method") == null ? "GET" : Codec.string(request.get("method"));
        Object body = request.get("body");
        for (int hop = 0; hop < 6; hop++) {
            URI uri = Addresses.parse(url);
            boolean isUserServer = Addresses.checkAddonUrl(url, allowed);
            if (isUserServer) Addresses.checkPlainHttp(url, null);
            Map<String, String> headers = headers(request.get("headers"));
            headers.keySet().removeIf(k -> k.equalsIgnoreCase("cookie"));
            for (Map.Entry<String, String> secret : secretHeaders.entrySet()) {
                JSONObject found = secrets.readAddonSecret(addonId, secret.getValue());
                String host = found.getString("host").toLowerCase(Locale.ROOT);
                if (!host.equals(Addresses.hostWithPort(uri)) && !host.equals(Addresses.hostOf(uri))) {
                    throw new PlatformException("ORIGIN_MISMATCH", "The secret " + secret.getValue() + " belongs to " + found.getString("host"));
                }
                headers.put(secret.getKey(), found.getString("value"));
            }
            String current = url;
            Response response = execute(id, uri, method, headers, body, address -> {
                Addresses.checkAddonResolved(address, isUserServer);
                if (isUserServer) Addresses.checkPlainHttp(current, address);
            });
            String location = response.header("location");
            if (isRedirect(response.code()) && location != null) {
                int status = response.code();
                response.close();
                if (!secretHeaders.isEmpty()) {
                    throw new PlatformException("REDIRECT_BLOCKED", "A request carrying a secret was redirected");
                }
                url = uri.resolve(location).toString();
                if (status == 303 || ((status == 301 || status == 302) && method.equals("POST"))) {
                    method = "GET";
                    body = null;
                }
                continue;
            }
            return response;
        }
        throw new PlatformException("REDIRECT_BLOCKED", "Too many redirects");
    }
}
