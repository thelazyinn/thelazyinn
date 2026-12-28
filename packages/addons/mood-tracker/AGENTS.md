# AGENTS.md — `@thelazyinn/addon-mood-tracker`

- **SDK only:** `src/` imports nothing but `@thelazyinn/sdk` and its own files. `src/index.ts` runs in a worker without a DOM. `src/frames/mood.ts` runs in a closed-off frame.
- **The model never writes numbers.** It picks from fixed answers, and `mood.ts` turns them into values. What stays unanswered doesn't change.
- **State** is read through `readMoods`, which drops anything with the wrong shape. People are kept by character, not by participant, because a copied story gives participants new ids.
- **No model, or no requests left, is not a fault:** say so in the view. The app turns off an addon that keeps failing.
- **Frames aren't told when `frame.data` changes**, so the addon also sends each new picture of the state with `inn.frames.post`.
