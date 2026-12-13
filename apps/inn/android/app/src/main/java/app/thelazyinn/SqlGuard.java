package app.thelazyinn;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** The page may only read and change the app's own tables. Mirrors `sql-guard.ts`. */
public final class SqlGuard {
    private SqlGuard() {}

    private static final Pattern[] ALLOWED_PRAGMAS = {
        Pattern.compile("^PRAGMA\\s+user_version$", Pattern.CASE_INSENSITIVE),
        Pattern.compile("^PRAGMA\\s+user_version\\s*=\\s*\\d+$", Pattern.CASE_INSENSITIVE),
        Pattern.compile("^PRAGMA\\s+foreign_key_check$", Pattern.CASE_INSENSITIVE),
        Pattern.compile("^PRAGMA\\s+table_info\\s*\\(\\s*(\"[^\"]*(?:\"\"[^\"]*)*\"|\\w+)\\s*\\)$", Pattern.CASE_INSENSITIVE),
    };
    private static final Pattern LINE_COMMENT = Pattern.compile("--[^\\n]*(\\n|$)");
    private static final Pattern BLOCK_COMMENT = Pattern.compile("/\\*[\\s\\S]*?(\\*/|$)");

    private static String stripComments(String sql) {
        return BLOCK_COMMENT.matcher(LINE_COMMENT.matcher(sql).replaceAll(" ")).replaceAll(" ");
    }

    private static boolean isWordStart(char c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
    }

    private static boolean isWord(char c) {
        return isWordStart(c) || (c >= '0' && c <= '9');
    }

    /** Index of the semicolon ending the first statement, or -1. */
    private static int firstEnd(String sql) {
        int i = 0;
        int depth = 0;
        int n = sql.length();
        List<String> words = new ArrayList<>();
        while (i < n) {
            char c = sql.charAt(i);
            if (c == '\'' || c == '"' || c == '`') {
                int close = sql.indexOf(c, i + 1);
                i = close == -1 ? n : close + 1;
            } else if (c == '[') {
                int close = sql.indexOf(']', i + 1);
                i = close == -1 ? n : close + 1;
            } else if (c == '-' && i + 1 < n && sql.charAt(i + 1) == '-') {
                int close = sql.indexOf('\n', i);
                i = close == -1 ? n : close + 1;
            } else if (c == '/' && i + 1 < n && sql.charAt(i + 1) == '*') {
                int close = sql.indexOf("*/", i + 2);
                i = close == -1 ? n : close + 2;
            } else if (isWordStart(c)) {
                int j = i + 1;
                while (j < n && isWord(sql.charAt(j))) j++;
                String word = sql.substring(i, j).toUpperCase(Locale.ROOT);
                if (words.size() < 3) words.add(word);
                boolean trigger = words.get(0).equals("CREATE") && words.size() > 1
                    && (words.get(1).equals("TRIGGER")
                        || (words.get(1).matches("TEMP(ORARY)?") && words.size() > 2 && words.get(2).equals("TRIGGER")));
                if (trigger && (word.equals("BEGIN") || word.equals("CASE"))) depth++;
                if (trigger && word.equals("END") && depth > 0) depth--;
                i = j;
            } else if (c == ';' && depth == 0) {
                return i;
            } else {
                i++;
            }
        }
        return -1;
    }

    public static void check(String sql) throws PlatformException {
        int end = firstEnd(sql);
        String text = sql;
        if (end != -1) {
            if (!stripComments(sql.substring(end + 1)).trim().isEmpty()) {
                throw new PlatformException("DB_ERROR", "Only one statement can run at a time");
            }
            text = sql.substring(0, end);
        }
        String clean = stripComments(text).trim();
        int k = 0;
        while (k < clean.length() && Character.isLetter(clean.charAt(k)) && clean.charAt(k) < 128) k++;
        String keyword = clean.substring(0, k).toUpperCase(Locale.ROOT);
        if (!keyword.equals("ATTACH") && !keyword.equals("DETACH") && !keyword.equals("VACUUM") && !keyword.equals("PRAGMA")) {
            return;
        }
        if (keyword.equals("PRAGMA")) {
            String spaced = clean.replaceAll("\\s+", " ");
            for (Pattern allowed : ALLOWED_PRAGMAS) if (allowed.matcher(spaced).matches()) return;
        }
        throw new PlatformException("DB_ERROR", keyword + " statements are not allowed here");
    }
}
