# Design: a calm place to read and write

How the app looks and moves, and what to use when you build a screen. The rules an agent must not break are in `AGENTS.md`, and why things are so is in `docs/decisions.md`. The website has its own `DESIGN.md` and looks different on purpose.

Exact values live in the code, so change them there: colors, sizes, corners and times in `src/index.css`, type and density for each device in `src/lib/sizes.ts`.

## What it should feel like

- The story comes first. Controls stay quiet until they are needed.
- One app, not a set of screens: the same thing looks, is called and moves the same everywhere.
- At home on a phone, not a website in a frame. At home on a computer too, with tighter controls.
- Made from our own components, on Apple's guidance for iOS 26. No component library and no glass library.

## Three kinds of screen

| | Phone | Tablet | Computer |
| :--- | :--- | :--- | :--- |
| Told apart by | touch, shorter side under 600 | touch, 600 and up | a mouse |
| Main pages | floating bar with five tabs | rail on the left when 768 or wider | rail on the left |
| Story and its list | one at a time | side by side when 768 or wider | side by side, the list folds with `Cmd+B` |
| Story details | bottom sheet | sheet, docked from 1024 | docked from 1024, closed at first, `Cmd+\` |
| Pages change with | a slide or a fade | a fade | no movement |

iPhone and Android look the same. A component carries both looks: plain classes for a computer, `touch:` beside them for phones and tablets. Use `pointer-fine:` for smaller mouse controls, not `md:`, because tablets are wide too.

## Color

Eight palettes, each light and dark, as `--inn-*` tokens. Tints and surfaces are mixed from them with `color-mix(in oklab, …)`, so a new surface follows every theme. Color never carries meaning alone: an error also has words, and what is chosen also has an outline or a raised piece.

There is a second accent, `second`, for small touches only: badges, tags, tips and drawings. Never a button, a link or what is chosen.

## Type and density

- Nunito Sans for the interface, Literata for stories and titles. People can pick another typeface for stories.
- Interface: `text-tiny`, `text-xs`, `text-label`, `text-sm`, `text-lead`, `text-base`, `text-xl`, `text-display`. Never pixels.
- Story text starts at 17 with a line height of 1.5 on phones, 18 and 1.6 on tablets, 15 and 1.7 on computers.
- Compact, Default and Relaxed change words and the space around them separately, so Relaxed gets roomy without huge letters.
- Text starts from the size set on the device, and the app's own setting comes on top of that.

## Corners

| Name | Computer | Touch | For |
| :--- | :--- | :--- | :--- |
| `rounded-tail` | 4 | 6 | the small corner of a bubble, tiny pictures |
| `rounded-part` | 6 | 12 | badges, the raised piece of a tab bar |
| `rounded-button` | 8 | capsule | buttons, chips |
| `rounded-control` | 10 | 20 | fields, tab bars, rows, notes |
| `rounded-card` | 14 | 26 | tiles, menus, bubbles |
| `rounded-panel` | 16 | 32 | a section's card |
| `rounded-sheet` | 16 | 40 | sheets, dialogs |
| `rounded-box` | 28 | 32 | the message box |

- Nested corners run parallel: the inner corner is the outer one less the space between them.
- On a computer only these stay round: the message box and what floats above it, voice mode, persona avatars, switches, dots and progress bars. Everything else is squarer there, because round buttons, tabs and fields look alike at mouse size.
- Characters are upright 2:3 portraits. Personas are circles.

## Frosted glass

- Phones and tablets only, and only on what floats: the tab bar, islands, menus and sheets. On a computer the same component is plain.
- It is a plain blur with the theme's color over it. Menus and sheets let less through, because they are read. Nothing bends or refracts.
- Never under text that is read at length. Story text, bubbles and settings are solid.
- Use `Glass`, `Island` and `FloatingTabs` from `src/ui/glass.tsx`.

## Bars and islands

- A page's title sits on the page. Back and actions float in islands above it, and the page fades out below them.
- At most three islands in a bar, and text and icons don't share one.
- In a story: Back, then the portrait with title and model, then the addon buttons and details.
- What scrolls ends above the floating bar, so the last row can always be reached.

## Cards and space

- One card, never a card in a card. A section that holds only a button, tabs or cards of its own has no card (`variant="plain"`).
- On touch, text in a card starts a little further in than its fields, so its first line stays clear of the corner.
- Prefer a change of surface or a hairline over another box.

## Lists

- Every list uses `ListRow`: a portrait or icon, a title, a line of text, badges, and a More menu.
- The menu is the same behind More, with a right-click and when a row is held. It has groups, with what deletes in the last one.
- Long names show on two lines on touch, and in a tooltip on computers.

## Menus, sheets and questions

- A menu item that opens something else ends in "…". What is chosen now has a tick. One or two actions are buttons, not a menu.
- A sheet that holds typed text uses `asksFirst` and `CancelButton`, so no way out loses it silently. A sheet opened from a sheet is a page inside it.
- What can be brought back happens at once and offers Undo. Only what can't be undone asks first, and its button says what it does: "Delete preset", never "OK" or "Yes".
- No message for what the screen already shows.

## Controls

- **Tabs show another part of a page:** a track with one raised piece. **Choices set something:** separate buttons, the chosen one outlined and tinted. Never draw one as the other.
- **Buttons** come in `xs`, `sm`, `md` and `lg`, and are taller on touch. Labels stay on one line, so keep them to three or four words. A row of buttons wraps instead.
- **What a finger has to hit** is about 44 high. `xs` is for a small extra beside something larger.
- **Short sheets** float a little off the edges. Tall ones fill the bottom. Their buttons share the width.
- **Back** closes what is on top first, then goes up one page. The parts of a settings page are tabs, so Back leaves the whole page.

## Movement

One spring that settles without a bounce, and five times. Phones and tablets are a little slower than a computer, because things travel further there.

| Time | For |
| :--- | :--- |
| `sheet` | sheets and drawers coming in |
| `pop` | menus, dialogs, pages, things that slide into place |
| `leave` | anything that closes, which is quicker than it came |
| `fade` | appearing and vanishing in place |
| `quick` | hovering, pressing, colors |

- In classes use `duration-(--inn-time-…)` with `ease-spring`, in scripts `timing()`, in Motion `settle` and `fade`.
- Only `transform`, `translate` and `opacity` move. Blur never does.
- What a finger lets go of goes on at its speed (`--inn-release`, `letGo()`).
- A sent message leaves the text box and travels to its place in the story.
- The story and the message box glide along with the keyboard, and the top bar stays where it is. That one follows the phone's keyboard, not our times.
- A sent message never leaves the story again, not even while it is being saved.

### From page to page

Phones and tablets only. `turnOf` in `src/lib/nav.ts` decides, and the movement is in `src/index.css`.

| What happens | Phone | Tablet with a rail |
| :--- | :--- | :--- |
| Something is opened: a story, a character, a settings page | slides in over the page, which moves back a little | fades |
| Going back | slides away again | fades |
| Another main tab, or another story | fades, the floating bar stands still | fades |
| Another shelf or part of the same page | nothing here, its tabs move by themselves | the same |

In the iPhone app a swipe from the left edge pulls the page along with the finger, with the page below already there (`src/lib/swipeBack.ts`). Past the middle or with a flick it finishes, otherwise the page returns untouched. What lies on top, voice mode and unsaved changes don't follow: they close or ask once the finger is up. On a main page it does nothing.

Android 14 and newer slide the same way under the back gesture. Going back always moves to the right, also from the right edge, because moving left is how a page opens. Android decides when the gesture is finished. Older versions go back once the finger is up. We don't use Google's shrinking page, so both phones look the same.

A story has no tab bar, so the bar slides along with its page there. A page that changes while a sheet is open fades. With reduced motion every page fades. A web view that can't do this (iOS before 18) changes pages at once. A new kind of page needs its depth in `depthOf`, and a case in `tests/nav.test.ts`.

## First steps, words and states

- No setup page. The app opens on Stories, offers a short tour once, and explains the rest with tips on the pages themselves.
- A tip is one or two sentences, and never says tap or click, because both kinds of device read it.
- Empty screens, the welcome and tips have a small cut-paper drawing from `src/ui/drawings.tsx`: ink lines, a pale edge and a shadow, in the `paper` colors of the chosen look. Waiting shows the lantern with what is happening, or the shape of the page.
- Paper stops there. Stories, settings, menus and buttons have none, because people read and work in them for hours.
- The app is called The Lazy Inn. It never says "we".
- Every screen needs its empty, loading, failed and very long text states.
- Plain words. Name things by what they do for the person.

## Before you call a screen done

Look at it 344, 393 and 1280 wide, in light and dark, with Relaxed density, and with a long name in it. Reach everything with the keyboard, and try it with reduced motion.
