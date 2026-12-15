package app.thelazyinn;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "InnUpdater")
public class InnUpdaterPlugin extends Plugin {

    private static final Set<String> ALLOWED_HOSTS = new HashSet<>(Arrays.asList(
        "github.com",
        "www.github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "github-releases.githubusercontent.com"
    ));

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void installApk(final PluginCall call) {
        final String urlStr = call.getString("url");
        final String rawName = call.getString("fileName", "TheLazyInn-update.apk");
        final String expectedSha = call.getString("sha256");
        final String checksumUrl = call.getString("checksumUrl");

        if (urlStr == null || urlStr.isEmpty()) {
            call.reject("Missing update URL");
            return;
        }
        if (!isAllowedUrl(urlStr)) {
            call.reject("Only GitHub release downloads over HTTPS are allowed");
            return;
        }
        if (checksumUrl != null && !checksumUrl.isEmpty() && !isAllowedUrl(checksumUrl)) {
            call.reject("Only GitHub checksum downloads over HTTPS are allowed");
            return;
        }

        final Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.getPackageManager().canRequestPackageInstalls()) {
            Intent permIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + context.getPackageName())
            );
            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(permIntent);
            JSObject result = new JSObject();
            result.put("status", "permission-requested");
            call.resolve(result);
            return;
        }

        final String safeName = new File(rawName).getName();
        executor.execute(() -> {
            File partFile = null;
            try {
                File dir = new File(context.getCacheDir(), "updates");
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IllegalStateException("Could not create update cache folder");
                }
                File finalFile = new File(dir, safeName);
                partFile = new File(dir, safeName + ".part");

                HttpURLConnection conn = openWithRedirects(urlStr, 5);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    throw new IllegalStateException("Download failed with HTTP " + status);
                }

                long total = conn.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] buffer = new byte[16384];
                long received = 0;
                int lastPercent = -1;

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(partFile)) {
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        digest.update(buffer, 0, read);
                        received += read;
                        if (total > 0) {
                            int percent = (int) Math.min(99, (received * 100L) / total);
                            if (percent != lastPercent) {
                                lastPercent = percent;
                                emitProgress("downloading", percent);
                            }
                        }
                    }
                } finally {
                    conn.disconnect();
                }

                emitProgress("verifying", 99);
                String resolvedSha = expectedSha;
                if ((resolvedSha == null || resolvedSha.isEmpty()) && checksumUrl != null && !checksumUrl.isEmpty()) {
                    resolvedSha = fetchExpectedChecksum(checksumUrl, safeName);
                    if (resolvedSha == null) {
                        partFile.delete();
                        call.reject("Could not find " + safeName + " in SHA256SUMS.txt");
                        return;
                    }
                }
                String actualSha = toHex(digest.digest());
                if (resolvedSha != null && !resolvedSha.isEmpty() && !actualSha.equalsIgnoreCase(resolvedSha)) {
                    partFile.delete();
                    call.reject("Downloaded APK checksum did not match SHA256SUMS.txt");
                    return;
                }

                if (finalFile.exists()) {
                    finalFile.delete();
                }
                if (!partFile.renameTo(finalFile)) {
                    throw new IllegalStateException("Could not finalize downloaded APK");
                }
                partFile = null;

                emitProgress("opened", 100);
                Uri apkUri = FileProvider.getUriForFile(
                    context,
                    context.getPackageName() + ".fileprovider",
                    finalFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(installIntent);

                JSObject result = new JSObject();
                result.put("status", "installing");
                call.resolve(result);
            } catch (Exception error) {
                if (partFile != null && partFile.exists()) {
                    partFile.delete();
                }
                call.reject(error.getMessage() != null ? error.getMessage() : "Update failed");
            }
        });
    }

    private void emitProgress(String stage, int percent) {
        JSObject data = new JSObject();
        data.put("stage", stage);
        data.put("percent", percent);
        notifyListeners("progress", data);
    }

    private static boolean isAllowedUrl(String value) {
        try {
            URI uri = URI.create(value);
            return "https".equalsIgnoreCase(uri.getScheme())
                && uri.getHost() != null
                && ALLOWED_HOSTS.contains(uri.getHost().toLowerCase(Locale.US));
        } catch (Exception ignored) {
            return false;
        }
    }

    private static HttpURLConnection openWithRedirects(String urlStr, int maxRedirects) throws Exception {
        String current = urlStr;
        for (int i = 0; i <= maxRedirects; i++) {
            if (!isAllowedUrl(current)) {
                throw new SecurityException("Blocked redirect to untrusted host");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "TheLazyInn");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String next = conn.getHeaderField("Location");
                conn.disconnect();
                if (next == null || next.isEmpty()) {
                    throw new IllegalStateException("Redirect missing Location header");
                }
                current = next;
                continue;
            }
            return conn;
        }
        throw new IllegalStateException("Too many redirects while downloading update");
    }

    private static String fetchExpectedChecksum(String checksumUrl, String fileName) throws Exception {
        HttpURLConnection conn = openWithRedirects(checksumUrl, 5);
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new IllegalStateException("Checksum download failed with HTTP " + code);
            }
            try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            )) {
                String line;
                while ((line = reader.readLine()) != null) {
                    String trimmed = line.trim();
                    if (trimmed.length() < 66) continue;
                    String hash = trimmed.substring(0, 64);
                    if (!hash.matches("^[0-9a-fA-F]{64}$")) continue;
                    String rest = trimmed.substring(64).trim();
                    if (rest.startsWith("*")) rest = rest.substring(1).trim();
                    if (new File(rest).getName().equals(fileName)) {
                        return hash.toLowerCase(Locale.US);
                    }
                }
            }
            return null;
        } finally {
            conn.disconnect();
        }
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }
}
