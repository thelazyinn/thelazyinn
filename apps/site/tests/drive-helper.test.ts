import { describe, expect, it } from "vitest";
import { createDriveHelper } from "../api/drive/_shared.js";

function makeHelper(fetchImpl?: typeof globalThis.fetch) {
  return createDriveHelper({
    clientId: "cid-123",
    clientSecret: "csecret-456",
    authUrl: "https://accounts.example/auth",
    tokenUrl: "https://oauth.example/token",
    fetch: fetchImpl,
  });
}

const STATE = "abcdefghijklmnopqrstuvwxyz1234";
const CHALLENGE = "1234567890abcdefghijklmnopqrstuvwxyz1234567";

describe("Google Drive sign-in helper", () => {
  it("redirects desktop start requests to Google and returns the code to 127.0.0.1", () => {
    const helper = makeHelper();
    const start = helper.start(
      new Request(
        `https://thelazyinn.app/api/drive/start?mode=desktop&port=43210&state=${STATE}&code_challenge=${CHALLENGE}`,
      ),
    );
    expect(start.status).toBe(302);
    const googleUrl = new URL(start.headers.get("location") ?? "");
    expect(googleUrl.origin).toBe("https://accounts.example");
    expect(googleUrl.searchParams.get("client_id")).toBe("cid-123");
    expect(googleUrl.searchParams.get("redirect_uri")).toBe(
      "https://thelazyinn.app/api/drive/callback",
    );
    expect(googleUrl.searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/drive.appdata",
    );
    expect(googleUrl.searchParams.get("code_challenge")).toBe(CHALLENGE);

    const cb = helper.callback(
      new Request(
        `https://thelazyinn.app/api/drive/callback?code=auth-code-1&state=${encodeURIComponent(googleUrl.searchParams.get("state") ?? "")}`,
      ),
    );
    expect(cb.status).toBe(302);
    const back = new URL(cb.headers.get("location") ?? "");
    expect(back.origin).toBe("http://127.0.0.1:43210");
    expect(back.searchParams.get("code")).toBe("auth-code-1");
    expect(back.searchParams.get("state")).toBe(STATE);
  });

  it("returns an Android deep-link page and escapes HTML", () => {
    const helper = makeHelper();
    const start = helper.start(
      new Request(
        `https://thelazyinn.app/api/drive/start?mode=android&state=${STATE}&code_challenge=${CHALLENGE}`,
      ),
    );
    const googleState =
      new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const cb = helper.callback(
      new Request(
        `https://thelazyinn.app/api/drive/callback?code=${encodeURIComponent("a<b>c")}&state=${encodeURIComponent(googleState)}`,
      ),
    );
    expect(cb.status).toBe(200);
    return cb.text().then((html) => {
      expect(html).toContain("thelazyinn://drive/callback?");
      expect(html).toContain("Open The Lazy Inn");
      expect(html).not.toContain("<b>");
    });
  });

  it("returns a web postMessage page only for allowed origins", async () => {
    const helper = makeHelper();
    const bad = helper.start(
      new Request(
        `https://thelazyinn.app/api/drive/start?mode=web&origin=https://evil.example&state=${STATE}&code_challenge=${CHALLENGE}`,
      ),
    );
    expect(bad.status).toBe(400);

    const start = helper.start(
      new Request(
        `https://thelazyinn.app/api/drive/start?mode=web&origin=https://web.thelazyinn.app&state=${STATE}&code_challenge=${CHALLENGE}`,
      ),
    );
    const googleState =
      new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const cb = helper.callback(
      new Request(
        `https://thelazyinn.app/api/drive/callback?code=web-code&state=${encodeURIComponent(googleState)}`,
      ),
    );
    const html = await cb.text();
    expect(html).toContain("window.opener.postMessage");
    expect(html).toContain('"https://web.thelazyinn.app"');
    expect(html).toContain('"web-code"');
  });

  it("rejects invalid ports and tampered callback states", () => {
    const helper = makeHelper();
    expect(
      helper.start(
        new Request(
          `https://thelazyinn.app/api/drive/start?mode=desktop&port=80&state=${STATE}&code_challenge=${CHALLENGE}`,
        ),
      ).status,
    ).toBe(400);
    const forged = Buffer.from(
      JSON.stringify({ mode: "web", origin: "https://evil.example", state: STATE }),
    ).toString("base64url");
    expect(
      helper.callback(
        new Request(`https://thelazyinn.app/api/drive/callback?code=x&state=${forged}`),
      ).status,
    ).toBe(400);
  });

  it("exchanges codes and refreshes tokens without leaking client secret", async () => {
    const calls: URLSearchParams[] = [];
    const helper = makeHelper(async (_url, init) => {
      const form = new URLSearchParams(String(init?.body ?? ""));
      calls.push(form);
      if (form.get("refresh_token") === "revoked") {
        return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
      }
      return new Response(
        JSON.stringify({
          access_token: "at-fresh",
          expires_in: 3600,
          ...(form.get("grant_type") === "authorization_code" && { refresh_token: "rt-1" }),
        }),
        { status: 200 },
      );
    });

    const ex = await helper.token(
      new Request("https://thelazyinn.app/api/drive/token", {
        method: "POST",
        headers: { origin: "https://web.thelazyinn.app", "content-type": "application/json" },
        body: JSON.stringify({ grant: "code", code: "c1", code_verifier: "v1" }),
      }),
    );
    expect(ex.status).toBe(200);
    expect(ex.headers.get("access-control-allow-origin")).toBe("https://web.thelazyinn.app");
    const exBody = await ex.json();
    expect(exBody).toEqual({ access_token: "at-fresh", expires_in: 3600, refresh_token: "rt-1" });
    expect(JSON.stringify(exBody)).not.toContain("csecret-456");
    expect(calls[0]?.get("client_secret")).toBe("csecret-456");
    expect(calls[0]?.get("redirect_uri")).toBe("https://thelazyinn.app/api/drive/callback");

    const denied = await helper.token(
      new Request("https://thelazyinn.app/api/drive/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ grant: "refresh", refresh_token: "revoked" }),
      }),
    );
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: "denied" });
  });

  describe("counting", () => {
    function counting(random: number, countFails = false) {
      const counted: { url: string; body: string }[] = [];
      const helper = createDriveHelper({
        clientId: "cid-123",
        clientSecret: "csecret-456",
        tokenUrl: "https://oauth.example/token",
        count: { url: "https://count.example", key: "k" },
        random: () => random,
        fetch: async (url, init) => {
          if (String(url).startsWith("https://count.example")) {
            counted.push({ url: String(url), body: String(init?.body) });
            if (countFails) throw new TypeError("offline");
            return new Response(null, { status: 204 });
          }
          return Response.json({ access_token: "secret-token", expires_in: 3600 });
        },
      });
      const token = (body: object) =>
        helper.token(
          new Request("https://thelazyinn.app/api/drive/token", {
            method: "POST",
            body: JSON.stringify(body),
          }),
        );
      return { counted, token };
    }
    const signIn = { grant: "code", code: "c", code_verifier: "v" };
    const renewal = { grant: "refresh", refresh_token: "r" };

    it("adds one for a sign-in and says nothing about who", async () => {
      const { counted, token } = counting(0.9);
      expect((await token(signIn)).status).toBe(200);
      expect(counted).toEqual([
        { url: "https://count.example/sign-in", body: '{"kind":"sign-in","weight":1}' },
      ]);
    });

    it("counts one renewal in ten, as ten", async () => {
      const skipped = counting(0.5);
      await skipped.token(renewal);
      expect(skipped.counted).toEqual([]);
      const picked = counting(0.05);
      await picked.token(renewal);
      expect(picked.counted.map((c) => c.body)).toEqual(['{"kind":"renewal","weight":10}']);
    });

    it("signs in when the counter is down", async () => {
      expect((await counting(0, true).token(signIn)).status).toBe(200);
    });
  });
});
