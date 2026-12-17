import { defineAddon } from "@thelazyinn/sdk";

// Adds a scene writer and a painter. The user picks them in Settings, under Pictures.
export default defineAddon({
  register(inn) {
    inn.slots.pictureWriter({
      id: "short",
      name: "Short and plain",
      write(scene) {
        const who = scene.people.map((person) => `${person.name}: ${person.looks}`).join("; ");
        const last = scene.messages.at(-1)?.text.slice(0, 400) ?? "";
        return {
          prompt: [scene.wish ?? last, who, scene.style].filter(Boolean).join(". "),
          leaveOut: "text, captions",
          size: scene.size,
          references: [],
        };
      },
    });

    inn.slots.painter({
      id: "service",
      name: "Example images",
      async paint(request) {
        const response = await inn.net.fetch("https://images.example.com/v1/make", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prompt: request.prompt, avoid: request.leaveOut }),
        });
        if (!response.ok) throw new Error(`The picture service said ${response.status}`);
        return inn.pictures.add(response.bytes(), "image/png", request.prompt.slice(0, 200));
      },
    });
  },
});
