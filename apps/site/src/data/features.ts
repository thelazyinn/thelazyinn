export interface Feature {
  id: string;
  /** What the spine says. */
  label: string;
  title: string;
  intro: string;
  items: readonly (readonly [string, string])[];
  link?: { href: string; label: string };
}

/** Everything the app does, one book for each group. The bookshelf in the last room shows them. */
export const features: readonly Feature[] = [
  {
    id: "story",
    label: "Your story",
    title: "Write it your way.",
    intro: "Every reply is a suggestion. Keep it, change it, or try again.",
    items: [
      ["Swipe for another reply.", "Keep them all, and pick the one you like."],
      [
        "Take another path.",
        "Branch from any message and move between branches whenever you want.",
      ],
      ["Undo.", "Step back, and what you wrote returns to the message box."],
      ["Edit anything.", "Yours or the AI’s. Fix it in place, or resend it and start a new path."],
      ["Continue.", "Let a reply that ended too soon keep going."],
      [
        "Write as me.",
        "Stuck? Let the AI suggest your next line, then change it before you send it.",
      ],
      ["Send pictures.", "Show the AI a place or a face, if your model can see pictures."],
      [
        "Nothing gets lost.",
        "If the app closes in the middle of a reply, the part you had is still there.",
      ],
    ],
  },
  {
    id: "characters",
    label: "Characters",
    title: "Bring everyone.",
    intro: "One character or a whole crowd, yours or someone else’s.",
    items: [
      [
        "Character cards.",
        "Import the cards you already have, with their pictures, greetings and lore. Export yours to share.",
      ],
      [
        "Group stories.",
        "Put several characters in one story. Choose who speaks next, or let the AI decide.",
      ],
      ["A different AI for each.", "Give a character its own model if you like."],
      [
        "Be anyone.",
        "Make several versions of yourself, and switch in the middle of a story. Write one yourself, let the AI write it from a few words or pictures, or play a character from your library.",
      ],
      [
        "Tidy up a card.",
        "One button cleans an imported card, and a small badge shows it’s done. Greetings are only touched if you say so.",
      ],
      [
        "Rewrite one part.",
        "Redo just the description, scenario or personality. Read the original, edit the new one, then replace it or keep a copy.",
      ],
      [
        "Your own opening.",
        "Write the first message yourself, or have the story’s AI write one that fits the cast. It sits beside the greeting as another swipe.",
      ],
      [
        "Pictures inside cards.",
        "Pictures in a card’s text stay hidden until you tap them. You choose whether they ever load by themselves.",
      ],
      [
        "Browse your way.",
        "Discover shows posters in a grid or a plain list, and remembers your choice.",
      ],
      [
        "Lorebooks.",
        "Write down your world once. The right details reach the AI when they come up.",
      ],
    ],
  },
  {
    id: "pictures",
    label: "Pictures",
    title: "Pictures, when you want one.",
    intro: "Nothing is painted until you ask. You choose the painter, and you pay them directly.",
    items: [
      [
        "Illustrate this moment.",
        "From any message. The AI describes the scene first, so you can pause and change the description before it is painted.",
      ],
      [
        "Faces for everyone.",
        "Give characters and personas a Looks note, then paint a portrait from it and use it as their picture.",
      ],
      [
        "Start from pictures.",
        "Give a character up to four pictures and a few words. A model that can see them fills in the card, and you check it before you save.",
      ],
      [
        "Your painter.",
        "Use a big service, a small one, or ComfyUI on your own computer. The app writes each description the way that model likes it.",
      ],
      [
        "Faces stay the same.",
        "Portraits go along with models that take them, and clothes follow the story.",
      ],
      [
        "Let the story add one.",
        "A switch on each story, off by default. The picture is made after the reply, so replies are never slowed down.",
      ],
      ["Kept small and kept with you.", "Pictures are stored compactly and travel in your backup."],
    ],
  },
  {
    id: "voice",
    label: "Voice and dictation",
    title: "Listen, and speak.",
    intro: "Off until you choose a voice. You pay the service you picked, never us.",
    items: [
      ["Read aloud.", "One voice reads a reply, and can start while it is still being written."],
      [
        "Performed.",
        "The narrator and the characters get voices of their own, with feeling in how they speak.",
      ],
      [
        "Everyone sounds like themselves.",
        "Give characters a voice, and listen to it before you choose.",
      ],
      [
        "Speak your part.",
        "Your words appear while you talk. Change them first, or send them straight away.",
      ],
      [
        "Names spelled right.",
        "Characters and places from your story go along, where the service can use them.",
      ],
      ["No recordings kept.", "And addons can’t use the microphone."],
    ],
  },
  {
    id: "long-stories",
    label: "Long stories",
    title: "Made for stories that go on.",
    intro: "No AI can read an endless story at once, so the app remembers the oldest part for it.",
    items: [
      [
        "It remembers.",
        "When a story grows too long, its oldest part becomes chapters and memories. The ones that fit the moment go along with your message. You can read, change, pin or forget them.",
      ],
      ["A memory gauge.", "See how full the AI’s memory is, and what is filling it."],
      ["A line in the story.", "It marks where the AI starts reading. You decide when it moves."],
      ["A warning before the limit.", "Nothing is left out without telling you."],
      ["Pinned notes.", "Facts you pin are always sent."],
      ["Find anything.", "Search every story you’ve written."],
      ["Keep them tidy.", "Folders, pins, and an archive for finished stories."],
    ],
  },
  {
    id: "sync",
    label: "Sync",
    title: "On every device you use.",
    intro: "Your stories follow you through storage you own, with no account with us.",
    items: [
      [
        "Desktop, Android, iPhone and the web.",
        "Stories, characters, settings and pictures stay in step.",
      ],
      [
        "Your own storage.",
        "Google Drive, a WebDAV server or an S3 bucket. Sign in to the same one on each device and they find each other.",
      ],
      [
        "A password if you want one.",
        "Then only you can read the copy in your storage. Without one, anyone who gets into that storage, including the company that runs it, could read your stories.",
      ],
      [
        "Every device in one list.",
        "The others tell you when a new one joins, and you can remove any of them.",
      ],
      ["Two edits, your choice.", "If a story changed in two places, you choose which to keep."],
      [
        "Keys are your call.",
        "Sending AI keys between devices is off until you turn it on, and needs a password.",
      ],
    ],
  },
  {
    id: "moods",
    label: "Moods",
    title: "See how they feel.",
    intro: "The Mood Tracker comes with the app. Turn it on when you want it.",
    items: [
      [
        "Six stats for each character.",
        "Trust, affection, tension and more, or six of your own, updated after each reply.",
      ],
      [
        "A map of their mood.",
        "From calm to intense and from bad to good, with a trail of how they got there.",
      ],
      ["It shapes the story.", "The AI knows how they feel. Or turn that off and only watch."],
      ["It all goes back with you.", "Undo a turn, and the hurt is undone too."],
    ],
  },
  {
    id: "looks",
    label: "Looks",
    title: "A chat, a novel or a script.",
    intro: "The same story, set the way you like to read.",
    items: [
      ["Three ways to read.", "Chat bubbles, a page of a book or a play script."],
      ["Eight looks.", "Light and dark."],
      ["Everyone has a color.", "In a group, each character has a soft color of their own."],
      ["Fonts for reading.", "Choose the font, size, spacing and width."],
      ["Dialogue stands out.", "Speech, actions and narration each get their own style."],
      [
        "Replies appear smoothly.",
        "Words fade in as they arrive, in order, with thinking and tool results as their own pieces.",
      ],
      [
        "One calm design.",
        "The same tabs, menus and sheets everywhere, with quiet motion that stays out of your way.",
      ],
      ["Share a look.", "A theme is one small file."],
    ],
  },
  {
    id: "writing",
    label: "How the AI writes",
    title: "Simple switches. Deep control.",
    intro: "Leave it alone and it works. Open it up and everything is there.",
    items: [
      [
        "Presets with real controls.",
        "Change the tone, length and style with switches and sliders, in their own tab in the story drawer.",
      ],
      ["Make your own.", "Build, copy, share and import presets."],
      ["Bring old ones along.", "Convert presets made for other roleplay apps."],
      ["See what was sent.", "Read exactly what the AI got, and which part came from where."],
      [
        "Nothing is hidden.",
        "Even the app’s own built-in instructions can be read, changed and reset.",
      ],
    ],
  },
  {
    id: "ai",
    label: "Your own AI",
    title: "Any AI you like.",
    intro: "Bring your own key, or run a model on your own computer.",
    items: [
      ["Connect several.", "Pick a main model, and a cheaper one for small jobs."],
      ["Choose per story.", "Or per character."],
      ["Know the cost.", "See roughly what a reply could cost, and what you’ve spent over time."],
      ["Clear problems.", "If a connection fails, the app tells you why in plain words."],
      [
        "Read its thinking.",
        "If the model shares it, one tap opens it. It stays out of the story.",
      ],
    ],
  },
  {
    id: "addons",
    label: "Addons",
    title: "Make it something else.",
    intro:
      "Addons can give the AI new tools, add windows and buttons, change how the chat looks, or replace it completely.",
    items: [
      ["You see what it wants.", "Each addon asks in plain language before it’s installed."],
      ["Your keys stay out of reach.", "No addon can read them."],
      ["Limits on spending.", "An addon can’t quietly use up your AI credit."],
      ["Trouble stays small.", "If an addon breaks, it’s switched off and your chat carries on."],
      ["Install from anywhere.", "Add one from a file or a link."],
      ["They work together.", "Addons can share things like health, so one can build on another."],
      [
        "One quick look.",
        "Every addon that has a summary shares a single button above Send, or one strip to swipe on a phone, so the message box stays clear.",
      ],
      [
        "They can ask the app.",
        "For a picture, a reading or a quick choice, made with the models you picked and within your limits.",
      ],
    ],
    link: { href: "/docs/addons/quickstart", label: "Make your own addon" },
  },
  {
    id: "private",
    label: "Private by default",
    title: "Yours, and only yours.",
    intro: "No account, no tracking, and a copy only where you put it.",
    items: [
      ["No account, no tracking.", "Open the app and begin."],
      ["Saved on your device.", "We have no server that holds your stories."],
      [
        "Locked keys.",
        "Your AI keys are encrypted, and each one only works with the service it belongs to. Add a passphrase if you want.",
      ],
      ["One backup file.", "Move everything except your keys to another device."],
      ["Take a story with you.", "Save it as plain text to read anywhere."],
    ],
  },
  {
    id: "every-day",
    label: "Every day",
    title: "Small things that help.",
    intro: "The little details you notice after a week.",
    items: [
      [
        "Close the window.",
        "On a computer, the reply finishes in the background and the app tells you when it’s ready.",
      ],
      ["Shortcuts.", "/ for commands, # for text you use often, @ to choose who speaks."],
      ["Press and hold.", "On a touch screen, hold a message to open its menu."],
      [
        "A message box that gets out of the way.",
        "It stays small, and opens to full width when you start to type. Take back keeps what you wrote.",
      ],
      [
        "A gentle buzz.",
        "Off, Subtle or Organic. The taps follow the words as they appear, and the phone apps play them as real taps.",
      ],
      [
        "Less to hunt for.",
        "New personas, characters and pictures are one tap from where you are, and icon buttons say what they do.",
      ],
      ["A cleaner desktop window.", "The title bar blends into the app."],
      ["Updates when you say so.", "Nothing installs by itself."],
      ["On your computer or in the browser.", "The browser version can be installed like an app."],
    ],
  },
  {
    id: "not-yet",
    label: "Not here yet",
    title: "Still on the way.",
    intro: "We’d rather tell you now than have you look for it.",
    items: [
      ["Recaps.", "A short reminder when you come back to a story."],
      ["Bookmarks.", "And a map of a story’s branches."],
    ],
    link: { href: "https://github.com/thelazyinn/thelazyinn", label: "Come and help" },
  },
];
