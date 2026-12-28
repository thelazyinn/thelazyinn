import { afterEach, expect, it, vi } from "vitest";
import { openMicrophone } from "../src/screens/voice/microphone";

afterEach(() => vi.unstubAllGlobals());

it("tells an iPhone when the microphone is on, and gives the sound back when it can't open", async () => {
  const kinds: string[] = [];
  const audioSession = {
    set type(kind: string) {
      kinds.push(kind);
    },
  };
  const getUserMedia = vi.fn(async () => {
    expect(kinds).toEqual(["play-and-record"]);
    throw Object.assign(new Error("no"), { name: "NotAllowedError" });
  });
  vi.stubGlobal("navigator", { audioSession, mediaDevices: { getUserMedia } });
  await expect(
    openMicrophone(
      () => {},
      () => {},
    ),
  ).rejects.toMatchObject({ why: "refused" });
  expect(kinds).toEqual(["play-and-record", "playback"]);
});
