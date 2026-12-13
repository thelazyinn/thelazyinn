package app.thelazyinn;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Requests against a server on this computer, which counts as this device. */
public class FetcherTest {
    private HttpServer server;
    private String base;
    private final LinkedBlockingQueue<Map<String, Object>> events = new LinkedBlockingQueue<>();
    private final List<String> seenAuth = new ArrayList<>();
    private final List<String> seenCookies = new ArrayList<>();
    private final CountDownLatch release = new CountDownLatch(1);

    private final Fetcher fetcher = new Fetcher(new Fetcher.Secrets() {
        @Override
        public JSONObject readKey(String id) throws Exception {
            if (!id.equals("c1")) throw new PlatformException("SECRET_NOT_FOUND", "No key");
            return new JSONObject().put("secret", "sk-test").put("origin", base).put("headerName", "Authorization").put("headerPrefix", "Bearer ");
        }

        @Override
        public JSONObject readAddonSecret(String addonId, String name) throws Exception {
            return new JSONObject().put("value", "v").put("host", "127.0.0.1");
        }
    }, events::add);

    @Before
    public void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            seenAuth.add(String.valueOf(exchange.getRequestHeaders().getFirst("Authorization")));
            seenCookies.add(String.valueOf(exchange.getRequestHeaders().getFirst("Cookie")));
            String path = exchange.getRequestURI().getPath();
            if (path.equals("/redirect")) {
                exchange.getResponseHeaders().add("Location", "/ok");
                exchange.sendResponseHeaders(302, -1);
                exchange.close();
                return;
            }
            exchange.getResponseHeaders().add("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            OutputStream out = exchange.getResponseBody();
            out.write("data: one\n\n".getBytes(StandardCharsets.UTF_8));
            out.flush();
            if (path.equals("/stall")) {
                try {
                    release.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
            }
            out.write("data: two\n\n".getBytes(StandardCharsets.UTF_8));
            out.close();
        });
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @After
    public void stop() {
        release.countDown();
        server.stop(0);
    }

    private Map<String, Object> request(String id, String kind, String url) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", id);
        out.put("kind", kind);
        out.put("url", url);
        return out;
    }

    private Map<String, Object> next() throws InterruptedException {
        Map<String, Object> event = events.poll(10, TimeUnit.SECONDS);
        if (event == null) throw new AssertionError("No event arrived");
        return event;
    }

    private String body(String id) throws Exception {
        ByteArrayOutputStream text = new ByteArrayOutputStream();
        for (;;) {
            Map<String, Object> event = next();
            assertEquals(id, event.get("id"));
            if (event.get("type").equals("end")) return text.toString("UTF-8");
            if (event.get("type").equals("error")) throw new AssertionError(event.toString());
            if (event.get("type").equals("chunk")) text.write((byte[]) event.get("bytes"));
        }
    }

    private Map<String, Object> errorOf(Map<String, Object> event) throws PlatformException {
        assertEquals("error", event.get("type"));
        return Codec.map(event.get("error"));
    }

    @Test
    public void streamsWithTheSavedKey() throws Exception {
        Map<String, Object> req = request("a", "stream", base + "/chat");
        req.put("connectionId", "c1");
        req.put("method", "POST");
        req.put("body", "{}");
        Map<String, Object> headers = new LinkedHashMap<>();
        headers.put("authorization", "Bearer page-supplied");
        req.put("headers", headers);
        fetcher.start(req);
        Map<String, Object> head = next();
        assertEquals("head", head.get("type"));
        assertEquals(200, head.get("status"));
        assertEquals("data: one\n\ndata: two\n\n", body("a"));
        assertEquals(Arrays.asList("Bearer sk-test"), seenAuth);
    }

    @Test
    public void neverSendsAKeyElsewhereOrAfterARedirect() throws Exception {
        Map<String, Object> wrong = request("b", "stream", "http://localhost:" + server.getAddress().getPort() + "/chat");
        wrong.put("connectionId", "c1");
        fetcher.start(wrong);
        assertEquals("ORIGIN_MISMATCH", errorOf(next()).get("code"));

        Map<String, Object> moved = request("c", "stream", base + "/redirect");
        moved.put("connectionId", "c1");
        fetcher.start(moved);
        assertEquals("REDIRECT_BLOCKED", errorOf(next()).get("code"));
    }

    @Test
    public void refusesPlainHttpToThePublicInternet() throws Exception {
        fetcher.start(request("d", "stream", "http://8.8.8.8/v1"));
        assertEquals("INSECURE_ADDRESS", errorOf(next()).get("code"));
        assertTrue(seenAuth.isEmpty());
    }

    @Test
    public void cancelsMidReply() throws Exception {
        fetcher.start(request("e", "stream", base + "/stall"));
        assertEquals("head", next().get("type"));
        assertEquals("chunk", next().get("type"));
        fetcher.abort("e");
        Map<String, Object> failure = errorOf(next());
        assertEquals("AbortError", failure.get("name"));
    }

    @Test
    public void keepsAddonsToTheirOwnHosts() throws Exception {
        Map<String, Object> req = request("f", "addon", base + "/x");
        req.put("addonId", "test.addon");
        req.put("allowed", Arrays.asList("api.example.com"));
        fetcher.start(req);
        assertEquals("INSECURE_ADDRESS", errorOf(next()).get("code"));

        Map<String, Object> user = request("g", "addon", base + "/redirect");
        user.put("addonId", "test.addon");
        user.put("allowed", Arrays.asList(base));
        Map<String, Object> headers = new LinkedHashMap<>();
        headers.put("Cookie", "session=1");
        user.put("headers", headers);
        fetcher.start(user);
        assertEquals("head", next().get("type"));
        assertEquals("data: one\n\ndata: two\n\n", body("g"));
        assertFalse(seenCookies.contains("session=1"));
        assertEquals(2, seenCookies.size());
    }
}
