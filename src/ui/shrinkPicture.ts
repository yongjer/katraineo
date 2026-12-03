// The pictures of an imported theme, no larger than they are shown: a browser keeps about 5 MB for the app, and
// themes have boards of several.

import type { ThemeImages } from "../core/themeFile";

/** How many pixels across a picture needs to look sharp: a board is at most about 1000 across on the screen. */
const PIXELS: Record<keyof ThemeImages, number> = { board: 1600, black: 256, white: 256 };
/** Pictures of fewer characters than this stay as they are. */
const SMALL = 150_000;

/** The theme file `contents` with smaller versions of its large pictures; as it is, where there is no canvas. */
export async function shrinkPictures(contents: string): Promise<string> {
  const theme = JSON.parse(contents) as { images?: ThemeImages };
  if (!theme.images || typeof document === "undefined") return contents;
  for (const [image, url] of Object.entries(theme.images) as [keyof ThemeImages, string][])
    if (url.length > SMALL) theme.images[image] = await shrink(url, PIXELS[image]);
  return JSON.stringify(theme);
}

async function shrink(url: string, pixels: number): Promise<string> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, pixels / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return url;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    // (WebKit writes no WebP, and gives a PNG instead)
    const smaller = canvas.toDataURL("image/webp", 0.92);
    return smaller.startsWith("data:image/") && smaller.length < url.length ? smaller : url;
  } catch {
    return url; // a picture that cannot be read is found out when it is shown
  }
}
