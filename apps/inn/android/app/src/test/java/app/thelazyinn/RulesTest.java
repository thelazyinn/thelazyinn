package app.thelazyinn;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** The same cases as the TypeScript tests, so both device layers apply one set of rules. */
public class RulesTest {
    interface Action {
        void run() throws Exception;
    }

    static void expectCode(String code, Action action) {
        try {
            action.run();
        } catch (PlatformException error) {
            assertEquals(code, error.code);
            return;
        } catch (Exception other) {
            fail("Expected " + code + " but got " + other);
        }
        fail("Expected " + code + ", but it succeeded");
    }

    @Test
    public void classifiesAddresses() {
        String[][] table = {
            {"127.0.0.1", "loopback"}, {"0.0.0.0", "loopback"}, {"::1", "loopback"}, {"::", "loopback"},
            {"[::1]", "loopback"}, {"0:0:0:0:0:0:0:1", "loopback"},
            {"10.1.2.3", "home"}, {"172.16.0.1", "home"}, {"172.31.255.255", "home"}, {"192.168.1.5", "home"},
            {"169.254.1.1", "home"}, {"100.64.0.1", "home"}, {"fd12::1", "home"}, {"fe80::1", "home"},
            {"::ffff:192.168.1.5", "home"}, {"::ffff:c0a8:0105", "home"}, {"64:ff9b::10.0.0.1", "home"},
            {"::ffff:127.0.0.1", "loopback"}, {"8.8.8.8", "public"}, {"172.32.0.1", "public"},
            {"2606:4700::1111", "public"}, {"100.128.0.1", "public"},
        };
        for (String[] row : table) assertEquals(row[0], row[1], Addresses.classifyIp(row[0]));
        assertNull(Addresses.classifyIp("example.com"));
        assertEquals("loopback", Addresses.classifyHost("localhost"));
        assertEquals("loopback", Addresses.classifyHost("app.localhost."));
        assertEquals("home", Addresses.classifyHost("printer.local"));
        assertEquals("public", Addresses.classifyHost("example.com"));
    }

    @Test
    public void appliesThePlainHttpRule() throws Exception {
        Addresses.checkPlainHttp("https://example.com/v1", null);
        Addresses.checkPlainHttp("http://192.168.1.5:8080/v1", null);
        Addresses.checkPlainHttp("http://localhost:11434/api", null);
        expectCode("INSECURE_ADDRESS", () -> Addresses.checkPlainHttp("http://example.com/v1", null));
        expectCode("INSECURE_ADDRESS", () -> Addresses.checkPlainHttp("http://box.local/v1", "8.8.8.8"));
        expectCode("INSECURE_ADDRESS", () -> Addresses.checkPlainHttp("ftp://example.com/", null));
        expectCode("NETWORK_ERROR", () -> Addresses.checkPlainHttp("http://user:pw@192.168.1.5/", null));
    }

    @Test
    public void writesOriginsAsTheWebDoes() throws Exception {
        assertEquals("https://api.example.com", Addresses.originOf("https://API.example.com:443/v1?x=1"));
        assertEquals("http://192.168.1.5:8080", Addresses.originOf("http://192.168.1.5:8080/v1"));
        assertEquals("http://[::1]:8080", Addresses.originOf("http://[::1]:8080/"));
    }

    @Test
    public void limitsAddonsToTheirHosts() throws Exception {
        List<String> allowed = Arrays.asList("api.example.com", "http://192.168.1.5:8080");
        assertFalse(Addresses.checkAddonUrl("https://api.example.com/x", allowed));
        assertTrue(Addresses.checkAddonUrl("http://192.168.1.5:8080/x", allowed));
        expectCode("ORIGIN_MISMATCH", () -> Addresses.checkAddonUrl("https://other.example.com/", allowed));
        expectCode("INSECURE_ADDRESS", () -> Addresses.checkAddonUrl("http://api.example.com/", allowed));
        expectCode("INSECURE_ADDRESS", () -> Addresses.checkAddonUrl("https://10.0.0.1/", Collections.singletonList("10.0.0.1")));
        expectCode("INSECURE_ADDRESS", () -> Addresses.checkAddonResolved("192.168.1.1", false));
        Addresses.checkAddonResolved("192.168.1.1", true);
        Addresses.checkAddonResolved("93.184.216.34", false);
    }

    @Test
    public void guardsDatabaseStatements() throws Exception {
        for (String ok : new String[] {
            "SELECT * FROM t", "INSERT INTO t VALUES (';')", "SELECT 1; -- trailing", "PRAGMA user_version",
            "PRAGMA user_version = 3", "PRAGMA foreign_key_check", "PRAGMA table_info(\"messages\")",
            "CREATE TRIGGER x AFTER INSERT ON t BEGIN UPDATE t SET y = 1; DELETE FROM u; END",
            "SELECT '[' || x || ']' FROM t",
        }) {
            SqlGuard.check(ok);
        }
        for (String bad : new String[] {
            "ATTACH '/data/other.db' AS o", "  attach 'x' as y", "DETACH o", "VACUUM", "VACUUM INTO '/sdcard/x.db'",
            "PRAGMA foreign_keys = OFF", "PRAGMA secure_delete = 0", "/* hi */ PRAGMA writable_schema = 1",
            "SELECT 1; ATTACH 'x' AS y", "SELECT 1; SELECT 2",
        }) {
            expectCode("DB_ERROR", () -> SqlGuard.check(bad));
        }
    }

    @Test
    public void carriesBytesThroughJson() throws Exception {
        byte[] bytes = new byte[300];
        for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) i;
        Object json = Codec.toJson(Arrays.asList("x", bytes, null));
        Object back = Codec.fromJson(new JSONArray(json.toString()));
        List<Object> list = Codec.list(back);
        assertEquals("x", list.get(0));
        assertArrayEquals(bytes, (byte[]) list.get(1));
        assertNull(list.get(2));
        Map<String, Object> map = Codec.map(Codec.fromJson(new JSONObject("{\"$bytes\":\"AAE=\",\"other\":1}")));
        assertEquals(2, map.size());
    }
}
