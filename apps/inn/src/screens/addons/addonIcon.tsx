import {
  BookOpen,
  Dices,
  Heart,
  HeartPulse,
  Hexagon,
  List,
  Map as MapIcon,
  Pencil,
  Puzzle,
  ScrollText,
  Shield,
  Smile,
  Sparkles,
  Star,
  Swords,
  Wand2,
} from "lucide-react";
import type { ReactNode } from "react";

const ICONS: Record<string, ReactNode> = {
  smile: <Smile />,
  "dice-5": <Dices />,
  dices: <Dices />,
  "book-open": <BookOpen />,
  "heart-pulse": <HeartPulse />,
  pencil: <Pencil />,
  "scroll-text": <ScrollText />,
  shield: <Shield />,
  sparkles: <Sparkles />,
  wand: <Wand2 />,
  swords: <Swords />,
  heart: <Heart />,
  map: <MapIcon />,
  star: <Star />,
  list: <List />,
  hexagon: <Hexagon />,
};

/** `lucide:<name>` or `emoji:<char>`. Names the app doesn't know get a puzzle piece. */
export function AddonIcon({ icon }: { icon?: string | undefined }) {
  if (icon?.startsWith("emoji:")) return <span aria-hidden>{icon.slice(6)}</span>;
  return <>{ICONS[icon?.replace(/^lucide:/, "") ?? ""] ?? <Puzzle />}</>;
}
