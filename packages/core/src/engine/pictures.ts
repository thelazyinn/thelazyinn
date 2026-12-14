import { EngineError } from "./errors.js";

export type PictureRules = { maxSize: number; type?: "image/png" | "image/webp" };

/** Redraws a picture, which shrinks it and removes hidden data such as where it was taken. */
export type Pictures = { prepare(picture: Blob, rules: PictureRules): Promise<Blob> };

export const canvasPictures: Pictures = {
  async prepare(picture, { maxSize, type = "image/webp" }) {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(picture);
    } catch (cause) {
      throw new EngineError("INVALID_FILE", "The file isn't a picture the app can read", { cause });
    }
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.convertToBlob({ type, quality: 0.85 });
  },
};
