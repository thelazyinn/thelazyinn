import { describe, expect, it } from "vitest";
import { findServices } from "../src/screens/settings/abilities";
import { describeCounts, formatBytes } from "../src/screens/settings/backupText";
import { toHex } from "../src/screens/settings/colors";
import {
  describeModel,
  describeOthers,
  formatCount,
  formatMemory,
  formatPrice,
  MAX_SHOWN,
  recommended,
  searchModels,
} from "../src/screens/settings/models";
import { readShape } from "../src/screens/settings/painter";
import { projectIn, withProject } from "../src/screens/settings/services";
import { STARTERS } from "../src/screens/settings/starters";
import {
  barWidth,
  buildUsageSeries,
  daysSince,
  describeCost,
  metricValue,
  shortDayLabel,
  sinceFor,
} from "../src/screens/settings/usage";
import { STEPS, stepFor } from "../src/screens/settings/welcome";

describe("what the model database adds", () => {
  const model = {
    id: "google/gemini-4-helium",
    info: {
      known: {
        readAt: 1,
        family: "gemini-helium",
        shared: "google/gemini-helium",
        isRetiring: true,
        info: {},
      },
    },
    alsoAt: [{ name: "NanoGPT", info: { price: { input: 1.5, output: 7.5 } } }],
  };

  it("finds a model by the name it has elsewhere", () => {
    expect(searchModels([model], "gemini-helium").total).toBe(1);
  });

  it("says where else it is, and that it goes away", () => {
    expect(describeOthers(model, "text")).toBe("Also at NanoGPT: $1.5 in, $7.5 out per million");
    expect(describeModel(model.info)).toContain("The service will remove it");
  });

  it("puts the best tip first", () => {
    const tip = (id: string, place: number) => ({ id, info: {}, tip: { place, why: "Good" } });
    const list = [tip("b", 1), { id: "c", info: {} }, tip("a", 0)];
    expect(recommended(list).map(({ id }) => id)).toEqual(["a", "b"]);
  });
});

describe("colour conversion", () => {
  it("reads hex in all its lengths", () => {
    expect(toHex("#abc")).toBe("#aabbcc");
    expect(toHex("#AABBCC")).toBe("#aabbcc");
    expect(toHex("#11223380")).toBe("#112233");
  });

  it("reads rgb and hsl", () => {
    expect(toHex("rgb(255, 0, 0)")).toBe("#ff0000");
    expect(toHex("rgb(0 128 255 / 50%)")).toBe("#0080ff");
    expect(toHex("hsl(120, 100%, 50%)")).toBe("#00ff00");
    expect(toHex("hsl(0 0% 100%)")).toBe("#ffffff");
  });

  it("reads oklch", () => {
    expect(toHex("oklch(1 0 0)")).toBe("#ffffff");
    expect(toHex("oklch(0 0 0)")).toBe("#000000");
    expect(toHex("oklch(0.5 0 0)")).toBe("#636363");
    expect(toHex("oklch(62.8% 0.2577 29.23deg)")).toBe("#ff0000");
  });

  it("gives null for things it can't read", () => {
    expect(toHex("red")).toBeNull();
    expect(toHex("rgb(1 2)")).toBeNull();
    expect(toHex("")).toBeNull();
  });
});

const model = (id: string, name?: string) => ({ id, info: name ? { name } : {} });

describe("a Google Cloud project", () => {
  it("goes into the address and out again", () => {
    const bare = "https://aiplatform.googleapis.com/v1/publishers/google";
    const full = withProject(bare, " my-inn ");
    expect(full).toBe(
      "https://aiplatform.googleapis.com/v1/projects/my-inn/locations/global/publishers/google",
    );
    expect(projectIn(full)).toBe("my-inn");
    expect(projectIn(withProject(full, "other"))).toBe("other");
    expect(withProject(full, "")).toBe(bare);
    const eu = "https://aiplatform.eu.rep.googleapis.com/v1/publishers/google";
    expect(withProject(eu, "x")).toContain("/projects/x/locations/eu/");
  });
});

