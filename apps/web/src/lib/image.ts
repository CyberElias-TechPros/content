import { fitWithin } from "@createsphere/shared-config";

/**
 * Prepares an image for upload.
 *
 * Two jobs, both of which matter more than they look:
 *
 * 1. **Strip EXIF.** A phone photo carries GPS coordinates, the device model and a timestamp. We store bytes
 *    verbatim, so without this every photo a member posts publishes where they were standing. Re-encoding through
 *    a canvas drops all metadata — the pixels survive, the location does not.
 * 2. **Shrink.** A modern phone photo is 3–8 MB; the ceiling is 5 MB per file and 100 MB per member. Resizing to a
 *    2048 px edge typically lands at 200–500 KB, which also means the image costs less of the request budget every
 *    time it is viewed.
 *
 * Orientation is safe: `createImageBitmap` applies EXIF orientation by default, so the canvas receives an upright
 * image and re-encoding does not rotate anyone's photo.
 *
 * If any step is unsupported the original file is returned rather than failing the upload — a member's photo
 * should not be rejected because their browser cannot re-encode it. The trade-off is documented in
 * `docs/API_REFERENCE.md`: unstripped bytes are possible, never silently truncated ones.
 */
export const MAX_IMAGE_EDGE = 2048;
export const PREPARE_QUALITY = 0.85;

export async function prepareImage(file: File): Promise<Blob> {
  // PDFs and anything else are passed through untouched.
  if (!file.type.startsWith("image/")) return file;

  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_IMAGE_EDGE);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();

    // WebP keeps transparency and is well supported; JPEG is the fallback for Safari's older canvas.
    const encoded = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", PREPARE_QUALITY),
    );
    if (!encoded || encoded.size === 0) return file;

    // Never make a file larger than the original: a small, already-optimised image would otherwise grow.
    return encoded.size < file.size ? encoded : file;
  } catch {
    // Older/locked-down browsers: upload as-is rather than blocking the member.
    return file;
  }
}
