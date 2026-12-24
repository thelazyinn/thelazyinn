import type { Protocol } from "@thelazyinn/core";

export const PROTOCOL_LABELS: Record<Protocol, string> = {
  "openai-completions": "OpenAI-style (most services)",
  "anthropic-messages": "Anthropic",
  "google-generative-ai": "Google Gemini",
};

export const CUSTOM = "custom";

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
