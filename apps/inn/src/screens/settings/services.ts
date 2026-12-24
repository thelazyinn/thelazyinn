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

export const VERTEX = "google-vertex";
const PROJECT = /\/projects\/([^/]*)\/locations\/[^/]+(?=\/publishers\/)/;

/** The Google Cloud project in a Vertex AI address. */
export const projectIn = (address: string): string => PROJECT.exec(address)?.[1] ?? "";

/** Without a project Google picks a region by itself, and most don't have every model. */
export function withProject(address: string, project: string): string {
  const id = project.trim().replace(/[^\w.:-]/g, "");
  const place =
    /\/locations\/([^/]+)/.exec(address)?.[1] ??
    /\/\/aiplatform\.(us|eu)\.rep\./.exec(address)?.[1] ??
    "global";
  const bare = address.replace(PROJECT, "");
  return id ? bare.replace("/publishers/", `/projects/${id}/locations/${place}/publishers/`) : bare;
}
