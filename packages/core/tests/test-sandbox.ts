import { type AddonDefinition, SDK_API_VERSION } from "@thelazyinn/sdk";
import { addonRuntime, type Port, type Sandbox } from "../src/index.js";

/** Two joined ports without a browser. Messages arrive later, as they do between a page and a worker. */
function channel(): [Port, Port] {
  const make = (): Port => ({ postMessage: () => {}, onmessage: null });
  const [a, b] = [make(), make()];
  a.postMessage = (message) => void Promise.resolve().then(() => b.onmessage?.({ data: message }));
  b.postMessage = (message) => void Promise.resolve().then(() => a.onmessage?.({ data: message }));
  return [a, b];
}

/**
 * Runs addons in the test itself. It hides nothing from them, so it only checks the app's side;
 * the closed-off frame is checked in a real browser by the end-to-end tests.
 */
export function testSandbox(): Sandbox & {
  /** Gives the code text that starts this addon. */
  add(definition: AddonDefinition): string;
  /** Gives the code text for something that speaks to the app directly. */
  addRaw(speak: (port: Port) => void): string;
  killed: string[];
} {
  const addons = new Map<string, AddonDefinition | ((port: Port) => void)>();
  const killed: string[] = [];
  const add = (value: AddonDefinition | ((port: Port) => void)) => {
    const code = `addon-${addons.size + 1}`;
    addons.set(code, value);
    return code;
  };
  return {
    add,
    addRaw: add,
    killed,
    async start({ addonId, code }) {
      const [outside, inside] = channel();
      const addon = addons.get(code);
      if (typeof addon === "function") addon(inside);
      else {
        addonRuntime(inside, async () => ({ default: addon as AddonDefinition }), {
          addonId,
          sdkVersion: SDK_API_VERSION,
        });
      }
      return {
        port: outside,
        kill: () => {
          killed.push(addonId);
          inside.onmessage = null;
        },
      };
    },
  };
}
