/**
 * The source that AltStore and SideStore read to install the app and find updates. What it says
 * about a version must match the app file, or AltStore refuses to install it.
 */

const KEPT_VERSIONS = 10;

/** The same count as Android's `versionCode`, so it only ever goes up. */
export function buildNumber(version) {
  const [, major, minor, patch] = /^(\d+)\.(\d+)\.(\d+)/.exec(version) ?? [];
  if (major === undefined) throw new Error(`Not a version: ${version}`);
  return String(Number(major) * 10_000 + Number(minor) * 100 + Number(patch));
}

export function altStoreSource({ privacy, ...facts }, previous) {
  const version = {
    version: facts.version,
    buildVersion: facts.buildVersion,
    date: facts.date,
    localizedDescription: `What's new: https://thelazyinn.app/changelog`,
    downloadURL: facts.downloadURL,
    size: facts.size,
    minOSVersion: facts.minOSVersion,
  };
  const older = (previous?.apps?.[0]?.versions ?? []).filter(
    (one) => one.version !== version.version,
  );
  return {
    name: "The Lazy Inn",
    subtitle: "Interactive stories with AI characters",
    website: "https://thelazyinn.app",
    iconURL: "https://thelazyinn.app/app-icon.png",
    tintColor: "#F09D17",
    apps: [
      {
        name: "The Lazy Inn",
        bundleIdentifier: "app.thelazyinn",
        developerName: "The Lazy Inn",
        subtitle: "Interactive stories with AI characters",
        localizedDescription:
          "Write stories with AI characters. Your stories and keys stay on your device, and you connect the AI service you choose.",
        iconURL: "https://thelazyinn.app/app-icon.png",
        tintColor: "#F09D17",
        category: "entertainment",
        versions: [version, ...older].slice(0, KEPT_VERSIONS),
        appPermissions: { entitlements: [], privacy },
      },
    ],
  };
}
