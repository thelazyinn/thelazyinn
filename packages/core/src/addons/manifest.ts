import {
  PERMISSIONS,
  SDK_API_VERSION,
  type Manifest as SdkManifest,
  SLOTS,
  WORKS_IN,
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
const addonId = z.string().regex(/^[a-z0-9][a-z0-9.-]{1,63}$/);
const safePath = z
  .string()
  .min(1)
  .max(200)
  .regex(/^(?!\/)(?!.*\.\.)(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/, "not a safe file path");
const frameId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/);
const versionRange = z.string().regex(/^(\^|~|>=)?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);

const ManifestSchema = z.object({
  id: addonId,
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
  worksIn: z
    .array(z.enum(WORKS_IN))
    .min(1)
    .max(2)
    .refine((items) => new Set(items).size === items.length, "duplicate worksIn entry"),
  permissions: z
    .array(z.enum(PERMISSIONS))
    .max(PERMISSIONS.length)
    .default([])
    .transform((items) => [...new Set(items)]),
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
  chatCss: safePath.refine((p) => p.endsWith(".css"), "chatCss must be a .css file").optional(),
  fonts: z
    .array(
      z.object({
        name: line(60),
        file: safePath.refine(
          (p) => /\.(woff2|woff|ttf|otf)$/i.test(p),
          "font file must be woff2, woff, ttf or otf",
        ),
      }),
    )
    .max(20)
    .default([])
    .refine((items) => new Set(items.map((f) => f.name)).size === items.length, "duplicate font"),
  frames: z
    .array(
      z.object({
        id: frameId,
        file: safePath.refine((p) => p.endsWith(".js"), "frame file must be a .js file"),
        css: safePath.refine((p) => p.endsWith(".css"), "frame css must be a .css file").optional(),
        wasm: z.boolean().optional(),
      }),
    )
    .max(20)
    .default([])
    .refine((items) => new Set(items.map((f) => f.id)).size === items.length, "duplicate frame id"),
  slots: z.array(z.enum(SLOTS)).max(SLOTS.length).default([]),
  requires: z
    .array(
      z.object({
        id: addonId,
        version: versionRange,
        optional: z.boolean().optional(),
      }),
    )
    .max(20)
    .default([])
    .refine(
      (items) => new Set(items.map((r) => r.id)).size === items.length,
      "duplicate required addon",
    ),
});
export type Manifest = z.infer<typeof ManifestSchema>;

/** `^1.2.3`, `~1.2.3`, `>=1.2.3` or `1.2.3`, the way npm reads them. */
export function matchesVersion(range: string, version: string): boolean {
  const wanted = /^(\^|~|>=)?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(range.trim());
  const actual = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(version.trim());
  if (!wanted || !actual) return false;
  const op = wanted[1] ?? "";
  const [major = 0, minor = 0, patch = 0] = wanted.slice(2, 5).map(Number);
  const [a = 0, b = 0, c = 0] = actual.slice(1, 4).map(Number);
  const cmp = a !== major ? a - major : b !== minor ? b - minor : c - patch;
  if (op === "") return range.trim() === version.trim();
  if (op === ">=") return cmp >= 0;
  if (a !== major) return false;
  const fixedMinor = op === "~" || major === 0;
  return fixedMinor ? b === minor && c >= patch : b > minor || (b === minor && c >= patch);
}

/** Addons for these versions still work, unless they use something that 0.5 took out. */
const SDK_VERSIONS_KEPT = [SDK_API_VERSION, "0.4.1", "0.3.0"];

const REMOVED_SLOTS: Record<string, string> = {
  memory: "deciding what the AI remembers",
  image: "making pictures for the app",
  sync: "storing sync files",
};

/** What an addon for an older kit does that addons can no longer do, in words. */
export function removedUses(raw: unknown): string[] {
  const slots = (raw as { slots?: unknown } | null)?.slots;
  if (!Array.isArray(slots)) return [];
  return slots.flatMap((slot) => REMOVED_SLOTS[String(slot)] ?? []);
}

export function matchesSdk(range: string, version?: string): boolean {
  return (version ? [version] : SDK_VERSIONS_KEPT).some((kept) => matchesVersion(range, kept));
}

/** True when a stored database manifest comes from SDK 0.2 or another incompatible version. */
export function isLegacyManifest(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return true;
  const sdkVersion = (raw as { sdkVersion?: unknown }).sdkVersion;
  if (typeof sdkVersion !== "string" || !matchesSdk(sdkVersion)) return true;
  return !ManifestSchema.safeParse(raw).success;
}

export function readManifest(raw: unknown, isBundled = false): Manifest {
  const gone = removedUses(raw);
  if (gone.length > 0) {
    throw new EngineError(
      "INVALID_FILE",
      `This addon is made for ${gone.join(" and ")}. The app does that itself now, so it can't be added`,
    );
  }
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
  if (manifest.chatCss && !manifest.permissions.includes("chat.look")) {
    throw new EngineError(
      "INVALID_FILE",
      "The addon ships chatCss but doesn't ask for `chat.look`",
    );
  }
  if (manifest.requires.some((req) => req.id === manifest.id)) {
    throw new EngineError("INVALID_FILE", "An addon can't require itself");
  }
  return manifest satisfies SdkManifest;
}

/** What the user agreed to. Everything the addon does is checked against this, never its manifest. */
export type Approval = {
  permissions: Manifest["permissions"];
  hosts: string[];
  tools: Record<string, string>;
  slots: Manifest["slots"];
  frames: Record<string, { wasm: boolean }>;
  hasChatCss: boolean;
  requires: Record<string, { version: string; optional: boolean }>;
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
  frames: Object.fromEntries(
    manifest.frames.map((frame) => [frame.id, { wasm: Boolean(frame.wasm) }]),
  ),
  hasChatCss: Boolean(manifest.chatCss),
  requires: Object.fromEntries(
    manifest.requires.map((req) => [
      req.id,
      { version: req.version, optional: Boolean(req.optional) },
    ]),
  ),
  limits: { ...DEFAULT_LIMITS, ...limits },
});

/** True when nothing in the manifest goes beyond what was agreed. */
export function isCovered(manifest: Manifest, approval: Approval | undefined): boolean {
  if (!approval?.permissions || !approval.frames || !approval.requires) return false;
  return (
    manifest.permissions.every((p) => approval.permissions.includes(p)) &&
    manifest.hosts.every((h) => approval.hosts.includes(h)) &&
    manifest.tools.every((t) => approval.tools[t.name] === t.description) &&
    manifest.slots.every((s) => approval.slots.includes(s)) &&
    manifest.frames.every((f) => {
      const approved = approval.frames[f.id];
      return approved !== undefined && (!f.wasm || approved.wasm);
    }) &&
    (!manifest.chatCss || approval.hasChatCss) &&
    manifest.requires.every((r) => {
      const approved = approval.requires[r.id];
      return approved !== undefined && approved.version === r.version;
    })
  );
}

/** A way to read private things together with a way out. The install screen warns about this. */
export function canLeak(manifest: Pick<Manifest, "permissions" | "tools" | "frames">): boolean {
  const reads =
    manifest.tools.length > 0 ||
    manifest.permissions.includes("story.read") ||
    manifest.permissions.includes("library.read");
  return reads && (manifest.permissions.includes("network") || manifest.frames.length > 0);
}

export const hostMatches = (hosts: readonly string[], hostname: string): boolean =>
  hosts.some((entry) =>
    entry.startsWith("*.") ? hostname.endsWith(entry.slice(1)) : entry === hostname,
  );
