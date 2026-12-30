---
schema_version: "1.0"
status: draft # stays draft: V-01, V-02, V-03 and V-09 are declined by the owner, see the last section
last_audited: "2026-12-30"
product_name: "The Lazy Inn"
archetype: "hybrid:calm-editorial-reading+warm-personal-lifestyle"
surfaces:
  app:
    paths: ["apps/inn/src"]
    mode: app-mode
    targets: [web-responsive, ios-capacitor, ipados, android-capacitor, macos-electron, windows-electron]
    surface_strategy: frosted-blur # phones and tablets; solid-elevated on computers
    density: balanced-hig
  site:
    paths: ["apps/site/src"]
    mode: landing-mode
    targets: [web-responsive]
    surface_strategy: solid-elevated
    density: airy-calm
  docs:
    paths: ["apps/site/src/content/docs", "apps/site/src/styles/docs.css"]
    mode: docs-mode
    targets: [web-responsive]
    surface_strategy: solid-elevated
    density: balanced-hig
tracked_token_files:
  - "apps/inn/src/index.css"
  - "apps/inn/src/lib/sizes.ts"
  - "packages/core/src/themes/palettes.json"
  - "apps/site/src/styles/global.css"
---

# Design profile: The Lazy Inn

The project file for the `concentric` design skill. It says what the design should be. Lines marked **Target** are decided but not built yet.

## A. Character and platforms

- **Purpose:** a cozy place to read and write stories with AI characters.
- **Scope:** app, website and docs.
- **Feels:** cozy, warm, lively, literary. Calm inside a story, more illustrated everywhere else.
- **Never feels like:** a dashboard, a general AI chatbot, a flashy game, a website in a frame.
- **Reference products:** none chosen. The owner hasn't used the ones suggested.
- **Rules no design may break:**
  - No login and no cloud nagging.
  - Every feature works on phones.
  - The same thing looks, is named and behaves the same everywhere.
- **Where the liveliness goes (Target):** empty screens, first start and tips, waiting moments, Library and Discover.

## B. Surfaces and depth

- **Floating parts on phones and tablets:** frosted blur, regular variant. Blur 24px, saturation 180%, 58% solid for bars, 84% for menus and sheets.
- **Floating parts on computers:** solid, with a thin line and a soft shadow.
- **Content:** always solid. No blur on anything that repeats. **Target:** badges on Discover cards and story pictures become nearly solid.
- **Cards stand out by:** a color step first, a thin line second.
- **Light page:** `#FBF6EE`, warm linen.
- **Dark page, card, raised piece:** `#17100C`, `#211813`, `#312620`, warm espresso.
- **Dark depth:** at least 4 L* between page and card in every theme. **Target:** seven themes need a lighter card, see section C.
- **Appearance:** the app follows the device, and people can override it. The website is dark only, because it is built around the inn at night.
- **Scroll edge:** soft. **Background behind the sidebar:** off.
- **Reduce transparency:** not supported. See the last section.

## C. Color

- **Neutrals:** warm in the default theme. Each of the eight themes has its own.
- **Accent:** the main button, what is selected, and nothing that can't be pressed. One filled button in a bar, two in a view.
- **Gamut:** sRGB.

| Role | Light | Dark | Increased contrast |
| :--- | :--- | :--- | :--- |
| Accent (default theme) | `#A44000` | `#F09C17` | declined |
| Success | `#006D2C` | `#5BBD74` | declined |
| Error | `#B7191C` | `#F66D67` | declined |

| Surface or text (default theme) | Light | Dark |
| :--- | :--- | :--- |
| Page | `#FBF6EE` | `#17100C` |
| Card | `#FFFDF8` | `#211813` |
| Raised piece | `#F2EADE` | `#312620` |
| Line | `#DFD6CB` | `#312620` |
| Text | `#1E130E` | `#EBE3DA` |
| Second text and narration | `#6E6055` | `#A79486` |
| Dialogue now | `#843900` | `#F8BF6C` |

