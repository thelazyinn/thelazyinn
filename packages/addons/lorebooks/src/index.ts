import {
  defineAddon,
  type Inn,
  type Lorebook,
  type StoryContext,
  type View,
} from "@thelazyinn/sdk";
import { type Hit, readSettings, scanBooks, toInjections } from "./scan.js";

const MAX_CACHED_STORIES = 10;

export default defineAddon({
  register(inn: Inn) {
    const cache = new Map<string, Promise<readonly Lorebook[]>>();

    inn.ui.settings({
      fields: [
        {
          kind: "number",
          name: "scanDepth",
          label: "How many recent messages to look through",
          help: "A lorebook can set its own number.",
          value: 4,
          min: 0,
          max: 50,
        },
        {
          kind: "toggle",
          name: "wholeWord",
          label: "Match whole words only",
          help: "With this on, a note about Ann stays out of a message about Anna.",
          value: true,
        },
      ],
    });

    inn.events.on("lorebooks:changed", () => {
      cache.clear();
      inn.ui.refresh();
    });

    function booksFor(chatId: string): Promise<readonly Lorebook[]> {
      const known = cache.get(chatId);
      if (known) return known;
      const loading = inn.lorebooks.forStory(chatId);
      cache.set(chatId, loading);
      loading.catch(() => cache.delete(chatId));
      const oldest = cache.keys().next().value;
      if (cache.size > MAX_CACHED_STORIES && oldest !== undefined) cache.delete(oldest);
      return loading;
    }

    async function scan(story: StoryContext): Promise<{ books: readonly Lorebook[]; hits: Hit[] }> {
      const [books, settings] = await Promise.all([booksFor(story.chatId), inn.settings.get()]);
      const messages = story.messages.map((message) => message.text);
      const hits = scanBooks(books, messages, story.userText, readSettings(settings), (text) =>
        inn.ai.countTokens(text),
      );
      return { books, hits };
    }

    inn.prompt.inject(async (story) => toInjections((await scan(story)).hits));

    inn.ui.panel({
      id: "lore",
      title: "Lore in this story",
      icon: "lucide:book-open",
      async render(story): Promise<View> {
        if (!story) return { type: "text", text: "Open a story to see its lore.", style: "muted" };
        const { books, hits } = await scan(story);
        if (books.length === 0) {
          return {
            type: "text",
            text: "No lorebooks are linked to this story yet.",
            style: "muted",
          };
        }
        const used = hits.filter((hit) => !hit.leftOut).length;
        const sections = books.map((book): View => {
          if (!book.isEnabled) {
            return {
              type: "section",
              title: book.name,
              children: [{ type: "text", text: "This lorebook is turned off.", style: "muted" }],
            };
          }
          const mine = hits.filter((hit) => hit.book.id === book.id);
          return {
            type: "section",
            title: book.name,
            children:
              mine.length === 0
                ? [
                    {
                      type: "text",
                      text: "Nothing from this lorebook is in use right now.",
                      style: "muted",
                    },
                  ]
                : [
                    {
                      type: "facts",
                      items: mine.map((hit) => ({
                        label: hit.entry.name,
                        value: hit.leftOut
                          ? `${hit.why}, but left out: no room in this lorebook`
                          : hit.why,
                      })),
                    },
                  ],
          };
        });
        return {
          type: "column",
          children: [
            {
              type: "text",
              text:
                used === 0
                  ? "No notes are in use right now."
                  : `${used} notes are in use right now.`,
              style: "muted",
            },
            ...sections,
          ],
        };
      },
    });
  },
});
