# Mood Tracker

Follows how the characters of a story feel. After each reply it updates the one who spoke:

- **Six stats** on a hexagon: Trust, Affection, Respect, Confidence, Curiosity and Tension. Each story can have its own six, under **Add-ons** in the story panel.
- **A mood map**: from unpleasant to pleasant, and from calm to intense, with a trail of the moods before it.

It opens beside the story on a computer and in the strip above the message box on a phone. Drag a corner of the hexagon to correct a stat by hand. In a story that has already begun, **Read the story so far** fills in everyone at once.

The numbers come from `inn.ai.decide`: fixed questions, answered by the user's decision model or else the helper model, so the model that writes the story isn't slowed down and never has to use a tool. That is one AI request for each reply. The values live in `story.state`, so undo, swipes and branches bring older ones back.

With **Let moods shape the replies** on, the writer gets a short note in words about how the characters feel. Turn it off to only watch.

It comes with the app and is off until the user turns it on, because it asks their AI once more for each reply. `pnpm build` makes `dist/`.
