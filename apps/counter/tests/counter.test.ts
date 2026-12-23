import { describe, expect, it } from "vitest";
import counter from "../src/index.js";

const REPORT = {
  storage: "drive",
  devices: 2,
  changes: "11-100",
  version: "0.4.0",
  app: "android",
  system: "android",
};

function service(key?: string) {
  const points: unknown[] = [];
  const env = { COUNTS: { writeDataPoint: (p: unknown) => void points.push(p) }, HELPER_KEY: key };
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const request = new Request(`https://count.example${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    return (await counter.fetch(request, env)).status;
  };
  return { points, post };
}

describe("the counter", () => {
  it("adds a report", async () => {
    const { points, post } = service();
    expect(await post("/report", REPORT)).toBe(204);
    expect(points).toEqual([
      {
        blobs: ["report", "drive", "11-100", "android", "android", "0.4.0"],
        doubles: [1, 2],
      },
    ]);
  });

  it.each([
    ["an extra field", { ...REPORT, email: "ada@example.com" }],
    ["free text", { ...REPORT, storage: "Ada's storage" }],
    ["text as a version", { ...REPORT, version: "0.4.0 ada" }],
    ["an exact number of changes", { ...REPORT, changes: 57 }],
    ["too many devices", { ...REPORT, devices: 1000 }],
    ["no object", null],
    ["far too much text", { ...REPORT, storage: "x".repeat(100_000) }],
  ])("keeps nothing of a report with %s", async (_, body) => {
    const { points, post } = service();
    expect(await post("/report", body)).toBe(400);
    expect(points).toEqual([]);
  });

  it("takes sign-ins only from the sign-in helper", async () => {
    const { points, post } = service("helper-key");
    const body = { kind: "renewal", weight: 10 };
    expect(await post("/sign-in", body)).toBe(403);
    expect(await post("/sign-in", body, { authorization: "Bearer helper-key" })).toBe(204);
    expect(points).toEqual([{ blobs: ["renewal"], doubles: [10] }]);
    expect(await service().post("/sign-in", body, { authorization: "Bearer undefined" })).toBe(403);
  });
});
