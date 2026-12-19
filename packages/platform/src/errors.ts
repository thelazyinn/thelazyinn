import type { PlatformErrorCode } from "./types.js";

export class PlatformError extends Error {
  readonly code: PlatformErrorCode;

  constructor(code: PlatformErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PlatformError";
    this.code = code;
  }
}

const CODES = new Set<string>([
  "DB_IN_USE",
  "DB_CLOSED",
  "DB_ERROR",
  "DB_CHECK_FAILED",
  "STORAGE_UNAVAILABLE",
  "STORAGE_FULL",
  "VAULT_LOCKED",
  "WRONG_PASSPHRASE",
  "SECRET_NOT_FOUND",
  "ORIGIN_MISMATCH",
  "REDIRECT_BLOCKED",
  "INSECURE_ADDRESS",
  "NETWORK_ERROR",
  "BAD_SYNC_CODE",
  "BAD_SECRET",
]);

export function isPlatformErrorCode(value: unknown): value is PlatformErrorCode {
  return typeof value === "string" && CODES.has(value);
}

/** Rebuilds a PlatformError that crossed a process or worker boundary as plain data. */
export function toPlatformError(error: unknown): Error {
  if (error instanceof PlatformError) return error;
  if (error && typeof error === "object") {
    const record = error as { code?: unknown; message?: unknown; name?: unknown };
    const message = typeof record.message === "string" ? record.message : String(error);
    if (isPlatformErrorCode(record.code)) return new PlatformError(record.code, message);
    if (record.name === "AbortError") return new DOMException(message, "AbortError");
    // Electron's IPC prefixes remote errors with this text, and keeps the code only in the message.
    const match = /\[([A-Z_]+)\]/.exec(message);
    if (match && isPlatformErrorCode(match[1])) {
      return new PlatformError(match[1], message.slice(match.index + match[0].length).trim());
    }
    return new Error(message);
  }
  return new Error(String(error));
}

/** Serializable form, used when an error must cross IPC as text. */
export function platformErrorMessage(code: PlatformErrorCode, message: string): string {
  return `[${code}] ${message}`;
}

/** Error text for a boundary that carries only a message: the code survives in brackets. */
export function errorText(error: unknown, fallback: PlatformErrorCode): string {
  if (error instanceof PlatformError) return platformErrorMessage(error.code, error.message);
  const message = error instanceof Error ? error.message : String(error);
  if (/\[([A-Z_]+)\]/.test(message)) return message;
  return platformErrorMessage(fallback, message);
}
