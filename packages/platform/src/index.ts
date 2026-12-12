export type RuntimeTarget = "web" | "tauri" | "capacitor";

export type SecretVaultBridge = {
  saveSecret(connectionId: string, secret: string): Promise<void>;
  deleteSecret(connectionId: string): Promise<void>;
  hasSecret(connectionId: string): Promise<boolean>;
};

export type StreamFetchRequest = {
  connectionId?: string;
  url: string;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
};

export type PlatformBridge = {
  readonly target: RuntimeTarget;
  readonly vault: SecretVaultBridge;
  streamFetch(request: StreamFetchRequest): Promise<Response>;
};
