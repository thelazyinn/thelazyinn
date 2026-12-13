import { ask } from "../../lib/engine";

/** What a command can reach. The composer fills it in for the story that is open. */
export type CommandContext = {
  chatId: string;
  /** The reply at the end of the story, when there is one. */
  lastReplyId: string | undefined;
  send: (text: string) => Promise<void>;
  undo: () => Promise<void>;
  tell: (text: string) => void;
};

export type Command = {
  /** What follows the slash. */
  name: string;
  hint: string;
  /** Present when the command wants words after it, such as "new name". */
  argument?: string;
  run: (context: CommandContext, argument: string) => Promise<void>;
};

const commands = new Map<string, Command>();

/** Adds a command to the `/` list, such as one an addon brings. Returns how to take it away. */
export function registerCommand(command: Command): () => void {
  commands.set(command.name, command);
  return () => {
    if (commands.get(command.name) === command) commands.delete(command.name);
  };
}

export const listCommands = (): Command[] => [...commands.values()];

const needsReply = (context: CommandContext, then: (id: string) => Promise<unknown>) =>
  context.lastReplyId
    ? then(context.lastReplyId).then(() => undefined)
    : Promise.resolve(context.tell("The story has no reply to work on yet."));

registerCommand({
  name: "continue",
  hint: "Let the last reply go on",
  run: (context) =>
    needsReply(context, (messageId) => ask("turn.continue", { chatId: context.chatId, messageId })),
});
registerCommand({
  name: "regenerate",
  hint: "Write the last reply again",
  run: (context) =>
    needsReply(context, (messageId) =>
      ask("turn.regenerate", { chatId: context.chatId, messageId }),
    ),
});
registerCommand({
  name: "undo",
  hint: "Take back your last message",
  run: (context) => context.undo(),
});
registerCommand({
  name: "me",
  hint: "Write what you do, in italics",
  argument: "what you do",
  run: async (context, argument) => {
    if (argument) await context.send(`*${argument}*`);
    else context.tell("Write what you do after /me.");
  },
});
registerCommand({
  name: "title",
  hint: "Rename the story",
  argument: "new name",
  run: async (context, argument) => {
    if (!argument) return context.tell("Write the new name after /title.");
    await ask("chats.update", { id: context.chatId, title: argument });
    context.tell("Story renamed");
  },
});
registerCommand({
  name: "note",
  hint: "Pin a note the AI always sees",
  argument: "the note",
  run: async (context, argument) => {
    if (!argument) return context.tell("Write the note after /note.");
    await ask("notes.save", { chatId: context.chatId, text: argument });
    context.tell("Note pinned");
  },
});
