# Technical decisions

The main choices behind The Lazy Inn, and why we made them. This list is public and covers engineering only. The design details live in [architecture.md](./architecture.md).

## Product shape

- **Local first.** The app runs on your device with no account and no server of ours. Stories and keys stay on the device. Why: nothing to host, nothing to leak, and it works offline.
- **One app, engine inside.** The story engine ships inside the app. There is no public client SDK for it. The only public developer kit is the addon SDK.
- **Bring your own model.** You add your own provider keys or a local model. We do not resell model access.
- **A persona made from a character is that character, played by the user.** The AI writes a new text from the card with `{{user}}` in place of `{{char}}`, and leaves out greetings and scenario. Why: in a persona `{{char}}` would turn into whoever the user talks to, and the opening scene belongs to the other side. Nothing is saved before the user presses Save.

## Platforms

- **One web app on every device.** React, Vite and Tailwind. Desktop wraps it in Electron, Android and iPhone wrap it in Capacitor, and the web build is an installable PWA. Why: one codebase, one set of screens.
- **The engine runs in the app's page on every device.** Addon frames need a page, and the same code then runs everywhere. If the page goes away, the device layer cancels its requests.
- **A device layer called `PlatformBridge`.** It is the only part that differs between devices: database, files, keys and network.
- **Electron for desktop.** It lets the engine be plain TypeScript on every device.
- **Capacitor with ready-made plugins on phones.** We avoid writing our own Java and Swift. Plugins handle the database, files, streaming and notifications.
- **First releases:** Android, web and desktop (macOS and Windows). iPhone and iPad followed. Linux comes later.
- **The iPhone app is released unsigned, for AltStore and SideStore.** They sign it with the person's own Apple ID and read new versions from `thelazyinn.app/altstore.json`, which leads to a file in the newest release. Why: no paid Apple account is needed, and no release has to change the website. What the file says must match the app, so `build-ipa.mjs` writes it from the finished app.
- **Text sizes and spaces depend on the device.** `src/lib/sizes.ts` in the app tells phones, tablets and computers apart by touch and the shorter side of the screen, and says what each density does there. Words and the spaces around them grow separately, so Relaxed gets roomy without huge letters. A story text setting the person never touched is saved as null and follows the device. Why: people hold a phone closer, and its lines are short, about 40 letters, so one size can't suit every screen.
- **Swift Package Manager, not CocoaPods,** for the iPhone project. Two plugins are patched to build with Capacitor 9.
- **Phones and tablets have a look of their own, made from our components.** The same component carries both looks: plain classes for a computer, and `touch:` classes for phones and tablets, which are the same on iPhone and Android. Bars float over the page as islands of frosted glass, after Apple's guidance for iOS 26. Why: a component library would mean two sets of everything, and the ones made for phones did not feel right.
- **Frosted glass is a plain backdrop blur, only on what floats.** Why: glass that bends what is behind it was built and measured, and halved the frame rate on a 120 Hz phone while sheets opened and tabs changed.
- **Corners come in named sizes**: `part`, `button`, `control`, `card`, `panel`, `sheet` and `box`, plus `tail` for the small corner of a bubble. A computer has small ones, 6 to 16, and phones have round ones with capsule buttons. Only the message box, what floats above it and voice mode are round on both. Why: at mouse size, round buttons, tabs and fields all turn into the same pill. Tailwind's own sizes are switched off. Nested corners run parallel: the inner one is the outer one less the space between them. Why: there were fourteen sizes, and alike things had different ones.
- **Tabs and choices look different.** Tabs are a track with a raised piece, choices are separate buttons with the chosen one outlined. Why: drawn alike, nobody could tell whether a press shows something or changes a setting.
- **How the app looks is written down in `apps/inn/DESIGN.md`.** Decisions are here, what to use when is there.

## Data

- **SQLite everywhere.** Electron's built-in `node:sqlite` runs in a helper process on desktop, the Capacitor SQLite plugin on Android, and SQLite in a worker on the web. Why: no extra database package on desktop, and a long write never freezes the window.
- **Branching stories.** Messages form a tree. Swiping to another reply rolls the story state back to that branch.
- **Database access is `query` plus atomic `batch`.** Every statement in a batch commits or none does. Why: a transaction held open across calls failed in testing.
- **Backup before any migration.** The app backs up the database first and restores it if the migration fails, because there is no server copy.
- **Restoring a backup replaces everything.** There is no merging in version one.
- **Delete means delete.** Deleted text is erased from the database files, not only hidden.

## Keys and safety

