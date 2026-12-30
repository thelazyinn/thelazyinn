import type { ReactNode } from "react";
import { cx } from "./controls";

/**
 * Cut paper, as on the website, in the colours of the chosen look. `cut` is the outline of the whole
 * thing: it is drawn first as a shadow, then as the pale edge the scissors left.
 */
const DRAWINGS: Record<
  "hearth" | "lantern" | "shelf" | "signpost" | "letter",
  { cut: ReactNode; art: ReactNode }
> = {
  hearth: {
    cut: (
      <>
        <path d="M12 26 108 25V36H101V75H107V84H13V75H19V36H12Z" />
        <path d="M24 15H39L37 26H27ZM31 16C31 10 25 10 24 5M32 16C32 9 38 9 39 3" />
        <path d="M80 15H87V26H80ZM91 11H99V26H91ZM83 14V9" />
      </>
    ),
    art: (
      <>
        <path className="fill-paper-brick" d="M19 35H101V76H19Z" />
        <path
          className="stroke-paper-ink/45"
          strokeWidth={1.5}
          d="M20 48H34M20 61H33M27 37V48M25 49V60M29 62V74M86 48H100M87 61H100M93 37V48M95 49V60M91 62V74"
        />
        <path className="fill-paper-ink" d="M35 76V57C35 45 46 41 60 41S85 45 85 57V76Z" />
        <g className="stroke-none">
          <path
            className="inn-flicker fill-paper-main"
            d="M61 44C69 53 75 58 75 66A15 11 0 0 1 45 66C45 60 50 57 51 52 54 54 56 56 57 59 60 55 62 50 61 44Z"
          />
          <path
            className="inn-flicker fill-paper-glow"
            d="M61 57C65 62 68 64 68 69A8 7 0 0 1 52 69C52 65 57 62 61 57Z"
          />
        </g>
        <path className="stroke-paper-wood" strokeWidth={5} d="M47 76 74 71M47 71 74 76" />
        <path className="fill-paper-wood" d="M12 26 108 25V36L12 37Z" />
        <path className="fill-paper-dim" d="M13 76 107 75V84H13Z" />
        <path strokeWidth={7} d="M31 15C31 10 25 10 24 5M32 15C32 9 38 9 39 3" />
        <path
          className="stroke-paper-second"
          strokeWidth={3}
          d="M31 15C31 10 25 10 24 5M32 15C32 9 38 9 39 3"
        />
        <path className="fill-paper-main" d="M24 15H39L37 26H27Z" />
        <path className="fill-paper" d="M80 15H87V26H80Z" />
        <path className="stroke-primary" d="M83.5 13V9" />
        <path className="fill-paper-second" d="M91 11H99V26H91Z" />
      </>
    ),
  },
  lantern: {
    cut: (
      <>
        <path d="M52 18C50 3 70 3 68 18" />
        <path d="M43 31 52 18H68L77 31H74L80 70H83V81H37V70H40L46 31Z" />
      </>
    ),
    art: (
      <>
        <path
          className="stroke-primary"
          strokeWidth={3}
          d="M29 38 22 34M26 54H17M91 38 98 34M94 54H103"
        />
        <path d="M52 18C50 3 70 3 68 18" />
        <path className="fill-paper-glow" d="M46 31H74L80 71H40Z" />
        <g className="inn-flicker">
          <path
            className="fill-paper-main"
            d="M62 34C64 42 74 47 74 57A14 11 0 0 1 46 57C46 51 49 48 50 43 53 45 55 46 56 49 60 45 62 40 62 34Z"
          />
          <path strokeWidth={2} d="M53 56Q55 58.5 57 56M63 56Q65 58.5 67 56" />
        </g>
        <path className="fill-paper-brick" d="M43 31 52 18H68L77 31Z" />
        <path className="fill-paper-brick" d="M37 70 83 71V81H37Z" />
      </>
    ),
  },
  shelf: {
    cut: (
      <>
        <path d="M11 71H109V81H96V87H88V81H32V87H24V81H11Z" />
        <path d="M21 32H35V22H49V36H60V72H21ZM62 35 74 30 89 67 77 72Z" />
        <path d="M91 58H106L103 72H94ZM98 58C98 50 92 50 92 43M99 58C99 49 105 49 105 40" />
      </>
    ),
    art: (
      <>
        <path className="fill-paper-second" d="M21 32H35V72H21Z" />
        <path className="fill-paper-main" d="M35 22 49 23V72H35Z" />
        <path className="fill-paper" d="M49 36H60V72H49Z" />
        <path className="fill-paper-brick" d="M62 35 74 30 89 67 77 72Z" />
        <path
          className="stroke-paper-ink/60"
          strokeWidth={2}
          d="M25 40H31M25 45H31M39 32H45M39 37H45M53 45H56M68 41 73 39"
        />
        <path strokeWidth={7} d="M98 57C98 50 92 50 92 43M99 57C99 49 105 49 105 40" />
        <path
          className="stroke-paper-second"
          strokeWidth={3}
          d="M98 57C98 50 92 50 92 43M99 57C99 49 105 49 105 40"
        />
        <path className="fill-paper-dim" d="M91 58H106L103 72H94Z" />
        <path className="fill-paper-wood" d="M24 81H32V87H24ZM88 81H96V87H88Z" />
        <path className="fill-paper-wood" d="M11 72 109 71V81H11Z" />
      </>
    ),
  },
  signpost: {
    cut: (
      <>
        <path d="M55 9H65V80H55Z" />
        <path d="M28 85C32 73 88 73 92 85Z" />
        <path d="M29 18H79L91 28 79 38H29ZM90 43H42L30 53 42 63H90Z" />
      </>
    ),
    art: (
      <>
        <path className="fill-paper-wood" d="M55 9 65 10V80H55Z" />
        <path className="fill-paper-second" d="M28 85C32 73 88 73 92 85Z" />
        <path className="fill-paper-main" d="M29 18 79 19 91 28 79 38 29 37Z" />
        <path className="fill-paper" d="M90 43 42 44 30 53 42 63 90 62Z" />
        <path className="stroke-paper-ink/60" strokeWidth={2} d="M38 28H70M50 50H80M50 56H72" />
      </>
    ),
  },
  letter: {
    cut: (
      <>
        <path d="M26 17H75L89 31V83H26Z" />
        <path d="M104 5C88 9 75 23 71 44L76 46C89 37 100 24 104 5ZM68 55C72 44 80 30 91 18" />
      </>
    ),
    art: (
      <>
        <path className="fill-paper" d="M26 17 75 18 89 31V83L26 82Z" />
        <path className="fill-paper-dim" d="M75 18 74 32 89 31Z" />
        <path
          className="stroke-paper-ink/45"
          strokeWidth={2}
          d="M36 32H62M36 42H60M36 52H58M56 72H78"
        />
        <circle className="fill-paper-main" cx={41} cy={69} r={7} />
        <path className="fill-paper-second" d="M104 5C88 9 75 23 71 44L76 46C89 37 100 24 104 5Z" />
        <path d="M68 55C72 44 80 30 91 18" />
      </>
    ),
  },
};

export type DrawingName = keyof typeof DRAWINGS;

const SIZES = { tip: "h-11", wait: "h-16", page: "h-24", first: "h-32" };

/** A small picture for a page with nothing on it yet, a first start or a wait. */
export function Drawing({
  name,
  size = "page",
  className,
}: {
  name: DrawingName;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const { cut, art } = DRAWINGS[name];
  return (
    <svg
      viewBox="4 -5 114 102"
      fill="none"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx("w-auto stroke-paper-ink", SIZES[size], className)}
      aria-hidden
    >
      <g
        className="fill-black stroke-black opacity-20"
        strokeWidth={10}
        transform="translate(1.5 3)"
      >
        {cut}
      </g>
      <g className="fill-paper stroke-paper" strokeWidth={10}>
        {cut}
      </g>
      {art}
    </svg>
  );
}
