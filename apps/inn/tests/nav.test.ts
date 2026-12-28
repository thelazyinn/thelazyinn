import { describe, expect, it } from "vitest";
import { parsePlace, turnOf } from "../src/lib/nav";

const turn = (from: string, to: string, before?: string) =>
  turnOf(parsePlace(from), parsePlace(to), before === undefined ? undefined : parsePlace(before));

describe("how one page gives way to another", () => {
  it("slides what is opened in, and away again", () => {
    expect(turn("#/", "#/story/a")).toBe("forward");
    expect(turn("#/story/a", "#/stories")).toBe("back");
    expect(turn("#/library", "#/library/characters/a")).toBe("forward");
    expect(turn("#/library/characters/a", "#/library/characters/a/edit")).toBe("forward");
    expect(turn("#/library/characters/a/edit", "#/library/characters/a")).toBe("back");
    expect(turn("#/settings", "#/settings/models")).toBe("forward");
    expect(turn("#/settings/models/voice", "#/settings")).toBe("back");
    expect(turn("#/settings/writing/texts", "#/settings/writing/texts/a")).toBe("forward");
    expect(turn("#/addons/a/page/b", "#/addons/a")).toBe("back");
  });

  it("fades between the main pages, whatever was open on them", () => {
    expect(turn("#/", "#/library")).toBe("fade");
    expect(turn("#/", "#/library", "#/library")).toBe("fade");
    expect(turn("#/library/characters/a", "#/discover")).toBe("fade");
    expect(turn("#/story/a", "#/story/b")).toBe("fade");
  });

  it("goes back to the page a link was on, also under another tab", () => {
    expect(turn("#/library/characters/a", "#/story/b")).toBe("forward");
    expect(turn("#/story/b", "#/library/characters/a", "#/library/characters/a")).toBe("back");
    expect(turn("#/settings/models", "#/story/a", "#/story/a")).toBe("back");
    expect(turn("#/settings/connections", "#/settings/models")).toBe("forward");
  });

  it("leaves alone what moves by itself", () => {
    expect(turn("#/library/characters", "#/library/presets")).toBe("none");
    expect(turn("#/library", "#/library/characters")).toBe("none");
    expect(turn("#/discover", "#/discover/presets")).toBe("none");
    expect(turn("#/settings/models", "#/settings/models/voice")).toBe("none");
    expect(turn("#/story/a", "#/story/a/voice")).toBe("none");
    expect(turn("#/library/characters/new", "#/library/characters/a")).toBe("none");
  });
});
