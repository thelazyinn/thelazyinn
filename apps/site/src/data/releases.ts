export interface Release {
  id: string;
  name: string;
  date?: string;
  dateLabel?: string;
  note: string;
  lead: string;
  big: readonly (readonly [string, string])[];
  small: readonly string[];
  heads?: string;
  tag?: string;
}

export const releases: readonly Release[] = [
  {
    id: "v0-5-1",
    name: "0.5.1",
    date: "2026-12-30",
    dateLabel: "30 December 2026",
    tag: "v0.5.1",
    note: "The newest release",
    lead: "Let the AI help you decide who you are, take back a deleted message, and find everything a little sooner.",
    big: [
      [
        "Personas with AI.",
        "Say who you want to be in a few words, with up to four pictures if you like, or play a character from your library. Refine the text afterwards, and look at the old one before you use the new one. Nothing is kept until you save.",
      ],
      [
        "Sound on iPhone, put right.",
        "Voices, backgrounds and effects are started again together after the microphone and when you come back to the app, and no player is left standing in the Dynamic Island. If the sound can’t be brought back, the app says so.",
      ],
      [
        "Steadier on phones.",
        "The top bar stays where it is when the keyboard opens on an iPhone, and a message you send no longer disappears for a moment. Sheets open faster and follow your finger.",
      ],
      [
        "Undo, and More.",
        "A deleted message can be put back for a while. On touch screens every message has a More button, and a right-click or a long press opens the same menu.",
      ],
      [
        "One place for each thing.",
        "Voice has its own page in Settings, backup and sync sit together, and a story has one Memory and one Writing section.",
      ],
      [
        "A softer look.",
        "Two new typefaces, gentler colors for spoken lines, clearer dark cards and small drawings.",
      ],
    ],
    small: [
      "Send a first message without an AI and the app offers to connect one. The reply comes once that is done.",
      "The app asks before text you typed in a sheet is lost.",
      "Looking at a reply’s other versions and writing a new one are separate buttons now.",
      "The Mac app has a real menu bar, and Cmd+K finds every settings page.",
      "Buttons are easier to hit, hints are easier to read, and the text follows the text size of your device.",
      "With reduced motion on, less of the app moves.",
      "A field low on a page moves into view when the keyboard would cover it.",
    ],
  },
  {
    id: "v0-5-0",
    name: "0.5.0",
    date: "2026-12-28",
    dateLabel: "28 December 2026",
    tag: "v0.5.0",
    note: "Released",
    lead: "Talk with your characters out loud, let long stories be remembered, and take the inn along on an iPhone.",
    big: [
      [
        "Talk with a story out loud.",
        "Voice mode fills the screen: you speak, and the characters answer in their own voices, with a narrator if you like. Tap to cut in, and the story keeps only what you heard. Turn on background sounds and there is rain on the roof, a fire, or a door that slams at the right word.",
      ],
      [
        "Stories that remember.",
        "When a story grows too long for the AI to read whole, its oldest part is written down as chapters and memories, and the ones that fit the moment go along with your next message. Open the ring in the message box to read, change, pin or forget them. It is on for every story and costs a little, so choose a cheap helper model for it.",
      ],
      [
        "On iPhone and iPad.",
        "The inn now has an app there too, with the same features as on Android. You install it with SideStore or AltStore, and the guide shows how.",
      ],
      [
        "Hear it, or say it.",
        "Have replies read by one voice, or performed by a narrator and the characters. Speak your messages instead of typing them. You choose the services, and they stay off until you do.",
      ],
      [
        "One place for every model.",
        "Settings, Models has the AI for stories, pictures, voice and small jobs, with recommended models and what each one costs. Google Vertex AI, ElevenLabs and ComfyUI are new, and other services can do more than before.",
      ],
      [
        "Better pictures.",
        "Each description is written the way your painter likes it, and portraits go along with models that take them, so faces stay the same. A small model can decide which moments deserve a picture.",
      ],
      [
        "Groups that talk to each other.",
        "Several characters can answer before it is your turn. Everyone has a soft color of their own, which you can change.",
      ],
      [
        "A new look on phones and tablets.",
        "Frosted bars, a floating menu, larger text and buttons made for thumbs. Novel now reads like a page of a book, and Tavern Script like a play. Everything opens, closes and glides in one calm way, on the computer too.",
      ],
      [
        "An easier start.",
        "New here? The app opens on your stories, with three characters to begin with and a short tour if you want it. Been here before? Take the tour from Settings, About.",
      ],
      [
        "The Mood Tracker takes over from the RPG tools.",
        "It follows how the characters feel as the story goes on. Turn it on under Addons. The dice and trackers that came with the app are gone.",
      ],
    ],
    small: [
      "New story from here, in a message’s menu, copies a story up to that message, so you can take it somewhere else.",
      "Lorebooks and preset import are part of the app now, not addons. Your lorebooks stay as they were.",
      "A new story sets up the default preset from its characters, shows what it chose, and lets you undo it.",
      "Each new card is read once by a small model. NSFW cards are blurred while mature content is off, and sexual scenes stay off when someone in the story is under 18. You can turn the check off.",
      "Addons open beside the story on a computer, and share one strip above the message box on a phone.",
      "Keep texts you use often under Settings, Writing.",
      "Four ways for new text to come in, under Settings, Appearance.",
      "Every part of the app has a guide on our website, one press away.",
      "Running out of credit, a daily limit or a key without permission each get a message that says what to do.",
      "The AI now reads up to 100,000 tokens of a story at first, where it was 200,000. You can change that for each story.",
      "If you sync, update all your devices. A connection you add in this version waits on an older one until it is updated.",
      "For addon authors: SDK 0.5 can ask for a decision, a picture or a reading. A few older hooks are gone, and an addon that needs them is turned off with the reason.",
    ],
    heads:
      "ElevenLabs and ComfyUI were built from their documentation and not yet tried with the real services. If something doesn’t work there, tell us. Voices, pictures and memories are made with your own key, so your service charges you for them.",
  },
  {
    id: "v0-4-0",
    name: "0.4.0",
    date: "2026-12-24",
    dateLabel: "24 December 2026",
    tag: "v0.4.0",
    note: "Released",
    lead: "Sync is simpler and steadier: sign in to your storage on a new device, and your stories arrive.",
    big: [
      [
        "If you sync, update all your devices first.",
        "Install this version on every device before you add, remove or change anything in the sync settings. A device still on 0.3 doesn’t notice when you remove it.",
      ],
      [
        "New devices join by themselves.",
        "Sign in to the same storage and everything comes from there, stories first and pictures after. No other device has to be open, and there is nothing to allow. Your other devices tell you who joined.",
      ],
      [
        "The password is up to you.",
        "Sync works without one, but then anyone who gets into your storage, including the company that runs it, could read your stories. Add your own, at least 8 characters, and only you can. If you already sync, your passphrase stays as your password.",
      ],
      [
        "Saved within seconds.",
        "Every change goes to your storage a few seconds after you make it, on Google Drive too.",
      ],
    ],
    small: [
      "Syncing API keys needs a password. The app takes you to it when you turn that on.",
      "Sync carries on as soon as the internet is back, and a short notice says when you go offline and when you return.",
      "Once a new connection works, the app offers to take you to the models.",
      "After an update, the app shows what is new once. You can read it again in Settings, App.",
      "Removing a device turns sync off there and keeps its stories.",
      "While sync is on, the app sends a few anonymous numbers once a day to help us improve it. To stop it, turn off “Help improve sync” in Settings, Sync.",
      "One line in Settings says how sync is doing, and what to do when something is wrong.",
    ],
    heads:
      "This version was tried with real Google Drive on a Mac and an Android phone, and with stories from 0.3. Other storage services were tested with stand-ins, so keep a backup of anything you can’t lose.",
  },
  {
    id: "v0-3-0",
    name: "0.3.0",
    date: "2026-12-19",
    dateLabel: "19 December 2026",
    tag: "v0.3.0",
    note: "Released",
    lead: "Your stories can follow you from one device to another, locked so that only you can read them.",
    big: [
      [
        "Sync between devices.",
        "Stories, characters, settings and pictures stay in step across desktop, Android and the web. Everything is locked on your device before it leaves, and there is no account with us.",
      ],
      [
        "Your own storage.",
        "Keep the locked files in Google Drive, on a WebDAV server such as Nextcloud, or in an S3 bucket. An addon can add another place.",
      ],
      [
        "One passphrase.",
        "The first device suggests six plain words. You copy them once, then type them on each new device. Anyone with your storage but not the passphrase can read nothing.",
      ],
      [
        "Allow each new device.",
        "A new device asks, and you allow it from one you already use. Settings shows every device with its name and kind, and you can remove one you have lost.",
      ],
      [
        "See what it is doing.",
        "Joining, saving and removing show each step, a bar, and how long is left. Close the app halfway and it picks up where it stopped.",
      ],
      [
        "Two edits, your choice.",
        "If a story changed on two devices, the app asks which to keep. Once you answer on one device, the others follow.",
      ],
      [
        "Keys can travel too.",
        "A switch, off unless you turn it on, sends your AI keys between your devices, locked with the same passphrase. Services on your own computer or network never travel.",
      ],
    ],
    small: [
      "Changes reach your other devices quickly when both are open, and through your storage otherwise.",
      "A reply that needs a key this device doesn’t have now asks sync for it first, and says why if it can’t.",
      "A device that was removed is told so, instead of being asked for the passphrase.",
      "A lost passphrase can be reset. Your other devices then ask for the new one.",
      "Stories you had before joining are kept, and a safety copy is made first.",
    ],
    heads:
      "Sync is new. It has been tried between a Mac, a browser and an Android phone, but not yet over every storage service and network, so keep a backup of anything you can’t lose. If something looks wrong, tell us.",
  },
  {
    id: "v0-2-0",
    name: "0.2.0",
    date: "2026-12-17",
    dateLabel: "17 December 2026",
    tag: "v0.2.0",
    note: "Released",
    lead: "Pictures arrive, character cards get easier to look after, and the whole app gets a calmer, more careful look.",
    big: [
      [
        "Make pictures.",
        "Illustrate any moment from a message’s menu. The AI writes a description first, and you can pause it and change it before anything is painted. Paint portraits for characters and personas, or pick a painter you already pay for: any OpenAI-style images service, or Gemini image models.",
      ],
      [
        "Start a character from pictures.",
        "Give it up to four pictures, a name and a few words, and a model that can see them fills in the card. It opens unsaved, so you can change anything first.",
      ],
      [
        "Let the story AI add a picture.",
        "A switch on each story, off unless you turn it on. The picture is made after the reply is saved, so it never slows a reply down.",
      ],
      [
        "Tidy up a card.",
        "One button cleans up an imported card: stray taglines in the name, an old premise tucked into the scenario. A small “Tidied for The Lazy Inn” badge shows it’s done, and it survives editing and export.",
      ],
      [
        "Rewrite one part of a card.",
        "A small wand beside Description, Looks, Scenario, Personality and Example dialogue rewrites just that part. You can read the original, edit the result, then replace it or save a copy.",
      ],
      [
        "Your own opening.",
        "Write the first message of a story yourself, or have the story’s model write one that fits the cast, your persona and your notes. It is kept as a swipe next to the greeting.",
      ],
      [
        "A reworked chat screen.",
        "Replies are drawn in order, with thinking and tool results as their own pieces. Dice rolls and tracker changes show in the chat, and every addon with a quick look shares one button above Send.",
      ],
      [
        "One design, everywhere.",
        "One type scale, one tab style with a sliding pill, and menus, sheets and dialogs that glide instead of snapping. Everything feels like it belongs to the same app.",
      ],
      [
        "Addon SDK 0.4.",
        "Addons can add their own picture writers and painters. Nothing breaks: addons made for 0.3 keep working.",
      ],
    ],
    small: [
      "A Looks field for characters and personas, with a button that drafts it from the rest of the card.",
      "Press and hold a message to open its menu on a touch screen.",
      "Vibration is now Off, Subtle or Organic, and the taps follow the words as they appear. On Android they are real native taps.",
      "The message box opens to full width when you type, and stays small when you don’t.",
      "Add a new persona from the message box, the cast list, or the new story sheet.",
      "Import, From pictures and New share one + New menu in the Library.",
      "Discover has a poster grid or a list, and remembers which you chose. Stretched thumbnails are fixed.",
      "The story drawer has its own Preset tab, and addons fold away above your notes.",
      "A seamless title bar on desktop, and words that fade in smoothly as a reply arrives.",
      "Take back keeps the text you typed, and Write as me shows you the error if it fails.",
      "Pictures in character cards are shown only when you tap them. There is a setting to load them automatically, and it starts off.",
      "Icon buttons have tooltips, and form controls are smaller on desktop.",
      "A long list of tags on a character page no longer pushes everything else down.",
      "Fixed a reply that flashed blank as it finished.",
      "Fixed pictures that stayed blank after a reload.",
      "Fixed a picture that went missing when the same file was saved twice in the browser.",
    ],
    heads:
      "Pictures have been tried against a test server so far, not against every provider. If a painter misbehaves with yours, please tell us.",
  },
  {
    id: "v0-1-2",
    name: "0.1.2",
    date: "2026-12-15",
    dateLabel: "15 December 2026",
    tag: "v0.1.2",
    note: "Released",
    lead: "The app can update itself when you say so, and the documentation has a home.",
    big: [
      [
        "Updates inside the app.",
        "On Windows the update downloads and installs when you press Restart to install. On macOS the new disk image downloads, its checksum is checked, and it opens ready to drag into Applications. On Android the signed APK is checked and handed to Android’s own update prompt.",
      ],
      [
        "A documentation site.",
        "Guides for using the app, and everything you need to build an addon: a ten-minute quickstart, how the sandbox works, and a cookbook of copy-and-paste examples for SDK 0.3.",
      ],
      [
        "Docs for AI coding tools.",
        "A plain-text version of the whole documentation, for the assistant you build addons with.",
      ],
    ],
    small: [
      "The Download buttons are the same width, centred, and pick the right one for your device.",
      "The docs menu works the same on phones as on a computer.",
      "Docs text and spacing were tidied for reading.",
      "A link to the addon template, so a new addon starts from something that works.",
    ],
  },
  {
    id: "v0-1-1",
    name: "0.1.1",
    date: "2026-12-15",
    dateLabel: "15 December 2026",
    tag: "v0.1.1",
    note: "Released",
    lead: "Things we found by using the app on a real phone and a real Mac.",
    big: [
      [
        "Addons on Android.",
        "They were switched off until the sandbox passed its attack tests on a phone. It did, so they are on.",
      ],
      [
        "A page for each thing in Discover.",
        "Open a character, look, preset, lorebook or addon and see a live preview before you install it.",
      ],
      [
        "A Download page.",
        "It picks the right download for your device and explains first-launch warnings in plain words.",
      ],
    ],
    small: [
      "Headers sit clear of the status bar and gesture bar on Android.",
      "The Android back gesture closes sheets and goes back a screen. It only leaves the app from the story list.",
      "Swiping between tabs in the Library and Discover no longer fights the edge gesture.",
      "Mature cards are hidden until you turn on a switch in Settings. The age question at the start is gone.",
      "Check for updates is in Settings.",
      "The story typeface is a dropdown, and conversation width is hidden on phones where it did nothing.",
      "A Discover addon that failed to install now installs.",
      "Nine new storybook pictures, and a new preset called Hearthside Storyteller.",
      "The Mac app icon fills its square.",
    ],
  },
  {
    id: "v0-1-0",
    name: "0.1.0",
    date: "2026-12-15",
    dateLabel: "15 December 2026",
    tag: "v0.1.0",
    note: "The first release",
    lead: "The whole inn, on the web, on a computer and on Android.",
    big: [
      [
        "Stories that branch.",
        "Replies stream in. Swipe for another, go back to any message and take a new path, edit, continue, undo, or run a group story with several characters.",
      ],
      [
        "A memory you can see.",
        "A gauge shows how much the AI can read, a line marks where it starts, and pinned notes are always sent. You can read exactly what was sent.",
      ],
      [
        "Your own AI.",
        "Bring your own key or run a model on your computer. Pick a main model and a cheaper helper, and see what you’ve spent. Your keys are encrypted on your device.",
      ],
      [
        "Addons in a sandbox.",
        "Each asks for permission in plain words and has spending limits. Dice and trackers, lorebooks and a preset helper come with the app. SDK 0.3 lets addons draw in the chat, open windows and take control of a reply.",
      ],
      [
        "A Library and Discover.",
        "Characters, personas, presets, lorebooks and looks, with import and export, plus a checked list of shared characters and addons.",
      ],
    ],
    small: [
      "Eight looks in light and dark, and three ways to read: Bubbles, Novel or Tavern Script.",
      "Search every story, with folders, pins and an archive.",
      "One backup file moves everything except your keys between devices.",
      "A reply that is cut off is kept, not lost.",
      "On a computer, the app tells you when a reply finishes in the background.",
      "The web version can be installed like an app.",
      "A website with a landing page and a features page.",
    ],
    heads:
      "This was the first time everything ran together, so expect a few rough edges. Windows has not been tried much yet.",
  },
];
