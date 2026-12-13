package app.thelazyinn;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * One AES-256-GCM file holding AI keys and addon secrets, in the `lazyinn-vault/1` format of
 * `vault-core.ts`. Without a passphrase the key lives in the Android Keystore and never leaves it.
 * Nothing here hands a secret to the page.
 */
public final class Vault {
    private static final String ALIAS = "lazyinn-vault";
    private static final int ITERATIONS = 600_000;
    private final AtomicFile file;
    private SecretKey key;
    private JSONObject kdf;
    private JSONObject data;
    private boolean loaded;

    public Vault(File file) {
        this.file = new AtomicFile(file);
    }

    private static JSONObject empty() throws Exception {
        return new JSONObject().put("connections", new JSONObject()).put("addons", new JSONObject());
    }

    private SecretKey deviceKey(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        if (!create) return null;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    private void removeDeviceKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) store.deleteEntry(ALIAS);
    }

    private static SecretKey passphraseKey(String passphrase, byte[] salt, int iterations) throws Exception {
        PBEKeySpec spec = new PBEKeySpec(passphrase.toCharArray(), salt, iterations, 256);
        byte[] raw = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        spec.clearPassword();
        return new SecretKeySpec(raw, "AES");
    }

    private JSONObject readFile() throws Exception {
        if (!file.getBaseFile().exists()) return null;
        return new JSONObject(new String(file.readFully(), StandardCharsets.UTF_8));
    }

    private static JSONObject decrypt(JSONObject stored, SecretKey key) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, Base64.decode(stored.getString("iv"), Base64.DEFAULT)));
        byte[] plain = cipher.doFinal(Base64.decode(stored.getString("data"), Base64.DEFAULT));
        return new JSONObject(new String(plain, StandardCharsets.UTF_8));
    }

    private void load() throws Exception {
        if (loaded) return;
        JSONObject stored = readFile();
        if (stored == null) {
            kdf = null;
            data = empty();
            key = deviceKey(true);
            loaded = true;
            return;
        }
        if (!"lazyinn-vault/1".equals(stored.optString("format"))) {
            throw new PlatformException("DB_ERROR", "The key vault file has an unknown format");
        }
        kdf = stored.isNull("kdf") ? null : stored.getJSONObject("kdf");
        if (kdf == null) {
            SecretKey device = deviceKey(false);
            if (device == null) throw new PlatformException("SECRET_NOT_FOUND", "The key vault's device key is missing");
            key = device;
            data = decrypt(stored, device);
        }
        loaded = true;
    }

    private void save() throws Exception {
        if (key == null || data == null) throw new PlatformException("VAULT_LOCKED", "The key vault is locked");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        byte[] iv;
        if (kdf == null) {
            cipher.init(Cipher.ENCRYPT_MODE, key);
            iv = cipher.getIV();
        } else {
            iv = new byte[12];
            new SecureRandom().nextBytes(iv);
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
        }
        byte[] sealed = cipher.doFinal(data.toString().getBytes(StandardCharsets.UTF_8));
        JSONArray ids = new JSONArray();
        for (Iterator<String> it = data.getJSONObject("connections").keys(); it.hasNext(); ) ids.put(it.next());
        JSONObject stored = new JSONObject()
            .put("format", "lazyinn-vault/1")
            .put("kdf", kdf == null ? JSONObject.NULL : kdf)
            .put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
            .put("data", Base64.encodeToString(sealed, Base64.NO_WRAP))
            .put("connectionIds", ids);
        FileOutputStream out = file.startWrite();
        try {
            out.write(stored.toString().getBytes(StandardCharsets.UTF_8));
            file.finishWrite(out);
        } catch (Exception error) {
            file.failWrite(out);
            throw error;
        }
    }

    private JSONObject unlocked() throws PlatformException {
        if (data == null) throw new PlatformException("VAULT_LOCKED", "Unlock saved keys with your passphrase first");
        return data;
    }

    public synchronized String status() throws Exception {
        load();
        if (kdf == null) return "no-passphrase";
        return data != null ? "unlocked" : "locked";
    }

    public synchronized void unlock(String passphrase) throws Exception {
        load();
        if (kdf == null || data != null) return;
        JSONObject stored = readFile();
        if (stored == null) throw new PlatformException("SECRET_NOT_FOUND", "The key vault file is missing");
        SecretKey candidate = passphraseKey(passphrase, Base64.decode(kdf.getString("salt"), Base64.DEFAULT), kdf.getInt("iterations"));
        try {
            data = decrypt(stored, candidate);
        } catch (Exception error) {
            throw new PlatformException("WRONG_PASSPHRASE", "That passphrase is not right", error);
        }
        key = candidate;
    }

    public synchronized void setPassphrase(String passphrase) throws Exception {
        load();
        unlocked();
        if (passphrase == null) {
            kdf = null;
            key = deviceKey(true);
            save();
            return;
        }
        if (passphrase.isEmpty()) throw new PlatformException("WRONG_PASSPHRASE", "A passphrase can't be empty");
        byte[] salt = new byte[16];
        new SecureRandom().nextBytes(salt);
        kdf = new JSONObject().put("salt", Base64.encodeToString(salt, Base64.NO_WRAP)).put("iterations", ITERATIONS);
        key = passphraseKey(passphrase, salt, ITERATIONS);
        save();
        removeDeviceKey();
    }

    public synchronized void reset() throws Exception {
        file.delete();
        removeDeviceKey();
        loaded = false;
        data = null;
        key = null;
        load();
    }

    public synchronized void saveSecret(String connectionId, Map<String, Object> saved) throws Exception {
        load();
        JSONObject entry = new JSONObject();
        for (String field : new String[] {"secret", "origin", "headerName", "headerPrefix"}) {
            Object value = saved.get(field);
            if (value != null) entry.put(field, Codec.string(value));
        }
        if (!entry.has("secret") || !entry.has("origin") || !entry.has("headerName")) {
            throw new PlatformException("SECRET_NOT_FOUND", "A saved key needs its secret, origin and header");
        }
        unlocked().getJSONObject("connections").put(connectionId, entry);
        save();
    }

    public synchronized boolean hasSecret(String connectionId) throws Exception {
        load();
        if (data == null) {
            JSONObject stored = readFile();
            if (stored == null) return false;
            JSONArray ids = stored.optJSONArray("connectionIds");
            for (int i = 0; ids != null && i < ids.length(); i++) if (connectionId.equals(ids.optString(i))) return true;
            return false;
        }
        return data.getJSONObject("connections").has(connectionId);
    }

    public synchronized void deleteSecret(String connectionId) throws Exception {
        load();
        unlocked().getJSONObject("connections").remove(connectionId);
        save();
    }

    /** Native code only. Never returned to the page. */
    public synchronized JSONObject readKey(String connectionId) throws Exception {
        load();
        JSONObject found = unlocked().getJSONObject("connections").optJSONObject(connectionId);
        if (found == null) throw new PlatformException("SECRET_NOT_FOUND", "No key is saved for this connection");
        return found;
    }

    public synchronized void setAddonSecret(String addonId, String name, String value, String host) throws Exception {
        load();
        JSONObject addons = unlocked().getJSONObject("addons");
        JSONObject secrets = addons.optJSONObject(addonId);
        if (secrets == null) secrets = new JSONObject();
        secrets.put(name, new JSONObject().put("value", value).put("host", host));
        addons.put(addonId, secrets);
        save();
    }

    public synchronized List<Map<String, Object>> listAddonSecrets(String addonId) throws Exception {
        load();
        List<Map<String, Object>> out = new ArrayList<>();
        JSONObject secrets = unlocked().getJSONObject("addons").optJSONObject(addonId);
        if (secrets == null) return out;
        for (Iterator<String> it = secrets.keys(); it.hasNext(); ) {
            String name = it.next();
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("name", name);
            entry.put("host", secrets.getJSONObject(name).getString("host"));
            out.add(entry);
        }
        return out;
    }

    public synchronized void deleteAddonSecret(String addonId, String name) throws Exception {
        load();
        JSONObject addons = unlocked().getJSONObject("addons");
        if (name == null) addons.remove(addonId);
        else if (addons.optJSONObject(addonId) != null) addons.getJSONObject(addonId).remove(name);
        save();
    }

    /** Native code only. */
    public synchronized JSONObject readAddonSecret(String addonId, String name) throws Exception {
        load();
        JSONObject secrets = unlocked().getJSONObject("addons").optJSONObject(addonId);
        JSONObject found = secrets == null ? null : secrets.optJSONObject(name);
        if (found == null) throw new PlatformException("SECRET_NOT_FOUND", "The addon secret " + name + " is not set");
        return found;
    }
}
