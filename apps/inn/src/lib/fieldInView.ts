import { glide } from "../ui/timing";
import { isHandheld } from "./sizes";

/** Less than this is a browser bar, not a keyboard. */
const KEYBOARD = 120;

/** Scrolls to the field in use when the keyboard takes its place. The text box of a story moves itself. */
export function keepFieldInView(): () => void {
  let height = window.innerHeight;
  const onResize = () => {
    const lost = height - window.innerHeight;
    height = window.innerHeight;
    const field = document.activeElement;
    if (lost < KEYBOARD || !isHandheld() || !field?.matches("input, textarea")) return;
    if (field.closest(".inn-composer")) return;
    field.scrollIntoView({ block: "center", behavior: glide() });
  };
  window.addEventListener("resize", onResize);
  return () => window.removeEventListener("resize", onResize);
}
