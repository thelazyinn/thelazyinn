import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backFrom,
  href,
  leaveBySwipe,
  movedTo,
  parsePlace,
  swipeLayers,
  turnOf,
  watchPlace,
} from "../src/lib/nav";
import { isFinished, letGo, slide } from "../src/lib/swipeBack";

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
    expect(turn("#/settings/models/pictures", "#/settings")).toBe("back");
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
    expect(turn("#/settings/models", "#/settings/models/pictures")).toBe("none");
    expect(turn("#/story/a", "#/story/a/voice")).toBe("none");
    expect(turn("#/library/characters/new", "#/library/characters/a")).toBe("none");
  });
});

describe("addresses of settings that moved", () => {
  it("leads to where they are now, and leaves the others alone", () => {
    expect(movedTo(["sync"])).toEqual(["backup"]);
    expect(movedTo(["models", "voice"])).toEqual(["voice"]);
    expect(movedTo(["appearance", "voice"])).toEqual(["voice"]);
    expect(movedTo(["models", "stories"])).toBeUndefined();
    expect(movedTo([])).toBeUndefined();
  });
});

describe("going back", () => {
  const back = (from: string) => {
    const place = backFrom(parsePlace(from));
    return place && href(place.tab, ...place.rest);
  };

  it("goes up one page at a time", () => {
    expect(back("#/story/a")).toBe("#/stories");
    expect(back("#/library/characters/a/edit")).toBe("#/library/characters/a");
    expect(back("#/library/characters/a")).toBe("#/library/characters");
    expect(back("#/settings/models/pictures")).toBe("#/settings");
    expect(back("#/settings/writing/texts/a")).toBe("#/settings/writing/texts");
    expect(back("#/addons/a")).toBe("#/addons");
  });

  it("skips parts of an address that are no page", () => {
    expect(back("#/library/presets/new/text")).toBe("#/library/presets");
    expect(back("#/addons/a/page/b")).toBe("#/addons/a");
  });

  it("has nothing below the main pages", () => {
    expect(back("#/")).toBeUndefined();
    expect(back("#/library/presets")).toBeUndefined();
    expect(back("#/settings")).toBeUndefined();
  });

  it("finishes a swipe past the middle or with a flick, unless it flicks back", () => {
    expect(isFinished(250, 0, 400)).toBe(true);
    expect(isFinished(150, 0, 400)).toBe(false);
    expect(isFinished(60, 0.8, 400)).toBe(true);
    expect(isFinished(300, -0.8, 400)).toBe(false);
  });
});

describe("finishing a swipe", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A window that tells of a new address later, as a browser does. */
  const openAt = (hash: string) => {
    const page = Object.assign(new EventTarget(), {
      location: {
        hash,
        replace(next: string) {
          if (next === this.hash) return;
          this.hash = next;
          setTimeout(() => page.dispatchEvent(new Event("hashchange")));
        },
      },
    });
    vi.stubGlobal("window", page);
    return page;
  };

  it("lands on the page below", async () => {
    const page = openAt("#/library/characters/a");
    const stop = watchPlace(() => {});
    swipeLayers.show(parsePlace("#/library/characters"));
    expect(await leaveBySwipe()).toBe(true);
    expect(page.location.hash).toBe("#/library/characters");
    stop();
  });

  it("says so when unsaved changes keep the page open", async () => {
    const page = openAt("#/library/characters/a");
    page.addEventListener("hashchange", () => page.location.replace("#/library/characters/a"));
    const stop = watchPlace(() => {});
    swipeLayers.show(parsePlace("#/library/characters"));
    expect(await leaveBySwipe()).toBe(false);
    expect(page.location.hash).toBe("#/library/characters/a");
    stop();
  });
});

describe("the pages of a swipe", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("move to the right on the way back", () => {
    vi.stubGlobal("window", { innerWidth: 400 });
    const { over, under } = slide(0.5);
    expect(Number.parseFloat(over.translate ?? "")).toBeCloseTo(200);
    expect(Number.parseFloat(under.translate ?? "")).toBeCloseTo(-56);
  });
});

describe("a page that a finger let go", () => {
  const start = (easing: string) => {
    const [x = 1, y = 0] = (easing.match(/[\d.]+/g) ?? []).map(Number);
    return y / x;
  };

  it("goes on at the finger's speed, within reason", () => {
    const { duration, easing } = letGo(1, 200, 280);
    expect(duration).toBe(280);
    expect((start(easing) * 200) / duration).toBeCloseTo(1, 1);
    expect(letGo(4, 200, 280).duration).toBe(120);
  });

  it("takes its usual time after a slow finger, or one that went the other way", () => {
    expect(letGo(0, 200, 280).duration).toBe(280);
    expect(letGo(-2, 200, 280)).toEqual(letGo(0, 200, 280));
    expect(letGo(1, 0, 120).easing).toContain("cubic-bezier");
  });
});
