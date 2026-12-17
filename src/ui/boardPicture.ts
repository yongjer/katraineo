// The board as a picture (Save / Copy the board as a picture): its SVG as drawn, at a fixed size, without what only
// follows the mouse or the keyboard (a variation previewed, the ghost stone, the keyboard's cursor, a region being
// drawn). The styles that come from styles.css are written into the copy, as a picture of an SVG has no style sheet.

import { t, tf } from "../core/i18n";
import { get, setStatus } from "../state/appState";
import { platform } from "../state/platform";

/** How wide the picture is, in pixels. */
export const PICTURE_SIZE = 1024;

/** The properties of styles.css that the board's SVG uses. */
const STYLE_PROPERTIES = [
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "opacity",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-anchor",
  "dominant-baseline",
  "paint-order",
  "visibility",
  "display",
  "filter",
];

/** A url() of the page (WebKit gives the page's address before the #) as one of the SVG's own. */
const localUrls = (value: string) => value.replace(/url\("?[^#")]*#([^")]+)"?\)/g, "url(#$1)");

/** The board's SVG as a standalone SVG document `width` pixels wide. */
export function boardSvg(svg: SVGSVGElement, width = PICTURE_SIZE): { text: string; width: number; height: number } {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll<SVGElement>("*")];
  const to = [copy, ...copy.querySelectorAll<SVGElement>("*")];
  from.forEach((element, i) => {
    const style = getComputedStyle(element);
    const own = to[i].getAttribute("style") ?? "";
    const css = STYLE_PROPERTIES.map((p) => [p, localUrls(style.getPropertyValue(p))] as const)
      .filter(([, v]) => v)
      .map(([p, v]) => `${p}:${v}`)
      .join(";");
    to[i].setAttribute("style", own ? `${css};${own}` : css);
  });
  for (const transient of copy.querySelectorAll("[data-transient]")) transient.remove();
  copy.removeAttribute("class");
  copy.removeAttribute("tabindex");
  const [, , w, h] = (copy.getAttribute("viewBox") ?? "0 0 1 1").split(/\s+/).map(Number);
  const height = Math.round((width * h) / w);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  return { text: new XMLSerializer().serializeToString(copy), width, height };
}

/** The board on screen as a PNG, and its pixels. */
export async function renderBoard(width = PICTURE_SIZE): Promise<{ png: Uint8Array; pixels: ImageData }> {
  const svg = document.querySelector<SVGSVGElement>(".board-wrap svg.board");
  if (!svg) throw new Error("there is no board");
  const { text, width: w, height: h } = boardSvg(svg, width);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("the picture could not be made");
  return { png: new Uint8Array(await blob.arrayBuffer()), pixels: ctx.getImageData(0, 0, w, h) };
}

/** A name for the picture: the game's file name, and the move. */
function pictureName(): string {
  const game = get().game;
  const stem = (game?.generateFilename() ?? "board.sgf").replace(/\.sgf$/i, "");
  return `${stem}-${game?.currentNode.depth ?? 0}.png`;
}

/** Save the board as a picture, where the user chooses. */
export async function saveBoardPicture() {
  if (!platform.savePicture) return;
  try {
    const { png } = await renderBoard();
    const saved = await platform.savePicture(png, pictureName());
    if (saved) setStatus(tf("picture:saved", { file: saved }), "info");
  } catch (e) {
    setStatus(tf("picture:failed", { error: e instanceof Error ? e.message : String(e) }), "error");
  }
}

/** Copy the board as a picture to the clipboard. */
export async function copyBoardPicture() {
  if (!platform.copyPicture) return;
  try {
    const { png, pixels } = await renderBoard();
    await platform.copyPicture(png, pixels);
    setStatus(t("picture:copied"), "info");
  } catch (e) {
    setStatus(tf("picture:failed", { error: e instanceof Error ? e.message : String(e) }), "error");
  }
}
