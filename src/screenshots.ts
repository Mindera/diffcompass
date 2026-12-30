import { copyFile, lstat, mkdir, open, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import type { ReviewScreenshot } from "./types.ts";

const MAX_SCREENSHOTS = 12;
export const MAX_VISUAL_BYTES = 6 * 1024 ** 3;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

export function mediaLimit(video: boolean) {
  return video ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
}

export function mediaBytes(files: ReviewScreenshot[]) {
  return files.reduce((total,file) => total + file.size, 0);
}

function detectRasterImage(bytes: Uint8Array): { mimeType: ReviewScreenshot["mimeType"]; extension: string } | undefined {
  if (bytes.length >= 8 && bytes.slice(0, 8).every((byte, index) => byte === [137, 80, 78, 71, 13, 10, 26, 10][index])) {
    return { mimeType: "image/png", extension: "png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg" };
  }
  const header = new TextDecoder().decode(bytes.slice(0, 12));
  if (header.startsWith("GIF87a") || header.startsWith("GIF89a")) return { mimeType: "image/gif", extension: "gif" };
  if (header.startsWith("RIFF") && header.slice(8, 12) === "WEBP") return { mimeType: "image/webp", extension: "webp" };
  if (header.slice(4, 8) === "ftyp") return { mimeType: "video/mp4", extension: "mp4" };
  return undefined;
}

export function screenshotAssetDirectory(stateFile: string): string {
  return `${stateFile}.assets/screenshots`;
}

export function screenshotAssetPath(stateFile: string, screenshot: ReviewScreenshot): string {
  return join(screenshotAssetDirectory(stateFile), screenshot.fileName);
}

export async function importReviewScreenshots(paths: string[], stateFile: string, existing: ReviewScreenshot[] = [], visual = false, expectedVideo?: boolean): Promise<ReviewScreenshot[]> {
  if (!visual && existing.length + paths.length > MAX_SCREENSHOTS) throw new Error(`A review can contain at most ${MAX_SCREENSHOTS} media files.`);
  let bytes = mediaBytes(existing);
  if (paths.length === 0) return existing;
  const directory = screenshotAssetDirectory(stateFile);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const imported = [...existing];
  const copied: string[] = [];
  try {
    for (const source of paths) {
      const metadata = await lstat(source);
      if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error(`Media must be a regular file: ${source}`);
      if (metadata.size > MAX_VIDEO_BYTES) throw new Error("Media exceeds 100 MiB.");
      bytes += metadata.size;
      if (visual && bytes > MAX_VISUAL_BYTES) throw new Error("Visual Review media exceeds 6 GiB. Reduce capture sizes.");
      const handle = await open(source, "r");
      const signature = new Uint8Array(16);
      try { await handle.read(signature, 0, signature.length, 0); }
      finally { await handle.close(); }
      const format = detectRasterImage(signature);
      if (visual && format) {
        const video = format.mimeType === "video/mp4";
        const expected = expectedVideo ?? (copied.length % 2 ? imported.at(-1)?.mimeType === "video/mp4" : undefined);
        if (expected !== undefined && video !== expected) throw new Error("Match the reference media type. Use two images or two MP4 recordings.");
      }
      if (!format) throw new Error(`Unsupported media format (use PNG, JPEG, GIF, WebP, or MP4): ${source}`);
      const maximum = mediaLimit(format.mimeType === "video/mp4");
      if (metadata.size <= 0 || metadata.size > maximum) throw new Error(`Media exceeds its size limit (${format.mimeType === "video/mp4" ? "100 MiB" : "15 MiB"}): ${source}`);
      const id = crypto.randomUUID();
      const fileName = `${id}.${format.extension}`;
      const destination = join(directory, fileName);
      copied.push(destination);
      await copyFile(source, destination);
      if ((await lstat(destination)).size !== metadata.size) throw new Error("Media changed during import. Retry after capture finishes.");
      imported.push({ id, name: basename(source), mimeType: format.mimeType, size: metadata.size, fileName });
    }
  } catch (error) {
    await Promise.all(copied.map((path) => unlink(path).catch(() => undefined)));
    throw error;
  }
  return imported;
}