- **Keys are encrypted at rest** in an app-owned vault, with an optional passphrase. We do not use the operating system keychain, which differs on every platform.
- **A key is tied to one server.** It is only attached to requests for the address it was saved for.
- **Unencrypted `http` only on your own device and home network.** Internet addresses must use `https`.
- **Addons run sandboxed**, with a list of permissions the user approves.
- **Only the app's own page may use the microphone.** Addon frames never can, and recordings aren't saved.
- **Sexual scenes are off by default**, shown only with mature content on, and left out when someone in the story reads as under 18 or hasn't been checked. Setting up a new story may switch them on when a model is sure that the card asks for it and that everyone is an adult; the story shows it, with Undo. A model reads each card once, when it is added or edited, and keeps two separate answers: whether it is NSFW, and whether anyone is under 18. No answer counts the same as someone under 18: the scenes stay out until every card and persona in the story was checked. There is no matching of words for ages: it read only English, and got both kinds of mistakes. The check can still miss someone.
- **Desktop window rules.** The window can only load the app itself. Web links open in your browser, and only `http` and `https` addresses are opened.

## Sync

- **Storage holds everything, and nothing waits for the relay.** A device saves to the user's storage first, then sends the same small change to devices that are open. Why: a new device used to be filled by another open device, and waited for ever when there was none.
- **Saved a few seconds after each change, on every service.** Google's limit is shared by everyone, so idle devices ask only about files they know (5 units) and list everything (100) every ten minutes. After a refusal, devices come back at different moments.
- **Getting into the storage is enough to join**, on every service. There is no step to allow a device. Why: the prompt was often missed, and the password is the stronger lock.
- **The sync password is optional.** Without one, whoever gets into the storage can read the stories, and every text must say so. API keys sync only with a password. Adding it or taking it off makes a new sync key, so nothing that was once locked can be opened later. It only opens that key, so saving and reading cost the same with or without it.
- **Counting is anonymous and listed on the privacy page.** Our sign-in helper and relay add to totals. The app also sends its own report once a day while sync is on, unless the person turns it off. No ids, addresses or text, and the counter refuses anything unexpected.

## Replies and long stories

- **Tool calls, not text scraping.** The engine changes story state through typed tool calls and never parses tags out of prose.
- **Your memory limit.** Stories are sent word for word up to a limit you choose. Past it, the oldest part is remembered. Nothing is deleted.
- **Memory is written once, from the original messages**, as chapters with small facts beside them. No summary is ever summarized again. Why: a rolling summary loses the small things first, and those are what people notice.
- **Facts are found with a word search on the device**, not with embeddings. The helper model may add words to look for. Why: it works the same on a phone, a desktop and the web, downloads nothing, and works in every language.
- **What fits the moment stands right before the latest message**, not at the top. Why: models use it more there, and the start of the prompt stays the same, which keeps the provider's cache.
- **A chapter belongs to its messages, not to the story.** It holds only where all of them are on the open branch, so swipes and branches need no clean-up.
- **Memory syncs apart from its story, and the newest version of a row wins.** Why: it is written in the background, and that must never lead to a question about messages. An app that doesn't know memory yet still gets the story.
- **What the person decides about a memory has its own row, which only they change.** Why: chapters are written again in the background, on any device, and the newest version of a row wins in sync. In one shared row, that undid what they had changed.
- **The story's own model writes memory only after a yes.** Why: it can be a costly one, and it spends the user's credit. A yes is for the model and price that were shown.
- **Closing mid-reply.** The reply stops and what had arrived is kept. On desktop the app can keep running in the tray so a reply can finish. On Android a foreground service keeps a reply running while the app is in the background, and swiping the app away stops it. An iPhone gives about half a minute, and from iOS 26 we ask for longer. Nothing may depend on it.

## AI services, pictures and voice

