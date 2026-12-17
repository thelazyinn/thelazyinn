import { useSyncExternalStore } from "react";
import { ask } from "../../lib/engine";
import { createPictureJobs, type Job } from "./jobStore";

export { COUNTDOWN_MS, type Job } from "./jobStore";

export const pictureJobs = createPictureJobs({
  draft: ({ chatId, messageId }) => ask("pictures.draft", { purpose: "moment", chatId, messageId }),
  paint: ({ chatId, messageId, request }) =>
    ask("pictures.paint", { request, purpose: "moment", chatId, messageId, madeBy: "user" }),
  now: () => Date.now(),
});

export function usePictureJobs(): Map<string, Job> {
  return useSyncExternalStore(pictureJobs.subscribe, pictureJobs.all);
}
