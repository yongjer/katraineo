// The pictures of a theme (its board and stones): what they are by their contents, whatever their names say, and as
// data: URLs, the only form in which the app shows them.

export interface PictureInfo {
  type: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
}

/** The largest picture: in bytes, and in pixels across and down (what it unpacks to grows with those). */
export const MAX_PICTURE_BYTES = 8 << 20;
export const MAX_PICTURE_PIXELS = 4096;

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** What picture `b` is, from its header: PNG, JPEG or WebP, or null for anything else. */
export function pictureInfo(b: Uint8Array): PictureInfo | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && ascii(b, 0, 8) === "\x89PNG\r\n\x1a\n" && ascii(b, 12, 16) === "IHDR")
    return { type: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") {
    const uint24 = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
    switch (ascii(b, 12, 16)) {
      case "VP8X":
        return { type: "image/webp", width: uint24(24) + 1, height: uint24(27) + 1 };
      case "VP8L": {
        const bits = view.getUint32(21, true);
        return { type: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      case "VP8 ":
        return {
          type: "image/webp",
          width: view.getUint16(26, true) & 0x3fff,
          height: view.getUint16(28, true) & 0x3fff,
        };
    }
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // a list of segments: the size is in the one that starts a frame
    let at = 2;
    while (at + 9 <= b.length && b[at] === 0xff) {
      const marker = b[at + 1];
      if (marker === 0xff) {
        at++; // a fill byte
        continue;
      }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { type: "image/jpeg", width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
      at += 2 + view.getUint16(at + 2);
    }
  }
  return null;
}

/** Why a picture cannot be used, or null when it can. */
export function pictureProblem(b: Uint8Array): string | null {
  if (b.length > MAX_PICTURE_BYTES) return `larger than ${MAX_PICTURE_BYTES >> 20} MB`;
  const info = pictureInfo(b);
  if (!info) return "not a PNG, JPEG or WebP picture";
  if (!info.width || !info.height) return "an empty picture";
  if (Math.max(info.width, info.height) > MAX_PICTURE_PIXELS)
    return `${info.width}×${info.height} pixels, more than ${MAX_PICTURE_PIXELS}`;
  return null;
}

/** A picture as a data: URL. */
export function pictureUrl(b: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < b.length; i += 0x8000) binary += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return `data:${pictureInfo(b)?.type ?? "application/octet-stream"};base64,${btoa(binary)}`;
}

/** The bytes of a data: URL that pictureUrl could have made, or null. */
export function pictureBytes(url: string): Uint8Array | null {
  const m = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!m || m[1].length > Math.ceil(MAX_PICTURE_BYTES / 3) * 4) return null;
  try {
    return Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
