import { describe, expect, it } from "vitest";
import { releases } from "../../site/src/data/releases";
import app from "../package.json";
import { releasesSince } from "../src/lib/whatsNew";

const names = (list: readonly { name: string }[]) => list.map((release) => release.name);

describe("what's new", () => {
  it("shows only the current release when nothing was recorded", () => {
    expect(names(releasesSince(null, "0.3.0"))).toEqual(["0.3.0"]);
  });

  it("shows every release after the last one seen, newest first", () => {
    expect(names(releasesSince("0.1.2", "0.3.0"))).toEqual(["0.3.0", "0.2.0"]);
  });

  it("shows nothing when the version has not changed", () => {
    expect(releasesSince("0.3.0", "0.3.0")).toEqual([]);
  });

  it("leaves out releases newer than the running app", () => {
    expect(names(releasesSince("0.1.2", "0.2.0"))).toEqual(["0.2.0"]);
  });

  it("has notes for the version being built, so an update never opens an empty sheet", () => {
    expect(releases.map((release) => release.name)).toContain(app.version);
  });
});