- **AI services are adapters in the app, not addons.** Every service has its own quirks, and a key must never reach an addon. Anyone can add a service with a pull request. Why: a painter or voice from an addon could never use the app's own models, settings and usage page.
- **Addons add what the app doesn't have.** They no longer replace memory, sync, pictures or tools, and the app depends on none of them. Lorebooks and preset import moved into the engine.
- **A subject has one page.** Models for writing and pictures are under Models, with the main one first and the small jobs below it. Everything that speaks or listens, its models too, is under Voice. In a story, what the AI remembers, notes and lorebooks are one Memory section, and the model and preset one Writing section. Why: one subject used to live in three or four places. `movedTo` in `lib/nav.ts` leads old addresses to the new ones.
- **A small model tunes a story once, at the start.** Why: tuning along the way feeds on itself; a sad scene gets marked sad and then gets sadder.
- **A performed reading is checked against the message**, line by line, and refused if anything was made up.
- **Dictation goes to the service the user chose**, in pieces cut at pauses, and never sends a message by itself. Voice mode can, when the person turns that on.
- **Voice mode keeps the story's own model in charge.** One model listens to the story, another writes down speech, another speaks. No all-in-one voice model. Why: the preset, the lorebooks and the memory all go on working.
- **Sound goes through `openSpeaker` in `lib/speaker.ts`, never straight to a context's `destination`.** On an iPhone or iPad, in the app and in the browser, it leads to a media stream that an audio element plays. Why: WebKit lists every running context that leads to its own destination as Now Playing, so a player stood in the Dynamic Island. The `playback` audio session stays, or the silent switch would mute voices. The lock screen has no controls for a voice, which stops anyway when the person leaves the app.
- **On an iPhone all sound is stopped and started together** (`lib/phoneSpeakers.ts`): after the microphone, when the person comes back, and when a clock stands still. A voice with nothing to say is switched off. If the sound doesn't come back, `SoundLostError` reaches the screen. In the browser, a sound that Safari holds back waits for the next tap and is not an error. Why: WebKit gives contexts of one rate one output, and if iOS stops it, they go on saying they run and `resume` does nothing. Safari also starts a sound for the first time only in a tap, which the app is free of.
- **A backdrop is an ordinary story picture marked `isBackdrop`**, tied to the person's last message. It is left out wherever a message's pictures are listed or counted, and `talk.backdrop` finds the newest on the open branch. Why: it follows branches, sync, backups and deletion without a table of its own, and chat backgrounds can use the same pictures later.
- **The light of voice mode is drawn in steps.** What is soft is drawn small and stretched, the waves are worked out once for each column, and only boxes around waves and bubbles get full detail. Why: working everything out for every point took about ten times the work for the same picture, which cost battery.
- **Voice mode moves at 60 frames a second, also on faster displays.** `pace.ts` picks the frames to draw on and moves the style sheet's animations along with them, and on Android `limitFrameRate` asks for a slower screen while voice mode is open. Why: it is open for long, each frame means combining the whole screen again, and phones got hot at 120.
- **The app keeps turns in a group fair, not the model.** Whoever answered the person first twice in a row isn't offered for the next first answer. The model can only say that none of the others is there. Why: asked who speaks next, a model names whoever was just talked to, so one character did nearly all the talking, whatever the question said about varying.
- **Presets know when it is voice mode** through the `isVoiceMode` condition, and leave out what is only about written prose. Why: asked for on top of prose rules, spoken replies were still narrated.
- **The writer asks for sound effects with a tag in the text**, `<sfx: heavy door slams | far>`, the one exception to the rule against tags. Why: a tool call has no place in a sentence, and a sound belongs to one. The tag stays in the saved text, so the writer sees its own earlier tags, and `searchTextOf` and `withoutCues` hide it everywhere else. The edit box shows it.
- **The decision model picks sounds from the whole list, and nothing else does.** It reads one plain line for each. Without a decision model there are no sounds, and nothing fitting means silence. A service takes at most 255 choices to a question, so a longer list is asked in parts and the surest answer wins. Weather has a list of its own, or a rainy street gets the same rain three times. Why: a model that writes its answer is too slow and costly for hundreds of choices after every reply.
- **Sound files are downloaded and kept by their hash, and never travel with stories.** The list ships in the app, so an app always matches its files. They have no row in `files`, which keeps them out of backups and sync; the clean-up at the start is told to leave them alone. Files on the server are never changed or removed, because older apps still ask for them.
- **A story copied from a message is a full copy, not a link.** `forkChat` gives every row a new id and shares only files, which are kept by their hash. A table added for stories later must be added there too. Why: deleting or changing one story must never touch the other.
- **Automatic group colors are worked out, not saved.** Only a color the person picked is stored. Why: a saved one would be a change to sync for something nobody chose.
- **Addons own what is inside a window, the app owns the window.** Title, close button, size limits and place are the app's, and where a window stands is kept on the device. Why: windows from different authors looked like different apps, and a place that suits a wide screen is wrong on another.
- **On a phone, addons share one strip above the message box.** It is one line until it is unfolded, and folds when typing starts. Why: a sheet covered the story, and a button for each addon crowded a small screen.
- **An addon that comes with the app and asks the AI by itself starts turned off.** Why: it spends the user's own credit, so they decide.
- **An addon frame is stretched when it sees less room than it was given.** Why: Chrome's phone preview gives closed-off frames the wrong size when it pretends to have another pixel density. Real devices never need it. Electron doesn't show this, so check it in Chrome.
- **When the person cuts in, the story keeps only what was heard.** Why: a character shouldn't remember saying what nobody heard.

## First steps and movement

