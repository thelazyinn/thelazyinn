/** Turns 16-bit little-endian sound into samples, one list per channel. */
export function createSamples(channels: number) {
  const size = channels * 2;
  let rest = new Uint8Array(0);
  return {
    /** Takes any number of bytes; a half sample waits for its other half. */
    add(bytes: Uint8Array): Float32Array<ArrayBuffer>[] {
      const all = new Uint8Array(rest.length + bytes.length);
      all.set(rest);
      all.set(bytes, rest.length);
      const frames = Math.floor(all.length / size);
      rest = all.slice(frames * size);
      const view = new DataView(all.buffer);
      return Array.from({ length: channels }, (_, channel) => {
        const list = new Float32Array(frames);
        for (let frame = 0; frame < frames; frame += 1) {
          list[frame] = view.getInt16(frame * size + channel * 2, true) / 0x8000;
        }
        return list;
      });
    },
  };
}