describe("service search", () => {
  const list = [
    { name: "OpenRouter", can: ["text", "pictures"] as const },
    { name: "OpenAI", can: ["text", "pictures"] as const },
    { name: "DeepSeek", can: ["text"] as const },
  ];
  const names = (query: string, ability: "text" | "pictures" | null) =>
    findServices(list, query, ability).map((row) => row.name);

  it("filters by name and by what a service can do", () => {
    expect(names("", null)).toHaveLength(3);
    expect(names("open", null)).toEqual(["OpenRouter", "OpenAI"]);
    expect(names("", "pictures")).toEqual(["OpenRouter", "OpenAI"]);
    expect(names("deep", "pictures")).toEqual([]);
  });
});

describe("model facts", () => {
  it("says what matters for a model that paints", () => {
    expect(describeModel({ paint: { references: 1, perPicture: 0.03 } }, "pictures")).toEqual([
      "Uses up to 1 reference picture",
      "From $0.03 a picture",
    ]);
    expect(describeModel({ paint: { references: 0 } }, "pictures")).toEqual([
      "Works from words only",
    ]);
  });
});

describe("model search", () => {
  const list = [
    model("openai/gpt-4o", "GPT-4o"),
    model("anthropic/claude-sonnet", "Claude Sonnet"),
    model("meta/llama-3-8b"),
    model("meta/llama-3-70b"),
  ];

  it("needs every word, in the id or the name", () => {
    expect(searchModels(list, "claude sonnet").shown.map((m) => m.id)).toEqual([
      "anthropic/claude-sonnet",
    ]);
    expect(searchModels(list, "LLAMA 70B").total).toBe(1);
    expect(searchModels(list, "nothing").total).toBe(0);
  });

  it("puts exact and leading matches first", () => {
    const found = searchModels(
      [model("a/gpt-4o-mini"), model("gpt-4o"), model("x/gpt-4o")],
      "gpt-4o",
    );
    expect(found.shown[0]?.id).toBe("gpt-4o");
  });

  it("shows at most a limited number but counts them all", () => {
    const many = Array.from({ length: 450 }, (_, i) => model(`m/model-${i}`));
    const found = searchModels(many, "");
    expect(found.shown).toHaveLength(MAX_SHOWN);
    expect(found.total).toBe(450);
    expect(searchModels(many, "model-4").total).toBe(61);
  });
});

describe("model facts", () => {
  it("writes sizes and prices in plain words", () => {
    expect(formatCount(128_000)).toBe("128K");
    expect(formatCount(1_500_000)).toBe("1.5M");
    expect(formatMemory(128_000)).toBe("Remembers about 96K words");
    expect(formatMemory(undefined)).toBe("Memory size unknown");
    expect(formatPrice({ input: 3, output: 15 })).toBe("$3 in, $15 out per million");
    expect(formatPrice({ input: 0.15, output: 0.6 })).toBe("$0.15 in, $0.6 out per million");
    expect(formatPrice({ input: 0, output: 0 })).toBe("Free");
    expect(formatPrice(undefined)).toBe("Price unknown");
  });

  it("lists pictures and thinking only when true", () => {
    expect(describeModel({ pictures: true, thinking: true })).toContain("Sees pictures");
    expect(describeModel({ pictures: false })).not.toContain("Sees pictures");
  });
});

