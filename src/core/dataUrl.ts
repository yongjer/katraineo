// Files kept in a theme (its pictures, sounds and font) as base64 data: URLs, the only form in which the app uses them.

/** Bytes as a data: URL of `type`. */
export function dataUrl(b: Uint8Array, type: string): string {
  let binary = "";
  for (let i = 0; i < b.length; i += 0x8000) binary += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(binary)}`;
}

/** The bytes of a base64 data: URL whose type matches `types`, of at most `max` bytes; or null. */
export function dataUrlBytes(url: string, types: RegExp, max: number): Uint8Array | null {
  const m = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!m || !types.test(m[1]) || m[2].length > Math.ceil(max / 3) * 4) return null;
  try {
    return Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
