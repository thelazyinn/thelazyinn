// Builds the unsigned iPhone and iPad app after `pnpm --filter @thelazyinn/inn... build`:
//   node apps/inn/ios/build-ipa.mjs
// Leaves TheLazyInn-<version>-ios-unsigned.ipa and altstore.json in apps/inn/release.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { altStoreSource, buildNumber } from "./altstore.mjs";

const inn = fileURLToPath(new URL("..", import.meta.url));
const project = join(inn, "ios/App");
const work = join(inn, "ios/DerivedData");
const release = join(inn, "release");
const { version } = JSON.parse(readFileSync(join(inn, "package.json"), "utf8"));
const RELEASES = "https://github.com/thelazyinn/thelazyinn/releases";

const run = (command, args, cwd = inn) =>
  execFileSync(command, args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
const read = (command, args) => execFileSync(command, args, { encoding: "utf8" }).trim();
const check = (isTrue, problem) => {
  if (!isTrue) throw new Error(`The iPhone app is not right: ${problem}`);
};

run("pnpm", ["exec", "cap", "sync", "ios"]);
run(
  "xcodebuild",
  [
    ...["-project", "App.xcodeproj", "-scheme", "App", "-configuration", "Release"],
    ...["-destination", "generic/platform=iOS", "-derivedDataPath", work, "-quiet"],
    // Only versions that Package.resolved names.
    "-onlyUsePackageVersionsFromResolvedFile",
    `MARKETING_VERSION=${version}`,
    `CURRENT_PROJECT_VERSION=${buildNumber(version)}`,
    // AltStore and SideStore sign it with the person's own Apple ID.
    ...["CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO", "CODE_SIGN_IDENTITY="],
    "build",
  ],
  project,
);

const app = join(work, "Build/Products/Release-iphoneos/App.app");
const info = JSON.parse(read("plutil", ["-convert", "json", "-o", "-", join(app, "Info.plist")]));
const config = JSON.parse(readFileSync(join(app, "capacitor.config.json"), "utf8"));
check(info.CFBundleIdentifier === "app.thelazyinn", `its id is ${info.CFBundleIdentifier}`);
check(info.CFBundleShortVersionString === version, "it has another version");
check(info.CFBundleVersion === buildNumber(version), "it has another build number");
check(info.UIDeviceFamily?.join() === "1,2", "it is not for iPhone and iPad");
check(read("lipo", ["-archs", join(app, info.CFBundleExecutable)]) === "arm64", "wrong processor");
check(existsSync(join(app, "public/index.html")), "the web part is missing");
check(!config.server?.url, "it would load its page from a development server");
check(!existsSync(join(app, "_CodeSignature")), "it is signed");
check(!existsSync(join(app, "embedded.mobileprovision")), "it holds a signing profile");

const name = `TheLazyInn-${version}-ios-unsigned.ipa`;
const ipa = join(release, name);
const pack = join(work, "ipa");
rmSync(pack, { recursive: true, force: true });
rmSync(ipa, { force: true });
mkdirSync(join(pack, "Payload"), { recursive: true });
mkdirSync(release, { recursive: true });
cpSync(app, join(pack, "Payload/App.app"), { recursive: true, verbatimSymlinks: true });
run("zip", ["-qry", ipa, "Payload"], pack);
check(
  read("unzip", ["-Z1", ipa]).includes("Payload/App.app/Info.plist\n"),
  "it was packed wrongly",
);

const facts = {
  version,
  buildVersion: info.CFBundleVersion,
  minOSVersion: info.MinimumOSVersion,
  size: statSync(ipa).size,
  date: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
  downloadURL: `${RELEASES}/download/v${version}/${name}`,
  privacy: Object.fromEntries(
    Object.entries(info).filter(([key]) => /^NS.+UsageDescription$/.test(key)),
  ),
};

/** The first release that has a source finds none before it. */
async function previousSource() {
  const response = await fetch(`${RELEASES}/latest/download/altstore.json`);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Couldn't read the last source: ${response.status}`);
  return response.json();
}
const source = altStoreSource(facts, await previousSource());
writeFileSync(join(release, "altstore.json"), `${JSON.stringify(source, null, 2)}\n`);
console.log(`${name}: ${(facts.size / 1024 / 1024).toFixed(1)} MB`);
