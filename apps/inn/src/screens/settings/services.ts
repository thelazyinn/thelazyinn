import type { Protocol } from "@thelazyinn/core";
import { platform } from "../../lib/engine";

/** Where to get a key, by service id. The engine knows the addresses but not these pages. */
export const KEY_PAGES: Record<string, string> = {
  openrouter: "https://openrouter.ai/keys",
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
  google: "https://aistudio.google.com/app/apikey",
  deepseek: "https://platform.deepseek.com/api_keys",
  mistral: "https://console.mistral.ai/api-keys",
  groq: "https://console.groq.com/keys",
  together: "https://api.together.ai/settings/api-keys",
  xai: "https://console.x.ai",
};

export const PROTOCOL_LABELS: Record<Protocol, string> = {
  "openai-completions": "OpenAI-style (most services)",
  "anthropic-messages": "Anthropic",
  "google-generative-ai": "Google Gemini",
};

export const CUSTOM = "custom";
export const LOCAL_SERVICES = new Set(["ollama", "lmstudio", "koboldcpp"]);

export function isLocalAddress(address: string): boolean {
  try {
    const { hostname } = new URL(address);
    return (
      hostname === "localhost" ||
      hostname.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname)
    );
  } catch {
    return false;
  }
}

/** Opens a page in the user's browser. The desktop app hands it to the system. */
export function openPage(url: string): void {
  if (platform.desktop) void platform.desktop.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}