describe("usage", () => {
  const now = new Date(2026, 5, 15, 14, 30);

  it("starts today at midnight where the user is", () => {
    expect(sinceFor("today", now)).toBe(new Date(2026, 5, 15).getTime());
  });

  it("counts back for the longer ranges and from the start for all", () => {
    expect(now.getTime() - sinceFor("week", now)).toBe(7 * 86_400_000);
    expect(now.getTime() - sinceFor("month", now)).toBe(30 * 86_400_000);
    expect(sinceFor("all", now)).toBe(0);
  });

  it("never calls an unknown price free", () => {
    expect(describeCost({ costUsd: 0, unknownCost: 3, requests: 3 })).toBe("Price unknown");
    expect(describeCost({ costUsd: 1.234, unknownCost: 1, requests: 4 })).toBe(
      "$1.23, plus some unknown",
    );
    expect(describeCost({ costUsd: 1.234, unknownCost: 0, requests: 4 })).toBe("$1.23");
    expect(describeCost({ costUsd: 0.004, unknownCost: null, requests: 1 })).toBe("under $0.01");
    expect(describeCost({ costUsd: 0, unknownCost: 0, requests: 2 })).toBe("$0");
  });

  it("keeps small bars visible", () => {
    expect(barWidth(0, 10)).toBe(0);
    expect(barWidth(0.0001, 10)).toBe(2);
    expect(barWidth(10, 10)).toBe(100);
  });

  it("counts whole days since the last backup", () => {
    expect(daysSince(null, 1_000)).toBeNull();
    expect(daysSince(0, 15 * 86_400_000 + 5)).toBe(15);
  });

  it("builds a continuous daily series for charts and computes metric values", () => {
    const rows = [
      {
        day: "2026-06-13",
        costUsd: 0.15,
        requests: 3,
        inputTokens: 1200,
        outputTokens: 300,
        unknownCost: 0,
      },
      {
        day: "2026-06-15",
        costUsd: 0.4,
        requests: 5,
        inputTokens: 2000,
        outputTokens: 500,
        unknownCost: 0,
      },
    ];
    const week = buildUsageSeries(rows, "week", now);
    expect(week).toHaveLength(7);
    expect(week[0]?.day).toBe("2026-06-09");
    expect(week[4]?.costUsd).toBe(0.15);
    expect(week[5]?.requests).toBe(0);
    const lastDay = week[6];
    expect(lastDay?.tokens).toBe(2500);
    if (lastDay) {
      expect(metricValue(lastDay, "cost")).toBe(0.4);
      expect(metricValue(lastDay, "tokens")).toBe(2500);
      expect(metricValue(lastDay, "requests")).toBe(5);
    }
    expect(shortDayLabel("2026-06-15")).toBe("Jun 15");

    const withBoundary = buildUsageSeries(
      [
        {
          day: "2026-06-08",
          costUsd: 0.2,
          requests: 1,
          inputTokens: 500,
          outputTokens: 100,
          unknownCost: 0,
        },
      ],
      "week",
      now,
    );
    expect(withBoundary[0]?.day).toBe("2026-06-08");
    expect(withBoundary[0]?.costUsd).toBe(0.2);

    const all = buildUsageSeries(rows, "all", now);
    expect(all.map((point) => point.day)).toEqual(["2026-06-13", "2026-06-14", "2026-06-15"]);
  });
});

describe("backup text", () => {
  it("names what is inside, in a fixed order", () => {
    expect(describeCounts({ characters: 1, chats: 3, themes: 9, presets: 0 })).toEqual([
      "3 stories",
      "1 character",
    ]);
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(5 * 1024 ** 2)).toBe("5 MB");
  });
});

describe("welcome steps", () => {
  it("continues at the connection until there is a model or it was skipped", () => {
    expect(stepFor({ hasModel: false, skippedConnect: false })).toBe("connect");
    expect(stepFor({ hasModel: true, skippedConnect: false })).toBe("starter");
    expect(stepFor({ hasModel: false, skippedConnect: true })).toBe("starter");
  });

  it("has two steps", () => {
    expect(STEPS).toHaveLength(2);
  });

  it("ships starters that are original and ready to chat", () => {
    expect(STARTERS.length).toBeGreaterThanOrEqual(2);
    for (const { character } of STARTERS) {
      expect(character.name.trim()).not.toBe("");
      expect(character.greetings.length).toBeGreaterThan(0);
      expect(character.description).not.toBe("");
    }
  });
});

describe("picture sizes typed by hand", () => {
  it("reads a width and a height, in steps of 8", () => {
    expect(readShape("832 × 1216")).toEqual([832, 1216]);
    expect(readShape(" 1000x1500 ")).toEqual([1000, 1504]);
    for (const wrong of ["", "832", "10 x 10", "wide", "9999 x 9999"]) {
      expect(readShape(wrong)).toBeUndefined();
    }
  });
});
