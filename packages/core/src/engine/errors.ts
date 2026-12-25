export type EngineErrorCode =
  | "NO_MODEL"
  | "NOTHING_TO_READ"
  | "SCRIPT_FAILED"
  | "KEY_MISSING"
  | "KEY_REFUSED"
  /** The service knows the key, but its account may not do this. */
  | "KEY_NOT_ALLOWED"
  | "NO_CREDIT"
  /** There is credit, but requests still running hold too much of it. */
  | "CREDIT_IN_USE"
  /** The limit someone set for a key or a workspace, not the account's credit. */
  | "SPENDING_LIMIT"
  | "RATE_LIMITED"
  /** No more requests to this model today. Waiting a moment doesn't help. */
  | "DAILY_LIMIT"
  | "PROVIDER_ERROR"
  | "MODEL_NOT_FOUND"
  | "OFFLINE_OR_BLOCKED"
  | "INSECURE_ADDRESS"
  | "REDIRECT_BLOCKED"
  | "REFUSED"
  | "EMPTY_REPLY"
  | "CUT_OFF"
  | "NO_PICTURES"
  | "NOT_READY"
  | "NOT_SUPPORTED"
  | "PICTURE_WRITER_FAILED"
  /** An AI answered, but not in a form the app can use. */
  | "BAD_ANSWER"
  | "STORY_TOO_LARGE"
  | "FIXED_PARTS_TOO_LARGE"
  /** The story's own model would write its memory. The person hasn't agreed to the cost yet. */
  | "MEMORY_ASKS"
  | "BUSY"
  | "NOT_FOUND"
  | "CHARACTER_MISSING"
  | "STORAGE_FULL"
  | "STORAGE_UNAVAILABLE"
  | "DATABASE_ERROR"
  | "IN_USE"
  | "INVALID"
  | "INVALID_FILE"
  | "TOO_NEW"
  | "DAMAGED_BACKUP"
  | "ALREADY_IMPORTED"
  | "VAULT_LOCKED"
  | "WRONG_PASSPHRASE"
  | "ADDON_FAILED"
  | "ADDON_NOT_APPROVED"
  | "ADDON_CANCELLED"
  | "INTERNAL";

export type EngineErrorDetails = Record<string, string | number>;
export type EngineErrorData = {
  code: EngineErrorCode;
  details?: EngineErrorDetails;
  /** What the AI service said, shown as plain text. */
  providerMessage?: string;
};

export class EngineError extends Error implements EngineErrorData {
  readonly details?: EngineErrorDetails;
  readonly providerMessage?: string;

  constructor(
    readonly code: EngineErrorCode,
    message: string,
    options: { details?: EngineErrorDetails; providerMessage?: string; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "EngineError";
    this.details = options.details;
    this.providerMessage = options.providerMessage;
  }
}

const FROM_OTHERS: Record<string, EngineErrorCode> = {
  DB_IN_USE: "IN_USE",
  DB_CLOSED: "DATABASE_ERROR",
  DB_ERROR: "DATABASE_ERROR",
  DB_CHECK_FAILED: "DATABASE_ERROR",
  SECRET_NOT_FOUND: "KEY_MISSING",
  ORIGIN_MISMATCH: "KEY_MISSING",
  NETWORK_ERROR: "OFFLINE_OR_BLOCKED",
  BAD_SYNC_CODE: "INVALID",
};
const SAME_NAME = new Set<string>([
  "STORAGE_UNAVAILABLE",
  "STORAGE_FULL",
  "VAULT_LOCKED",
  "WRONG_PASSPHRASE",
  "REDIRECT_BLOCKED",
  "INSECURE_ADDRESS",
  "NOT_FOUND",
  "BUSY",
  "INVALID",
  "INVALID_FILE",
  "ALREADY_IMPORTED",
  "TOO_NEW",
]);

/** Every error that leaves the engine goes through here, so screens only ever see one kind. */
export function toEngineError(error: unknown): EngineError {
  if (error instanceof EngineError) return error;
  const { code, message, details, name } = (error ?? {}) as {
    code?: string;
    message?: string;
    details?: EngineErrorDetails;
    name?: string;
  };
  const known = code && (FROM_OTHERS[code] ?? (SAME_NAME.has(code) ? code : undefined));
  const fallback = name === "BackupError" ? "DAMAGED_BACKUP" : "INTERNAL";
  return new EngineError((known ?? fallback) as EngineErrorCode, message ?? String(error), {
    details,
    cause: error,
  });
}

export const errorData = (error: EngineError): EngineErrorData => ({
  code: error.code,
  ...(error.details && { details: error.details }),
  ...(error.providerMessage && { providerMessage: error.providerMessage }),
});
