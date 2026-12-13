package app.thelazyinn;

import android.database.Cursor;
import android.database.SQLException;
import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import net.zetetic.database.sqlcipher.SQLiteDatabase;

/**
 * The database rules of `DbHostCore` (packages/platform/src/db-host.ts) on Android: `query` is
 * read-only, `batch` commits all or nothing, and the database is replaced only by promoting a
 * checked work copy named in the small `meta` database. Every call runs on one thread.
 */
public final class DbHost {
    private static final String META = "meta";
    private final File dir;
    private SQLiteDatabase meta;
    private SQLiteDatabase main;
    private SQLiteDatabase work;
    private String workName;

    public DbHost(File dir) {
        this.dir = dir;
        System.loadLibrary("sqlcipher");
    }

    private File fileOf(String name) {
        return new File(dir, name + ".db");
    }

    private SQLiteDatabase openFile(String name) {
        dir.mkdirs();
        return SQLiteDatabase.openOrCreateDatabase(fileOf(name), "", null, null);
    }

    private void remove(String name) {
        SQLiteDatabase.deleteDatabase(fileOf(name));
    }

    private static PlatformException dbError(Throwable error, String what) {
        if (error instanceof PlatformException) return (PlatformException) error;
        String message = String.valueOf(error.getMessage());
        if (message.matches("(?is).*(SQLITE_FULL|database or disk is full).*")) {
            return new PlatformException("STORAGE_FULL", what + ": " + message, error);
        }
        return new PlatformException("DB_ERROR", what + ": " + message, error);
    }

