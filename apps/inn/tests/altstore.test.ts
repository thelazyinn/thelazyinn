import { expect, it } from "vitest";
import { altStoreSource, buildNumber } from "../ios/altstore.mjs";

const facts = {
  version: "0.5.0",
  buildVersion: "500",
  minOSVersion: "16.0",
  size: 1234,
  date: "2027-01-02T00:00:00Z",
  downloadURL: "https://example.test/v0.5.0/App.ipa",
  privacy: { NSMicrophoneUsageDescription: "For dictation and voice mode." },
};

it("says exactly what is in the app file, because AltStore refuses it otherwise", () => {
  const [app] = altStoreSource(facts).apps;
  expect(app).toMatchObject({
    bundleIdentifier: "app.thelazyinn",
    appPermissions: { entitlements: [], privacy: facts.privacy },
    versions: [{ version: "0.5.0", buildVersion: "500", minOSVersion: "16.0", size: 1234 }],
  });
  expect(app).not.toHaveProperty("marketplaceID");
});

it("puts the new version first and keeps the ones before it, each once", () => {
  const first = altStoreSource(facts);
  const next = { ...facts, version: "0.6.0", buildVersion: "600" };
  const second = altStoreSource(next, altStoreSource(next, first));
  expect(second.apps[0]?.versions.map(({ version }) => version)).toEqual(["0.6.0", "0.5.0"]);
});

it("numbers builds as Android does, so a newer version always has a higher number", () => {
  expect(buildNumber("0.5.0")).toBe("500");
  expect(buildNumber("1.2.3")).toBe("10203");
  expect(() => buildNumber("next")).toThrow();
});