- **Contrast:** 4.5:1 for all text, hints inside fields included. Never thin the second text color with an opacity.
- **Dialogue (Target):** a softer honey tone, clearly different from the accent. Starting point for the default theme: `oklch(0.88 0.065 85)` in dark (12:1 on a card), `oklch(0.42 0.07 70)` in light (8:1). The other themes get the same treatment in their own hue.
- **Second accent (Target):** one per theme, only for badges, tags, tips and drawings. Never on buttons, links or anything selected. Checked at 4.5:1 for text and 3:1 for marks in all eight themes. No color is chosen yet.
- **Dark cards (Target),** lightness needed for the 4 L* step:

| Theme | Now | Needed |
| :--- | :--- | :--- |
| Starlit Sanctuary | 0.200 | 0.207 |
| Arcane Library | 0.200 | 0.209 |
| Emerald Grove | 0.200 | 0.205 |
| Crimson Masquerade | 0.190 | 0.197 |
| Abyssal Depths | 0.190 | 0.201 |
| Cyber Lounge | 0.180 | 0.194 |
| Classic Monochrome | 0.225 | 0.232 |

## D. Type and reading

- **Fonts (Target),** for the app, the website and docs:
  - Menus and buttons: Nunito Sans
  - Stories, page titles and website headings: Literata
  - Code: the device's monospace
- People can still choose other fonts for the interface and stories.
- **Weights:** 400 for text, 500 to 600 for labels, 600 for titles. Nothing under 400.
- **Tracking:** none on text, slightly tighter on large website headings.
- **Story text:** 17/1.5 on phones, 18/1.6 on tablets, 15/1.7 on computers. At most 46rem wide, with .75em between paragraphs and no indent.
- **Help text that can reach three lines:** normal line height or looser.
- **Numbers:** even width for counts, times and prices. Natural in stories.
- **Fields on touch:** at least 16px.
- **Text size (Target):** the first start takes its size from the device, then the app's own setting decides. Text reaches 200% without being cut off.
- **Bold lead-in phrases:** off.

## E. Shape and size

| | tail | part | button | control | card | panel | sheet | message box |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Computer | 4 | 6 | 8 | 10 | 14 | 16 | 16 | 28 |
| Touch | 6 | 12 | capsule | 20 | 26 | 32 | 40 | 32 |

- **Nested corners:** the inner corner is the outer one less the space between them, never under 4.
- **Touch areas:** 44 by 44, drawn or invisible. **Mouse areas:** 28 by 28.
- Smaller sizes depend on having a mouse, never on screen width, because tablets are wide too.
- **Spacing:** balanced. People can choose Compact or Relaxed.
- **Widths:** forms 42rem, wide pages 64rem, settings menu 16rem, side panel 24rem, website 74rem.
- **Lists:** cards on their own section on phones, borderless rows on computers.

## F. Icons and pictures

- **Icons:** Lucide only, one color, stroke 1.75, round ends. The selected tab is tinted with a soft fill behind it.
- **Characters:** upright 2:3 portraits. **Personas:** circles.
- **Drawings (Target):** small two-tone spots, such as a lantern or a hearth, in amber and the theme's colors. They follow all eight themes and are hidden from screen readers.

## G. Movement, touch and sound

- **Character:** calm, and it can always be interrupted.
- **Curve:** `cubic-bezier(0.32, 0.72, 0, 1)`, no bounce.
- **Small delights (Target):** a slight bounce only in friendly moments, such as the welcome or a finished picture. Never on menus, tabs, sheets or pages.
- **Times, computer / touch in ms:** quick 160/220, fade 200/260, leave 280/380, pop 400/520, sheet 540/680.
- **Pages:** slide on phones, fade on tablets, none on computers. **Sheets:** rise from the bottom on phones.
- **Reduced motion:** pages and sheets change at once or fade, nothing bounces, loops stop completely, and the page never scrolls by itself with a glide.
- **Vibration:** light, and people can turn it off.
- **Sound:** part of stories and voice only. Buttons and menus are silent.

## H. Words and AI

