package app.thelazyinn;

import java.net.URI;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Where an address leads, and the rules on plain http and addon hosts. Mirrors `net.ts` and `addon-net.ts`. */
public final class Addresses {
    private Addresses() {}

    public static final String LOOPBACK = "loopback";
    public static final String HOME = "home";
    public static final String PUBLIC = "public";

    private static final Pattern MAPPED = Pattern.compile("^(?:0{0,4}:){0,4}:?(?:0{0,4}:)?ffff:(.+)$");
    private static final Pattern NAT64 = Pattern.compile("^64:ff9b::(.+)$");
    private static final Pattern HEX_PAIR = Pattern.compile("^([0-9a-f]{1,4}):([0-9a-f]{1,4})$");
    private static final Pattern ZERO_LOOPBACK = Pattern.compile("^(0{1,4}:){7}0{0,3}[01]$");

    private static int[] parseIpv4(String host) {
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4) return null;
        int[] out = new int[4];
        for (int i = 0; i < 4; i++) {
            if (!parts[i].matches("\\d{1,3}")) return null;
            out[i] = Integer.parseInt(parts[i]);
            if (out[i] > 255) return null;
        }
        return out;
    }

    private static String mappedIpv4(String host) {
        Matcher m = MAPPED.matcher(host);
        String tail = m.matches() ? m.group(1) : null;
        if (tail == null) {
            Matcher n = NAT64.matcher(host);
            tail = n.matches() ? n.group(1) : null;
        }
        if (tail == null) return null;
        if (parseIpv4(tail) != null) return tail;
        Matcher hex = HEX_PAIR.matcher(tail);
        if (!hex.matches()) return null;
        int hi = Integer.parseInt(hex.group(1), 16);
        int lo = Integer.parseInt(hex.group(2), 16);
        return (hi >> 8) + "." + (hi & 255) + "." + (lo >> 8) + "." + (lo & 255);
    }

    /** Classifies a literal IP address. Returns null for names. */
    public static String classifyIp(String address) {
        String host = address.replaceAll("^\\[|\\]$", "").toLowerCase(Locale.ROOT);
        String mapped = mappedIpv4(host);
        int[] v4 = parseIpv4(mapped != null ? mapped : host);
        if (v4 != null) {
            int a = v4[0];
            int b = v4[1];
            if (a == 127 || a == 0) return LOOPBACK;
            if (a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168)) return HOME;
            if (a == 169 && b == 254) return HOME;
            if (a == 100 && b >= 64 && b <= 127) return HOME;
            return PUBLIC;
        }
        if (!host.contains(":")) return null;
        if (host.equals("::1") || host.equals("::") || ZERO_LOOPBACK.matcher(host).matches()) return LOOPBACK;
        if (host.matches("^f[cd][0-9a-f]{2}:.*") || host.matches("^fe[89ab][0-9a-f]:.*")) return HOME;
        return PUBLIC;
    }

    /** Classifies a host before name lookup. Names other than localhost and *.local count as public. */
    public static String classifyHost(String hostname) {
        String host = hostname.toLowerCase(Locale.ROOT).replaceAll("\\.$", "");
        String ip = classifyIp(host);
        if (ip != null) return ip;
        if (host.equals("localhost") || host.endsWith(".localhost")) return LOOPBACK;
        if (host.endsWith(".local") || host.endsWith(".home.arpa")) return HOME;
        return PUBLIC;
    }

    public static URI parse(String url) throws PlatformException {
        URI uri;
        try {
            uri = new URI(url);
        } catch (Exception e) {
            throw new PlatformException("NETWORK_ERROR", "Not a valid address: " + url, e);
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            throw new PlatformException("INSECURE_ADDRESS", "Only http and https addresses are allowed: " + url);
        }
        if (uri.getHost() == null || uri.getRawUserInfo() != null) {
            throw new PlatformException("NETWORK_ERROR", "Not a valid address: " + url);
        }
        return uri;
    }

    /** The host without IPv6 brackets. */
    public static String hostOf(URI uri) {
        return uri.getHost().replaceAll("^\\[|\\]$", "").toLowerCase(Locale.ROOT);
    }

    /** As the web's `URL.origin`: scheme, host and a port only when it isn't the default. */
    public static String originOf(String url) throws PlatformException {
        URI uri = parse(url);
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        int port = uri.getPort();
        boolean defaultPort = port == -1 || (scheme.equals("http") && port == 80) || (scheme.equals("https") && port == 443);
        return scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT) + (defaultPort ? "" : ":" + port);
    }

    /** Host and port as the web's `URL.host`. */
    public static String hostWithPort(URI uri) throws PlatformException {
        String origin = originOf(uri.toString());
        return origin.substring(origin.indexOf("://") + 3);
    }

    /** Plain http only for this device and the home network. `resolved` is the address actually connected to. */
    public static void checkPlainHttp(String url, String resolved) throws PlatformException {
        URI uri = parse(url);
        if (uri.getScheme().equalsIgnoreCase("https")) return;
        String kind = resolved != null
            ? (classifyIp(resolved) == null ? PUBLIC : classifyIp(resolved))
            : classifyHost(hostOf(uri));
        if (kind.equals(PUBLIC)) {
            throw new PlatformException("INSECURE_ADDRESS",
                "Plain http is only allowed on this device and the home network: " + hostWithPort(uri));
        }
    }

    /** Whether the addon may reach this url; true when it is a server the user typed. */
    public static boolean checkAddonUrl(String url, List<String> allowed) throws PlatformException {
        URI uri = parse(url);
        String origin = originOf(url);
        for (String entry : allowed) {
            if (entry.contains("://") && entry.replaceAll("/$", "").equals(origin)) return true;
        }
        if (!uri.getScheme().equalsIgnoreCase("https")) {
            throw new PlatformException("INSECURE_ADDRESS", "Addons may only use https: " + origin);
        }
        String host = hostOf(uri);
        boolean listed = false;
        for (String entry : allowed) {
            if (!entry.contains("://") && entry.toLowerCase(Locale.ROOT).equals(host)) listed = true;
        }
        if (!listed) throw new PlatformException("ORIGIN_MISMATCH", "This addon is not allowed to reach " + host);
        if (!classifyHost(host).equals(PUBLIC)) {
            throw new PlatformException("INSECURE_ADDRESS", "Addons can't reach this device or the home network: " + host);
        }
        return false;
    }

    /** After name lookup: an approved public host must not lead to a home or local address. */
    public static void checkAddonResolved(String address, boolean isUserServer) throws PlatformException {
        if (isUserServer) return;
        String kind = classifyIp(address);
        if (kind != null && !kind.equals(PUBLIC)) {
            throw new PlatformException("INSECURE_ADDRESS",
                "This address leads to the home network, which addons can't reach: " + address);
        }
    }
}
