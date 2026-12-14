import { defineAddon } from "@thelazyinn/sdk";

// A command-only addon. It asks for no permissions, because it only uses its own arguments.
export default defineAddon({
  register(inn) {
    inn.commands.add({
      name: "d",
      description: "Roll one die",
      usage: "/d 20",
      execute(args) {
        const sides = Number(args.trim() || 6);
        if (!Number.isInteger(sides) || sides < 2 || sides > 1000) {
          return { text: "Pick a die between 2 and 1000 sides, such as /d 20." };
        }
        const roll = (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % sides;
        return {
          text: `d${sides}: ${roll + 1}`,
          view: { type: "badge", text: String(roll + 1), tone: "accent" },
        };
      },
    });
  },
});
