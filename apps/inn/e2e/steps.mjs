// Steps shared by the end-to-end checks.
import { waitUntil } from "./cdp.mjs";

export async function step(name, work) {
  const started = Date.now();
  await work();
  console.log(`✓ ${name} (${Date.now() - started} ms)`);
}

export async function firstStart(page, ai, key) {
  await page.click("Take the tour");
  await page.waitForText("Connect an AI");
  await page.click("Add a connection");
  await page.click("Custom address");
  await page.type("Name", "Test service");
  await page.type("Address", ai.url);
  await page.type("Key", key);
  await page.click("Connect");
  // The question after connecting opens the page of the tour's next step.
  await page.click("Choose a model");
  await page.waitForText("2 of 7");
  await page.click("Main model");
  await page.waitForText("Remembers about");
  await page.click("test-model");
  for (const shown of [3, 4, 5, 6, 7]) {
    await page.click(shown === 4 || shown === 5 ? "Not now" : "Next");
    await page.waitForText(`${shown} of 7`);
  }
  // The AI first checks the character and picks the story's settings. None of these may take the
  // first reply's answer.
  const asked = ai.requests.length;
  await page.click("Maren Holloway");
  await waitUntil("the story", () => page.evaluate("location.hash.startsWith('#/story/')"));
  await waitUntil("the checks and the story's setup", () => ai.requests.length >= asked + 2);
}

export async function sendMessage(page, ai, text, ...reply) {
  ai.next(reply);
  await page.type("Your message", text);
  await page.click("Send");
  await page.waitForText(reply.join(""));
}
