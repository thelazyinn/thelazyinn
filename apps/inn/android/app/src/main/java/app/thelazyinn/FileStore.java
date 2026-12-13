package app.thelazyinn;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Files stored under their SHA-256 hash in one folder, as `nodeFileStore`. */
public final class FileStore {
    private final File dir;

    public FileStore(File dir) {
        this.dir = dir;
    }

    private File path(String hash) throws PlatformException {
        if (hash == null || !hash.matches("[0-9a-f]{64}")) {
            throw new PlatformException("STORAGE_UNAVAILABLE", "Not a file hash: " + hash);
        }
        return new File(dir, hash);
    }

    public synchronized String put(byte[] bytes) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest(bytes)) hex.append(String.format("%02x", b & 0xff));
        String hash = hex.toString();
        dir.mkdirs();
        File target = path(hash);
        if (target.exists()) {
            target.setLastModified(System.currentTimeMillis());
            return hash;
        }
        File temp = new File(dir, "." + UUID.randomUUID() + ".part");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(bytes);
            out.getFD().sync();
        }
        if (!temp.renameTo(target)) {
            temp.delete();
            throw new PlatformException("STORAGE_FULL", "Could not save a file");
        }
        return hash;
    }

    public byte[] get(String hash) throws PlatformException, IOException {
        File file = path(hash);
        return file.exists() ? Files.readAllBytes(file.toPath()) : null;
    }

    public void delete(String hash) throws PlatformException {
        path(hash).delete();
    }

    public List<Map<String, Object>> list() {
        List<Map<String, Object>> out = new ArrayList<>();
        File[] files = dir.listFiles();
        if (files == null) return out;
        for (File file : files) {
            String name = file.getName();
            if (name.startsWith(".") && name.endsWith(".part")) {
                if (System.currentTimeMillis() - file.lastModified() > 60_000) file.delete();
                continue;
            }
            if (!name.matches("[0-9a-f]{64}")) continue;
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("hash", name);
            entry.put("bytes", file.length());
            entry.put("modifiedAt", file.lastModified());
            out.add(entry);
        }
        return out;
    }
}
