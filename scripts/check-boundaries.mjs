import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ADDON_IMPORTS = new Set(["@thelazyinn/sdk"]);
const REACT = /^react(-dom)?(\/|$)/;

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

function listWorkspacePackageDirs(root) {
  const dirs = [];
  for (const base of ["packages", "packages/addons", "apps"]) {
    const absBase = join(root, base);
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

function extractImports(file) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const imports = [];
  const add = (node, typeOnly) => {
    if (node && ts.isStringLiteralLike(node)) imports.push({ specifier: node.text, typeOnly });
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier, node.importClause?.isTypeOnly ?? false);
    } else if (ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier, node.isTypeOnly);
    } else if (ts.isExternalModuleReference(node)) {
      add(node.expression, false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, true);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      add(node.arguments[0], false);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
}

function escapesPackage(file, specifier, pkgDir) {
  const resolved = resolve(dirname(file), specifier);
  return resolved !== pkgDir && !resolved.startsWith(`${pkgDir}/`);
}

/** Checks workspace package boundaries under `root` and returns any violation messages. */
export function checkBoundaries(root = process.cwd()) {
  const errors = [];

  // 1. Every workspace package must maintain README.md and AGENTS.md
  for (const pkgDir of listWorkspacePackageDirs(root)) {
    const relDir = relative(root, pkgDir);
    if (!existsSync(join(pkgDir, "README.md"))) {
      errors.push(`${relDir}: missing README.md.`);
    }
    if (!existsSync(join(pkgDir, "AGENTS.md"))) {
      errors.push(`${relDir}: missing AGENTS.md.`);
    }
  }

  // 2. Verify @thelazyinn/sdk license & pure dependency boundary
  const sdkDir = join(root, "packages/sdk");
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
    for (const field of ["dependencies", "optionalDependencies"]) {
      for (const dep of Object.keys(sdkPkg[field] ?? {})) {
        errors.push(`packages/sdk: forbidden "${dep}" in ${field} (the SDK has no runtime deps).`);
      }
    }
    for (const dep of Object.keys(sdkPkg.devDependencies ?? {})) {
      if (REACT.test(dep))
        errors.push(`packages/sdk: React is not allowed ("${dep}" in devDependencies).`);
    }
    for (const dep of Object.keys(sdkPkg.peerDependencies ?? {})) {
      errors.push(`packages/sdk: forbidden peer dependency "${dep}" (the SDK has no peers).`);
    }
    for (const dep of Object.keys(sdkPkg.peerDependenciesMeta ?? {})) {
      errors.push(`packages/sdk: forbidden peerDependenciesMeta entry "${dep}".`);
    }
  }

  for (const file of walkSourceFiles(join(sdkDir, "src"))) {
    const rel = relative(root, file);
    for (const { specifier } of extractImports(file)) {
      if (specifier.startsWith(".")) {
        if (escapesPackage(file, specifier, sdkDir)) {
          errors.push(`${rel}: relative import "${specifier}" escapes packages/sdk.`);
        }
      } else {
        errors.push(`${rel}: forbidden import "${specifier}" in @thelazyinn/sdk.`);
      }
    }
  }

  // The SDK's examples read like an addon author's code: they may import the SDK by name.
  for (const file of walkSourceFiles(join(sdkDir, "examples"))) {
    const rel = relative(root, file);
    for (const { specifier } of extractImports(file)) {
      if (specifier.startsWith(".")) {
        if (escapesPackage(file, specifier, sdkDir)) {
          errors.push(`${rel}: relative import "${specifier}" escapes packages/sdk.`);
        }
      } else if (specifier !== "@thelazyinn/sdk") {
        errors.push(
          `${rel}: forbidden import "${specifier}" (examples may only import @thelazyinn/sdk).`,
        );
      }
    }
  }

  // 3. Verify browser/WebView purity (zero node:* imports) in core, addons, and app src
  for (const dir of ["packages/core/src", "packages/platform/src", "apps/inn/src"]) {
    for (const file of walkSourceFiles(join(root, dir))) {
      const rel = relative(root, file);
      for (const { specifier } of extractImports(file)) {
        if (specifier === "@thelazyinn/node-host" || specifier === "electron") {
          errors.push(`${rel}: "${specifier}" runs only in Node and may not be imported here.`);
        }
        if (specifier.startsWith("node:")) {
          errors.push(
            `${rel}: forbidden Node built-in import "${specifier}" in browser/WebView code.`,
          );
        }
      }
    }
  }

  // 4. Verify packages/addons/* ONLY use @thelazyinn/sdk, with no React and no relative escapes
  const addonsRoot = join(root, "packages/addons");
  if (existsSync(addonsRoot)) {
    for (const addonName of readdirSync(addonsRoot)) {
      const addonDir = join(addonsRoot, addonName);
      if (!statSync(addonDir).isDirectory()) continue;

      const pkgPath = join(addonDir, "package.json");
      if (existsSync(pkgPath)) {
        const pkg = readJson(pkgPath);
        for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
          for (const dep of Object.keys(pkg[field] ?? {})) {
            if (dep !== "@thelazyinn/sdk") {
              errors.push(
                `packages/addons/${addonName}: forbidden "${dep}" in ${field} (addons may only depend on @thelazyinn/sdk).`,
              );
            }
          }
        }
        for (const dep of Object.keys(pkg.devDependencies ?? {})) {
          if (REACT.test(dep)) {
            errors.push(
              `packages/addons/${addonName}: React is not allowed ("${dep}" in devDependencies).`,
            );
          }
        }
      }

      for (const file of walkSourceFiles(join(addonDir, "src"))) {
        const rel = relative(root, file);
        for (const { specifier } of extractImports(file)) {
          if (specifier.startsWith(".")) {
            if (escapesPackage(file, specifier, addonDir)) {
              errors.push(
                `${rel}: relative import "${specifier}" escapes packages/addons/${addonName}.`,
              );
            }
          } else if (!ADDON_IMPORTS.has(specifier)) {
            errors.push(
              `${rel}: forbidden import "${specifier}" (addons may only import @thelazyinn/sdk).`,
            );
          }
        }
      }
    }
  }

  // 5. knapsync (a submodule, its own MIT repository) must work without this repository
  const knapsyncDir = join(root, "packages/knapsync");
  if (existsSync(knapsyncDir) && !existsSync(join(knapsyncDir, "package.json"))) {
    errors.push("packages/knapsync is empty. Run: git submodule update --init");
  } else if (existsSync(knapsyncDir)) {
    const pkg = readJson(join(knapsyncDir, "package.json"));
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      for (const dep of Object.keys(pkg[field] ?? {})) {
        if (dep !== "fflate") {
          errors.push(
            `packages/knapsync: forbidden "${dep}" in ${field} (only fflate is allowed).`,
          );
        }
      }
    }
    for (const dep of Object.keys(pkg.devDependencies ?? {})) {
      if (dep.startsWith("@thelazyinn/")) {
        errors.push(`packages/knapsync: forbidden "${dep}" in devDependencies.`);
      }
    }
    for (const file of walkSourceFiles(knapsyncDir)) {
      const rel = relative(root, file);
      const isSource = file.startsWith(join(knapsyncDir, "src"));
      for (const { specifier } of extractImports(file)) {
        if (specifier.startsWith("@thelazyinn/")) {
          errors.push(`${rel}: knapsync may not import "${specifier}".`);
        } else if (specifier.startsWith(".") && escapesPackage(file, specifier, knapsyncDir)) {
          errors.push(`${rel}: relative import "${specifier}" escapes packages/knapsync.`);
        } else if (isSource && specifier.startsWith("node:")) {
          errors.push(`${rel}: forbidden Node built-in import "${specifier}" in browser code.`);
        }
      }
    }
  }

  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkBoundaries(process.cwd());
  if (errors.length > 0) {
    console.error("Boundary check failed:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    "Boundary check passed: package docs, MIT SDK purity, browser purity, addon isolation, and knapsync independence verified.",
  );
}
