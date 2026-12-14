import { PlatformError } from "./errors.js";

const ALLOWED_PRAGMAS = [
  /^PRAGMA\s+user_version$/i,
  /^PRAGMA\s+user_version\s*=\s*\d+$/i,
  /^PRAGMA\s+foreign_key_check$/i,
  /^PRAGMA\s+table_info\s*\(\s*("[^"]*(?:""[^"]*)*"|\w+)\s*\)$/i,
];

const REFUSED = new Set(["ATTACH", "DETACH", "VACUUM", "PRAGMA", "EXPLAIN"]);

/**
 * Splits off the first statement, skipping quotes and comments, and the semicolons inside a
 * trigger's BEGIN ... END. Returns its text and whether anything but blanks and comments follows.
 */
function firstStatement(sql: string): { text: string; more: boolean } {
  let i = 0;
  let end = -1;
  let depth = 0;
  const words: string[] = [];
  const n = sql.length;
  while (i < n) {
    const c = sql[i] as string;
    if (c === "'" || c === '"' || c === "`") {
      const close = sql.indexOf(c, i + 1);
      i = close === -1 ? n : close + 1;
    } else if (c === "[") {
      const close = sql.indexOf("]", i + 1);
      i = close === -1 ? n : close + 1;
    } else if (c === "-" && sql[i + 1] === "-") {
      const close = sql.indexOf("\n", i);
      i = close === -1 ? n : close + 1;
    } else if (c === "/" && sql[i + 1] === "*") {
      const close = sql.indexOf("*/", i + 2);
      i = close === -1 ? n : close + 2;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /\w/.test(sql[j] as string)) j += 1;
      const word = sql.slice(i, j).toUpperCase();
      if (words.length < 3) words.push(word);
      const trigger =
        words[0] === "CREATE" &&
        (words[1] === "TRIGGER" ||
          (/^TEMP(ORARY)?$/.test(words[1] ?? "") && words[2] === "TRIGGER"));
      if (trigger && (word === "BEGIN" || word === "CASE")) depth += 1;
      if (trigger && word === "END" && depth > 0) depth -= 1;
      i = j;
    } else if (c === ";" && depth === 0) {
      end = i;
      break;
    } else {
      i += 1;
    }
  }
  if (end === -1) return { text: sql, more: false };
  const rest = stripComments(sql.slice(end + 1)).trim();
  return { text: sql.slice(0, end), more: rest.length > 0 };
}

function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*(\n|$)/g, " ").replace(/\/\*[\s\S]*?(\*\/|$)/g, " ");
}

/**
 * Statements from the engine may read and change the database's own tables, nothing else: no
 * second statement, no ATTACH, DETACH or VACUUM (they reach other files), and only the few
 * PRAGMAs the engine needs (others could turn off link checks or secure delete). EXPLAIN is
 * refused because SQLite applies some PRAGMAs even when they are only explained.
 */
export function checkStatement(sql: string): void {
  const { text, more } = firstStatement(sql);
  if (more) throw new PlatformError("DB_ERROR", "Only one statement can run at a time");
  const clean = stripComments(text).trim();
  const keyword = clean.match(/^[A-Za-z]+/)?.[0]?.toUpperCase() ?? "";
  if (!REFUSED.has(keyword)) return;
  if (keyword === "PRAGMA" && ALLOWED_PRAGMAS.some((re) => re.test(clean.replace(/\s+/g, " ")))) {
    return;
  }
  throw new PlatformError("DB_ERROR", `${keyword} statements are not allowed here`);
}