- **Voice:** warm, plain, quiet, direct.
- **Capitals:** sentence case. "Your" only where it helps.
- **Empty screen:** a short calm line and a button that says what it does, such as "The hearth is quiet" and "Start a story".
- **Error:** what happened and what to do next, without blame.
- **Buttons:** a specific verb. Never "OK" alone.

| Use | Avoid |
| :--- | :--- |
| The Lazy Inn | The LazyInn |
| story | chat, session |
| character, persona | bot |
| addon | plugin, extension |

- **AI role:** core collaborator, shown as a quiet co-writer. Characters speak inside the story. Outside it, the app says plainly that a model writes the replies. It never pretends to be a person.
- **Progress:** says what is happening, such as "Choosing who speaks…" or "Painting…".
- **Always close by:** stop, edit, another version, undo.
- **Privacy:** stories and keys stay on the device. Text goes only to the model service the person chose.

## I. Platforms and navigation

- **Phone:** floating bar with five tabs, always visible, no search tab. Sheets fit their content or fill the bottom. Back closes what is on top first, then goes up a page.
- **Tablet:** a strip on the left when 768 or wider, with the story and its list side by side.
- **Computer:** a narrow strip with an icon and a name for each page. It does not widen; the owner tried that and prefers the strip.
- **Sheets and dialogs:** one at a time. Only an alert may open on top. **Target:** a picker opened from a sheet replaces what the sheet shows, with a way back.
- **Unsaved text (Target):** closing a form by swiping, tapping outside, Escape or Cancel asks first when something was typed.
- **Alerts:** only for things that can't be undone or need a decision. The full name of what is deleted is readable, on up to two lines. Two buttons, no close icon, and screen readers announce them as alerts.
- **Computer details panel:** closed at first. **Title bar:** part of the window on Mac and Windows, with room kept for the window buttons.
- **Keys:** `Cmd/Ctrl+K` search, `Cmd/Ctrl+,` settings, `Cmd/Ctrl+B` story list, `Cmd/Ctrl+\` details.
- **Logo:** the logo with the app's name is in two places: at the top of Stories on phones, where the bar below already says Stories, and above the hearth on computers and tablets while no story is open. Nowhere else in a bar with a title, and never twice on one screen.
- **Web:** `viewport-fit=cover`, `dvh` heights and safe areas.
- **Website:** one header, section links on the features page, and a simple footer row. At most two buttons per section.
- **Right to left:** not planned.

## J. Where it lives

- **Format:** CSS variables, used through Tailwind 4.
- **Colors:** `packages/core/src/themes/palettes.json`. **Sizes, corners, times:** `apps/inn/src/index.css` and `apps/inn/src/lib/sizes.ts`. **Website:** `apps/site/src/styles/global.css`.
- **Shared parts:** `apps/inn/src/ui`.
- **Rule:** components use named tokens, never raw colors or corner sizes.
- **Check:** `pnpm verify`, then `pnpm dev` at 390, 820 and 1440 wide, in light and dark.

## Check before locking

| Gate | Result |
| :--- | :--- |
| V-01, V-02, V-03 increased contrast colors | **Declined by the owner** |
| V-01, V-02 normal contrast | Pass as written. The code fails for hint text. |
| V-04, V-05, V-06 type and touch floors | Pass as written. The code fails on touch areas. |
| V-07, V-08 blur only on floating parts | Pass as written. Badges in the code still blur. |
| V-09 reduce transparency | **Declined by the owner** |
| V-10 forced colors and reduced motion | Pass as written. In the code, some app pulses and the website's loops don't stop. |
| V-11 to V-14 buttons, corners, depth, status | Pass as written. Seven dark themes in the code fall short. |
| V-15 text size | Pass as written. Not built yet. |
| V-16, V-17, V-18 AI, words, file paths | Pass as written. In the code: one "OK" button, two name spellings, and alerts that cut off names. |

The skill allows no exceptions to V-01, V-02, V-03 and V-09, so this file stays a draft while they are declined. Audits count both.