    private static void inTransaction(SQLiteDatabase db, Runnable body) {
        db.beginTransactionNonExclusive();
        try {
            body.run();
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public synchronized Map<String, Object> open() throws PlatformException {
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("persistent", true);
        if (main != null) return answer;
        try {
            meta = openFile(META);
            meta.execSQL("CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('current','work','safety')), reason TEXT NOT NULL, createdAt INTEGER NOT NULL) STRICT");
            inTransaction(meta, () -> {
                meta.execSQL("DELETE FROM files WHERE role = 'work'");
                if (currentName() == null) {
                    meta.execSQL("INSERT INTO files VALUES (?, 'current', 'setup', ?)",
                        new Object[] {"db-" + UUID.randomUUID(), System.currentTimeMillis()});
                }
            });
            List<String> known = new ArrayList<>();
            for (Map<String, Object> row : rows()) known.add((String) row.get("name"));
            String[] names = dir.list();
            if (names != null) {
                for (String file : names) {
                    if (!file.endsWith(".db")) continue;
                    String name = file.substring(0, file.length() - 3);
                    if (!name.equals(META) && !known.contains(name)) remove(name);
                }
            }
            main = connect(requireCurrent(), true);
            return answer;
        } catch (Exception error) {
            close();
            throw dbError(error, "Could not open the database");
        }
    }

    public synchronized void close() {
        if (work != null) work.close();
        if (main != null) main.close();
        if (meta != null) meta.close();
        work = null;
        workName = null;
        main = null;
        meta = null;
    }

    private List<Map<String, Object>> rows() throws PlatformException {
        if (meta == null) throw new PlatformException("DB_CLOSED", "The database is not open");
        return read(meta, "SELECT name, role, reason, createdAt FROM files", new Object[0]);
    }

    private String currentName() {
        try (Cursor c = meta.rawQuery("SELECT name FROM files WHERE role = 'current'", new Object[0])) {
            return c.moveToNext() ? c.getString(0) : null;
        }
    }

    private String requireCurrent() throws PlatformException {
        String name = currentName();
        if (name == null) throw new PlatformException("DB_ERROR", "No current database is recorded");
        return name;
    }

    private SQLiteDatabase connect(String name, boolean isMain) {
        SQLiteDatabase db = openFile(name);
        db.rawExecSQL("PRAGMA secure_delete = ON");
        db.setForeignKeyConstraintsEnabled(isMain);
        try (Cursor c = db.rawQuery("PRAGMA journal_mode = WAL", new Object[0])) {
            c.moveToNext();
        }
        db.rawExecSQL("PRAGMA busy_timeout = 5000");
        return db;
    }

    private SQLiteDatabase conn(String db) throws PlatformException {
        SQLiteDatabase conn = "main".equals(db) ? main : "work".equals(db) ? work : null;
        if (conn == null) {
            throw new PlatformException("DB_CLOSED", "main".equals(db) ? "The database is not open" : "There is no work database");
        }
        return conn;
    }

    private static Object[] params(List<Object> values) throws PlatformException {
        Object[] out = new Object[values.size()];
        for (int i = 0; i < out.length; i++) {
            Object v = values.get(i);
            if (v instanceof Double && ((Double) v) == Math.rint((Double) v) && Math.abs((Double) v) < 9.007199254740992E15) {
                out[i] = ((Double) v).longValue();
            } else if (v == null || v instanceof String || v instanceof Number) {
                out[i] = v;
            } else {
                throw new PlatformException("DB_ERROR", "Values must be text, numbers or null");
            }
        }
        return out;
    }

    private static List<Map<String, Object>> read(SQLiteDatabase db, String sql, Object[] args) {
        List<Map<String, Object>> rows = new ArrayList<>();
        try (Cursor c = db.rawQuery(sql, args)) {
            while (c.moveToNext()) {
                Map<String, Object> row = new LinkedHashMap<>();
                for (int i = 0; i < c.getColumnCount(); i++) {
                    Object value;
                    switch (c.getType(i)) {
                        case Cursor.FIELD_TYPE_NULL: value = null; break;
                        case Cursor.FIELD_TYPE_INTEGER: value = c.getLong(i); break;
                        case Cursor.FIELD_TYPE_FLOAT: value = c.getDouble(i); break;
                        default: value = c.getString(i);
                    }
                    row.put(c.getColumnName(i), value);
                }
                rows.add(row);
            }
        }
        return rows;
    }

    public synchronized List<Map<String, Object>> query(String db, String sql, List<Object> values) throws PlatformException {
        SqlGuard.check(sql);
        SQLiteDatabase conn = conn(db);
        conn.rawExecSQL("PRAGMA query_only = ON");
        try {
            return read(conn, sql, params(values));
        } catch (SQLException error) {
            throw dbError(error, "Query failed");
        } finally {
            conn.rawExecSQL("PRAGMA query_only = OFF");
        }
    }

    public synchronized void batch(String db, List<Object> statements, boolean erase) throws PlatformException {
        List<String> sqls = new ArrayList<>();
        List<Object[]> args = new ArrayList<>();
        for (Object item : statements) {
            Map<String, Object> statement = Codec.map(item);
            String sql = Codec.string(statement.get("sql"));
            SqlGuard.check(sql);
            sqls.add(sql);
            args.add(params(Codec.list(statement.get("params"))));
        }
        SQLiteDatabase conn = conn(db);
        try {
            inTransaction(conn, () -> {
                for (int i = 0; i < sqls.size(); i++) conn.execSQL(sqls.get(i), args.get(i));
            });
        } catch (RuntimeException error) {
            throw dbError(error, "Saving failed, nothing was changed");
        }
        if (erase) {
            try (Cursor c = conn.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", new Object[0])) {
                c.moveToNext();
            }
        }
    }

    public synchronized void createWork(String from) throws PlatformException {
        discardWork();
        if (meta == null) throw new PlatformException("DB_CLOSED", "The database is not open");
        String name = "db-" + UUID.randomUUID();
        meta.execSQL("INSERT INTO files VALUES (?, 'work', ?, ?)", new Object[] {name, from, System.currentTimeMillis()});
        try {
            if ("main".equals(from)) {
                conn("main").execSQL("VACUUM INTO ?", new Object[] {fileOf(name).getAbsolutePath()});
            }
            work = connect(name, false);
            workName = name;
        } catch (Exception error) {
            meta.execSQL("DELETE FROM files WHERE name = ?", new Object[] {name});
            remove(name);
            throw dbError(error, "Could not make a working copy");
        }
    }

    public synchronized void discardWork() {
        String name = workName;
        if (work != null) work.close();
        work = null;
        workName = null;
        if (name != null) {
            if (meta != null) meta.execSQL("DELETE FROM files WHERE name = ?", new Object[] {name});
            remove(name);
        }
    }

    private void check(SQLiteDatabase conn) throws PlatformException {
        List<Map<String, Object>> integrity = read(conn, "PRAGMA integrity_check", new Object[0]);
        Object first = integrity.isEmpty() ? null : integrity.get(0).values().iterator().next();
        if (integrity.size() != 1 || !"ok".equals(first)) {
            throw new PlatformException("DB_CHECK_FAILED", "The database file is damaged: " + first);
        }
        List<Map<String, Object>> links = read(conn, "PRAGMA foreign_key_check", new Object[0]);
        if (!links.isEmpty()) {
            Map<String, Object> sample = links.get(0);
            throw new PlatformException("DB_CHECK_FAILED",
                links.size() + " broken links, the first in " + sample.get("table") + " to " + sample.get("parent"));
        }
        if (!read(conn, "SELECT 1 AS x FROM sqlite_schema WHERE name = 'message_search' AND type = 'table'", new Object[0]).isEmpty()) {
            try {
                conn.execSQL("INSERT INTO message_search(message_search, rank) VALUES ('integrity-check', 1)");
            } catch (SQLException error) {
                throw new PlatformException("DB_CHECK_FAILED", "The search index does not match the messages", error);
            }
        }
    }

    public synchronized void promoteWork(String reason) throws PlatformException {
        if (work == null || workName == null || meta == null) {
            throw new PlatformException("DB_CLOSED", "There is no work database");
        }
        String newName = workName;
        check(work);
        work.close();
        work = null;
        workName = null;
        String oldName = requireCurrent();
        try {
            inTransaction(meta, () -> {
                if ("setup".equals(reason)) {
                    meta.execSQL("DELETE FROM files WHERE name = ?", new Object[] {oldName});
                } else {
                    meta.execSQL("UPDATE files SET role = 'safety', reason = ?, createdAt = ? WHERE name = ?",
                        new Object[] {reason, System.currentTimeMillis(), oldName});
                }
                meta.execSQL("UPDATE files SET role = 'current' WHERE name = ?", new Object[] {newName});
            });
        } catch (RuntimeException error) {
            remove(newName);
            throw dbError(error, "Could not switch to the new database");
        }
        if (main != null) main.close();
        main = connect(newName, true);
        if ("setup".equals(reason)) remove(oldName);
    }

    public synchronized List<Map<String, Object>> listSafetyCopies() throws PlatformException {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> row : rows()) {
            if (!"safety".equals(row.get("role"))) continue;
            Map<String, Object> copy = new LinkedHashMap<>();
            copy.put("id", row.get("name"));
            copy.put("reason", row.get("reason"));
            copy.put("createdAt", row.get("createdAt"));
            copy.put("bytes", fileOf((String) row.get("name")).length());
            out.add(copy);
        }
        Collections.sort(out, (a, b) -> Long.compare((Long) b.get("createdAt"), (Long) a.get("createdAt")));
        return out;
    }

    private boolean isSafety(String id) throws PlatformException {
        for (Map<String, Object> row : rows()) {
            if (id.equals(row.get("name")) && "safety".equals(row.get("role"))) return true;
        }
        return false;
    }

    public synchronized void restoreSafetyCopy(String id) throws PlatformException {
        if (!isSafety(id)) throw new PlatformException("DB_ERROR", "That safety copy no longer exists");
        SQLiteDatabase candidate = openFile(id);
        try {
            check(candidate);
        } finally {
            candidate.close();
        }
        String oldName = requireCurrent();
        try {
            inTransaction(meta, () -> {
                meta.execSQL("UPDATE files SET role = 'safety', reason = 'replaced', createdAt = ? WHERE name = ?",
                    new Object[] {System.currentTimeMillis(), oldName});
                meta.execSQL("UPDATE files SET role = 'current' WHERE name = ?", new Object[] {id});
            });
        } catch (RuntimeException error) {
            throw dbError(error, "Could not restore the safety copy");
        }
        if (main != null) main.close();
        main = connect(id, true);
    }

    public synchronized void deleteSafetyCopy(String id) throws PlatformException {
        if (!isSafety(id)) return;
        meta.execSQL("DELETE FROM files WHERE name = ?", new Object[] {id});
        remove(id);
    }
}
