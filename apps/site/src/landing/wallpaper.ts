import { ROOMS } from "../../art/draw.mjs";

interface Wall {
  name: string;
  paint: string;
  pattern: [number, number, string];
}

/** A room's wall colour and its printed pattern, for the plainer pages. Built with the page, not in the browser. */
export function wallpaper(name: string): { wall: string; print: string } {
  const room = (ROOMS as unknown as Wall[]).find((one) => one.name === name);
  if (!room) throw new Error(`No room called ${name}`);
  const [width, height, tile] = room.pattern;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" opacity=".6"><style>.n{stroke:none}.t{stroke-width:3.5}</style><g fill="none" stroke-linecap="round" stroke-linejoin="round">${tile}</g></svg>`;
  return {
    wall: room.paint,
    print: `url('data:image/svg+xml,${encodeURIComponent(svg).replaceAll("'", "%27")}')`,
  };
}
