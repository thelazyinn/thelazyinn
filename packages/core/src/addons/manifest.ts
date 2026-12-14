import {
  ADDON_PERMISSIONS,
  ADDON_SLOTS,
  type AddonManifest,
  SDK_API_VERSION,
} from "@thelazyinn/sdk";
import { z } from "zod";
import { EngineError } from "../engine/errors.js";

// Anyone can register a name under these, so a wildcard would allow strangers' servers.
const SHARED =
  /(^|\.)(workers\.dev|pages\.dev|github\.io|gitlab\.io|netlify\.app|vercel\.app|web\.app|firebaseapp\.com|herokuapp\.com|onrender\.com|fly\.dev|azurewebsites\.net|amazonaws\.com|cloudfront\.net|ngrok\.io|ngrok-free\.app|trycloudflare\.com|(co|com|net|org|ac|gov|edu)\.[a-z]{2})$/;
const host = z
  .string()
  .max(253)
  .regex(
    /^(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/,
    "not a plain host name",
  )
  .refine((name) => {
    if (!name.startsWith("*.")) return true;
    const rest = name.slice(2);
    return rest.includes(".") && !SHARED.test(rest);
  }, "a wildcard can't cover names anyone can register");

const line = (max: number) => z.string().trim().min(1).max(max);

const ManifestSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,63}$/),
  name: line(60),
  version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/),
  sdkVersion: z.string().max(40),
  stateVersion: z.int().min(1).max(10_000).default(1),
  description: z.string().max(500).optional(),
  author: z.string().max(100).optional(),
  homepage: z
    .url({ protocol: /^https$/ })
    .max(300)
    .optional(),
  license: z.string().max(60).optional(),
  icon: z
    .string()
    .regex(/^(lucide:[a-z0-9-]{1,40}|emoji:.{1,16}|asset:assets\/[\w./-]{1,200})$/u)
    .optional(),
  permissions: z.array(z.enum(ADDON_PERMISSIONS)).max(20).default([]),
  hosts: z.array(host).max(30).default([]),
  tools: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/),
        label: line(60),
        description: line(1000),
      }),
    )
    .max(40)
    .default([]),
  slots: z.array(z.enum(ADDON_SLOTS)).max(2).default([]),
  panel: z.object({ title: line(60), fitsPhone: z.boolean() }).optional(),
});
export type Manifest = z.infer<typeof ManifestSchema>;

/** `^1.2.3`, `~1.2.3` or `1.2.3`, the way npm reads them. */
export function matchesSdk(range: string, version: string = SDK_API_VERSION): boolean {
  const wanted = /^([\^~]?)(\d+)\.(\d+)\.(\d+)$/.exec(range.trim());
  if (!wanted) return false;
  const [major = 0, minor = 0, patch = 0] = wanted.slice(2).map(Number);
  const [a = 0, b = 0, c = 0] = version.split(".").map(Number);
  if (a !== major) return false;
  if (wanted[1] === "") return b === minor && c === patch;
  const fixedMinor = wanted[1] === "~" || major === 0;
  return fixedMinor ? b === minor && c >= patch : b > minor || (b === minor && c >= patch);
}

export function readManifest(raw: unknown, isBundled = false): Manifest {
  const parsed = ManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new EngineError(
      "INVALID_FILE",
      `The addon's manifest isn't right: ${issue?.path.join(".")} ${issue?.message}`,
    );
  }
  const manifest = parsed.data;
  if (manifest.id.startsWith("thelazyinn.") && !isBundled) {
    throw new EngineError("INVALID_FILE", "Only addons that come with the app may use this id");
  }
  if (!matchesSdk(manifest.sdkVersion)) {
    throw new EngineError(
      "INVALID_FILE",
      `This addon needs addon kit ${manifest.sdkVersion}. This app has ${SDK_API_VERSION}`,
    );
  }
  if (manifest.hosts.length > 0 && !manifest.permissions.includes("network")) {
    throw new EngineError("INVALID_FILE", "The addon lists sites but doesn't ask for `network`");
  }
  return manifest satisfies AddonManifest;
}

/** What the user agreed to. Everything the addon does is checked against this, never its manifest. */
export type Approval = {
  permissions: Manifest["permissions"];
  hosts: string[];
  tools: Record<string, string>;
  slots: Manifest["slots"];
  hasPanel: boolean;
  limits: AddonLimits;
};
export type AddonLimits = {
  callsPerTurn: number;
  callsPerHour: number;
  tokensPerHour: number;
  promptTokens: number;
};
export const DEFAULT_LIMITS: AddonLimits = {
  callsPerTurn: 10,
  callsPerHour: 60,
  tokensPerHour: 300_000,
  promptTokens: 2_000,
};

export const approvalFor = (manifest: Manifest, limits?: Partial<AddonLimits>): Approval => ({
  permissions: manifest.permissions,
  hosts: manifest.hosts,
  tools: Object.fromEntries(manifest.tools.map((tool) => [tool.name, tool.description])),
  slots: manifest.slots,
  hasPanel: manifest.panel !== undefined,
  limits: { ...DEFAULT_LIMITS, ...limits },
});

/** True when nothing in the manifest goes beyond what was agreed. */
export function isCovered(manifest: Manifest, approval: Approval | undefined): boolean {
  if (!approval?.permissions) return false;
  return (
    manifest.permissions.every((p) => approval.permissions.includes(p)) &&
    manifest.hosts.every((h) => approval.hosts.includes(h)) &&
    manifest.tools.every((t) => approval.tools[t.name] === t.description) &&
    manifest.slots.every((s) => approval.slots.includes(s)) &&
    (!manifest.panel || approval.hasPanel)
  );
}

/** A way to read private things together with a way out. The install screen warns about this. */
export function canLeak(manifest: Manifest): boolean {
  const reads =
    manifest.tools.length > 0 ||
    manifest.slots.includes("memory") ||
    (["chat:read", "lorebooks:read", "presets:read"] as const).some((p) =>
      manifest.permissions.includes(p),
    );
  return reads && (manifest.permissions.includes("network") || manifest.panel !== undefined);
}

export const hostMatches = (hosts: readonly string[], hostname: string): boolean =>
  hosts.some((entry) =>
    entry.startsWith("*.") ? hostname.endsWith(entry.slice(1)) : entry === hostname,
  );
