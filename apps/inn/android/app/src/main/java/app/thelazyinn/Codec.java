package app.thelazyinn;

import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** JSON from the page to plain Java values and back. Bytes travel as `{ "$bytes": base64 }`. */
public final class Codec {
    private Codec() {}

    private static final String BYTES = "$bytes";

    public static Object fromJson(Object value) throws JSONException {
        if (value == null || value == JSONObject.NULL) return null;
        if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            List<Object> out = new ArrayList<>(array.length());
            for (int i = 0; i < array.length(); i++) out.add(fromJson(array.get(i)));
            return out;
        }
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject) value;
            if (object.length() == 1 && object.has(BYTES) && object.get(BYTES) instanceof String) {
                return Base64.getDecoder().decode(object.getString(BYTES));
            }
            Map<String, Object> out = new LinkedHashMap<>();
            for (java.util.Iterator<String> it = object.keys(); it.hasNext(); ) {
                String key = it.next();
                out.put(key, fromJson(object.get(key)));
            }
            return out;
        }
        return value;
    }

    public static Object toJson(Object value) throws JSONException {
        if (value == null) return JSONObject.NULL;
        if (value instanceof byte[]) {
            return new JSONObject().put(BYTES, Base64.getEncoder().encodeToString((byte[]) value));
        }
        if (value instanceof List) {
            JSONArray out = new JSONArray();
            for (Object item : (List<?>) value) out.put(toJson(item));
            return out;
        }
        if (value instanceof Map) {
            JSONObject out = new JSONObject();
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                out.put(String.valueOf(entry.getKey()), toJson(entry.getValue()));
            }
            return out;
        }
        return value;
    }

    public static Map<String, Object> map(Object value) throws PlatformException {
        if (!(value instanceof Map)) throw new PlatformException("DB_ERROR", "Expected an object");
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
            out.put(String.valueOf(entry.getKey()), entry.getValue());
        }
        return out;
    }

    public static List<Object> list(Object value) throws PlatformException {
        if (value == null) return new ArrayList<>();
        if (!(value instanceof List)) throw new PlatformException("DB_ERROR", "Expected a list");
        return new ArrayList<Object>((List<?>) value);
    }

    public static String string(Object value) throws PlatformException {
        if (value instanceof String) return (String) value;
        throw new PlatformException("DB_ERROR", "Expected text");
    }

    public static String optString(Map<String, Object> map, String key) throws PlatformException {
        Object value = map.get(key);
        return value == null ? null : string(value);
    }
}
