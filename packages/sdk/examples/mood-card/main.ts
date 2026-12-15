import { defineAddon, type View } from "@thelazyinn/sdk";

const MOODS = ["calm", "playful", "tense"];

// A card that keeps one value in the story. Undo, swipes and branches bring older moods back.
export default defineAddon({
  register(inn) {
    inn.draw.part("chat.aboveBox", {
      how: "after",
      render(story): View {
        const mood = story.state.get<string>() ?? MOODS[0] ?? "calm";
        return {
          type: "row",
          children: [
            { type: "text", text: "Mood" },
            { type: "badge", text: mood, tone: "accent" },
            ...MOODS.filter((other) => other !== mood).map(
              (other): View => ({
                type: "button",
                label: other,
                onPress: { action: "set", value: other },
              }),
            ),
          ],
        };
      },
      onAction(action, story) {
        if (
          action.action === "set" &&
          typeof action.value === "string" &&
          MOODS.includes(action.value)
        ) {
          story.state.set(action.value);
          inn.draw.refresh("chat.aboveBox");
        }
      },
    });
  },
});
