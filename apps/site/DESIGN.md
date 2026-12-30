# Design

The site is a paper inn. The docs use its colours and type with only a few paper touches.

## The paper inn

Every page except the docs is part of a paper pop-up book, drawn with thick ink lines like the app's own small drawings. It has one full-colour look and doesn't follow the eight looks.

- **Eight rooms, one night.** Front door, hallway, common room, library, supper table, studio, bedroom, morning. Scrolling walks through a door cut in the page. Each room shows one part of the app through household things, never app screenshots or invented characters.
- **Things to touch.** Every room has something to pick up and put where it belongs, and something to tap. Nothing inside a room is driven by scrolling. A held thing follows the hand, but turns and settles twelve times a second, like stop-motion.
- **Type.** Caprasimo for headings, Nunito Sans for everything else.
- **Paper tags hint, they don't instruct.** "Someone dropped this", not "Drag the coat". They come out one at a time, are pinned to their thing so they move and grow with it, and stay away once it is used.
- **Signs on the door frame.** "Go in" and "Go back" do what scrolling does. Furniture stands up only after you have stepped inside.
- **Words arrive with the pencil.** A speech bubble is written letter by letter in time with its sound. No writing sound without writing.
- **The bookshelf.** The last room holds every feature, one book for each group, with the words in `src/data/features.ts`. A book opens as a spread over the room and has its own address.
- **Plainer pages** (`/download`, `/changelog`, `/privacy`, `/terms`) use the same paper, and a room's wall colour and wallpaper, with no canvas. Download and Changelog have one still picture. Privacy and Terms have none.
- **Light to run.** No live SVG filters and no CSS animation that keeps running (a tag popping out and a book opening each play once): paper, shadows and wobble are baked into pictures, one canvas draws them, a resting room redraws six times a second, and it stops when hidden or left alone. Check idle CPU after changing the engine.
- **For everybody.** Every thing is a real button, and Enter does what dragging does. Reduced motion cuts between rooms. Without scripts, each room is a section with a still picture.
- **Files.** `art/draw.mjs` (drawings), `art/bake.mjs` (makes the pictures, needs Chrome), `src/landing/rooms.ts` (what things do and say), `inn.ts` (the engine), `sound.ts`, `landing.css`.

## The docs

- **A few touches, not a room.** Mostly developers read these pages. The header is a torn strip with a little wallpaper under it, the current page in the menu and the Download button are amber paper, and notes are cut paper. Nothing sits behind the text, and there are no pictures.
- **Light and dark.** Cream paper by day, ink by night, amber in both. It follows the device until somebody presses the button in the header. No other page has two modes.
- **Colour.** The `--inn-*` names at the top of `src/styles/docs.css` hold both modes, and Starlight's own colours are mixed from them. Text on amber is always ink.
- **Type.** Caprasimo for the page title, h2 and the menu's group names, Nunito Sans for the rest.

## Web basics

`viewport-fit=cover` and safe-area insets, `touch-action: manipulation` on controls, visible `:focus-visible`, `scroll-margin-top` on anchors, preloaded fonts, a `theme-color` that matches the page, forced-colors support.
