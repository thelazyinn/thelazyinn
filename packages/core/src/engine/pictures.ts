import { EngineError } from "./errors.js";

export type PictureRules = {
  /** The longest side, in pixels. Smaller pictures keep their size. */
  maxSize: number;
  type?: "image/png" | "image/webp" | "image/jpeg";
  /** 0 to 1, for WebP and JPEG. */
  quality?: number;
};

/** The longest side a picture is kept at for each use. */
export const PICTURE_SIZES = {
  /** Pictures a painter made. */
  painted: 2_048,
  /** Pictures attached to a message, which models read. */
  attachment: 1_568,
  /** Pictures sent to a model as references or to describe. */
  reference: 1_024,
  /** Character and persona pictures. */
  portrait: 1_024,
} as const;

/** The size a picture is drawn at to fit within `maxSize` on its longest side, never larger. */
export function fitWithin(
  width: number,
  height: number,
  maxSize: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxSize / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Redraws a picture, which shrinks it and removes hidden data such as where it was taken. */
export type Pictures = { prepare(picture: Blob, rules: PictureRules): Promise<Blob> };

export const canvasPictures: Pictures = {
  async prepare(picture, { maxSize, type = "image/webp", quality = 0.85 }) {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(picture);
    } catch (cause) {
      throw new EngineError("INVALID_FILE", "The file isn't a picture the app can read", { cause });
    }
    const size = fitWithin(bitmap.width, bitmap.height, maxSize);
    const canvas = new OffscreenCanvas(size.width, size.height);
    const context = canvas.getContext("2d");
    if (type === "image/jpeg" && context) {
      // JPEG has no see-through parts; without this they turn black.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, size.width, size.height);
    }
    context?.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    return canvas.convertToBlob({ type, quality });
  },
};