- **There is no setup page.** The app opens on Stories, with characters to start with, and offers a tour once. Why: a form before the first story puts people off, and all of it can be done later.
- **The tour points at the real controls, in seven steps, and never blocks them.** Someone can connect an AI while it waits, and it goes along when they open the next page by themselves. Everything else is a tip on its own page, there until it is closed. Tips are only for someone who was offered the tour, so an update doesn't bring them up. Why: people finish short tours and remember what they did themselves.
- **The tour is our own code.** Why: it is one frame and one card, made from what the app has, and a library would bring its own look and movement.
- **All movement uses one spring without a bounce**, with a few times named in `index.css`. Scripts read the same ones through `ui/timing.ts` and `ui/motion.tsx`. Things leave faster than they come, and what is used all the time, such as hovering, stays quick. Why: with a curve and a time for each part, the app felt like several apps. A bounce is only right after a flick of the finger. What a finger lets go of goes on at the finger's speed, on a curve that starts moving at once, because the spring starts from standing still and felt like a snag.
- **A sheet keeps what it shows until it has left the screen.** `Sheet` holds on to its last contents, and `SheetPresence` keeps a sheet that is only drawn while it is open. Why: the data goes the moment it is told to close, so sheets emptied, shrank or vanished on their way out.
- **Pages slide and fade on phones, with the browser's own view transitions.** What is opened slides in and slides away again, main tabs fade, and a computer has no movement between pages. Why: a page that just swapped felt broken next to everything else that glides. The browser moves a picture of the old page, so two pages never have to be alive at once. Where a web view can't do it, pages change at once.
- **The swipe back is our own on phones, and draws the page below while the finger moves.** Letting go early leaves the page on top as it was, with its scroll position, its half-typed message and a reply that is still coming. Why: WebKit's own swipe goes by the browser's history instead of the app's pages, and shows an old picture of them. A finished library wanted to own every page. iOS tracks the finger and tells the page, because a page that still glides from a scroll hears of no touches. Android reports its back gesture the same way. The page slides on both, instead of shrinking as Google suggests, so the app looks the same on every phone.
- **On an iPhone, the page gets shorter for the keyboard without moving, and slides its own parts.** `KeyboardRoom` in Swift tells the page before the keyboard moves (`window.__innKeyboard`). The text box and the story go up first, and the page gets its new height after that. Why: SwiftUI slid the whole page in from below, its top bar included, each time the keyboard came or went.
- **While a sheet is open, the page color behind the keyboard is darkened too.** Why: the iPhone's keyboard has round corners, and the bright page showed through them.

- **What can be put back is done at once and offers Undo.** A deleted message, note or archived story comes back from the notice. Only what can't be put back asks first. Why: a question before every small step gets answered without reading. A deleted message is written down on the device first (`undoDelete.ts`), so it is still removed for good when the app closes before the notice does. Undo ends when the story goes on or is copied, because the message would come back on another branch, or stay behind in the copy.
- **A sheet asks before typed text is lost**, whichever way it is closed (`asksFirst`). Why: a swipe down closes a sheet on a phone, and that happens by accident.
- **Nunito Sans and Literata are the app's two typefaces**, on the website too. Why: both were made for reading on screens, and together they are warmer than the ones before. A story set to a typeface that is gone uses its follower (`FONTS_BEFORE`).
- **Text starts from the size set on the device**, and the app's own setting comes on top. Why: someone who needs large text has already said so once.

## Desktop releases

- **Unsigned installers for now.** macOS (dmg and zip, Intel and Apple silicon) and Windows (installer). Your system will warn you about an unsigned app. Signing comes when there is a certificate.
- **Hardened Electron.** The app is packed into an archive, and Electron's run-as-Node, `NODE_OPTIONS` and inspector switches are turned off.
- **Updates are checked only when you ask.** The app asks GitHub for the release list, shows the newer version if there is one, and opens its page in your browser. It never downloads or installs anything by itself, and it sends nothing about you. Why: an updater that installs silently needs signing first, and a check you start yourself has no privacy cost.

## The landing page

- **Its art is baked into pictures.** It is drawn as SVG in code, but paper texture and shadows as live SVG filters kept a laptop at about half a CPU core while nothing moved. `apps/site/art/bake.mjs` turns the drawings into WebP pictures once, and the page draws those on one canvas.
- **It has one look of its own** and doesn't follow the app's eight looks.

## Licences

- **Core: AGPL-3.0-or-later.** The addon SDK is MIT, so addon authors can choose their own licence.
- **Bundled addons** may only import the public SDK, and a script checks that (`pnpm check:boundaries`). We use the same door as outside authors.

## Working rules

- Prefer an existing, maintained library over writing our own. Add a dependency only with a reason.
- Tests never use the real network or paid AI services.
- `.lazyinn-dev/` is a private, git-ignored folder for notes. It is not a source for anything public, and its contents must never be quoted into issues, pull requests or docs.
