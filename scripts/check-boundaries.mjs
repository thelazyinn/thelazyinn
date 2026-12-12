import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = process.cwd();
const errors = [];

function walkSourceFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist") continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function listWorkspacePackageDirs() {
  const dirs = [];
  for (const base of ["packages", "packages/addons", "apps"]) {
    const absBase = join(ROOT, base);
    if (!existsSync(absBase)) continue;
    for (const entry of readdirSync(absBase)) {
      const full = join(absBase, entry);
      if (statSync(full).isDirectory() && existsSync(join(full, "package.json"))) {
        dirs.push(full);
      }
    }
  }
  return dirs;
}

function extractImportSpecifiers(source) {
  const specifiers = [];
  const patterns = [
    /(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+["']([^"']+)["']/g,
    /import\s+["']([^"']+)["']/g,
    /import\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      if (match[1]) specifiers.push(match[1]);
    }
  }
  return specifiers;
}

// 1. Every workspace package must maintain README.md and AGENTS.md
for (const pkgDir of listWorkspacePackageDirs()) {
  const relDir = relative(ROOT, pkgDir);
  if (!existsSync(join(pkgDir, "README.md"))) {
    errors.push(`${relDir}: missing README.md.`);
  }
  if (!existsSync(join(pkgDir, "AGENTS.md"))) {
    errors.push(`${relDir}: missing AGENTS.md.`);
  }
}

// 2. Verify @thelazyinn/sdk license & pure dependency boundary
const sdkDir = join(ROOT, "packages/sdk");
const sdkLicensePath = join(sdkDir, "LICENSE");
const sdkPkgPath = join(sdkDir, "package.json");

if (!existsSync(sdkLicensePath)) {
  errors.push("packages/sdk/LICENSE is missing (must be MIT).");
} else if (!readFileSync(sdkLicensePath, "utf8").includes("MIT License")) {
  errors.push("packages/sdk/LICENSE must contain the MIT License.");
}

if (existsSync(sdkPkgPath)) {
  const sdkPkg = readJson(sdkPkgPath);
  if (sdkPkg.license !== "MIT") {
    errors.push(`packages/sdk/package.json license must be "MIT", got "${sdkPkg.license}".`);
  }
  const allDeps = {
    ...sdkPkg.dependencies,
    ...sdkPkg.peerDependencies,
    ...sdkPkg.optionalDependencies,
  };
  for (const dep of Object.keys(allDeps)) {
    if (
      dep === "@thelazyinn/core" ||
      dep === "@thelazyinn/platform" ||
      dep.startsWith("@tauri-apps/") ||
      dep.startsWith("@capacitor/")
    ) {
      errors.push(`packages/sdk must not depend on "${dep}".`);
    }
  }
}

for (const file of walkSourceFiles(join(sdkDir, "src"))) {
  const rel = relative(ROOT, file);
  for (const spec of extractImportSpecifiers(readFileSync(file, "utf8"))) {
    if (
      spec.startsWith("node:") ||
      spec === "@thelazyinn/core" ||
      spec.startsWith("@thelazyinn/core/") ||
      spec === "@thelazyinn/platform" ||
      spec.startsWith("@thelazyinn/platform/") ||
      spec.startsWith("@tauri-apps/") ||
      spec.startsWith("@capacitor/")
    ) {
      errors.push(`${rel}: forbidden import "${spec}" in @thelazyinn/sdk.`);
    }
  }
}

// 3. Verify browser/WebView purity (zero node:* imports) in core, addons, and app src
for (const dir of ["packages/core/src", "apps/inn/src"]) {
  for (const file of walkSourceFiles(join(ROOT, dir))) {
    const rel = relative(ROOT, file);
    for (const spec of extractImportSpecifiers(readFileSync(file, "utf8"))) {
      if (spec.startsWith("node:")) {
        errors.push(`${rel}: forbidden Node built-in import "${spec}" in browser/WebView code.`);
      }
    }
  }
}

// 4. Verify packages/addons/* ONLY depend on / import @thelazyinn/sdk, no node:*, no relative escapes
const addonsRoot = join(ROOT, "packages/addons");
if (existsSync(addonsRoot)) {
  for (const addonName of readdirSync(addonsRoot)) {
    const addonDir = join(addonsRoot, addonName);
    if (!statSync(addonDir).isDirectory()) continue;

    const pkgPath = join(addonDir, "package.json");
    if (existsSync(pkgPath)) {
      const pkg = readJson(pkgPath);
      const allDeps = {
        ...pkg.dependencies,
        ...pkg.peerDependencies,
        ...pkg.optionalDependencies,
      };
      for (const dep of Object.keys(allDeps)) {
        if (dep === "@thelazyinn/core" || dep === "@thelazyinn/platform") {
          errors.push(
            `packages/addons/${addonName}: forbidden dependency "${dep}" (addons may only depend on @thelazyinn/sdk).`,
          );
        }
      }
    }

    for (const file of walkSourceFiles(join(addonDir, "src"))) {
      const rel = relative(ROOT, file);
      for (const spec of extractImportSpecifiers(readFileSync(file, "utf8"))) {
        if (
          spec === "@thelazyinn/core" ||
          spec.startsWith("@thelazyinn/core/") ||
          spec === "@thelazyinn/platform" ||
          spec.startsWith("@thelazyinn/platform/")
        ) {
          errors.push(
            `${rel}: addons must only import from @thelazyinn/sdk (forbidden "${spec}").`,
          );
        } else if (spec.startsWith("node:")) {
          errors.push(`${rel}: addons must be browser/WebView pure (forbidden "${spec}").`);
        } else if (spec.startsWith(".")) {
          const resolved = resolve(dirname(file), spec);
          if (!resolved.startsWith(`${addonDir}/`) && resolved !== addonDir) {
            errors.push(`${rel}: relative import "${spec}" escapes packages/addons/${addonName}.`);
          }
        }
      }
    }
  }
}

if (errors.length > 0) {
  console.error("Boundary check failed:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  "Boundary check passed: package docs, MIT SDK purity, browser purity, and addon isolation verified.",
);
