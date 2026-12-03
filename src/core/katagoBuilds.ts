// KataGo's release builds that the engine settings offer for Windows and Linux (src-tauri/src/models.rs downloads
// them into the app data folder, each in a folder of its own): the bundled OpenCL one, and those for NVIDIA cards, AMD
// cards (ROCm: one for Linux, and for Windows one for each family of cards), Intel and other cards (ONNX Runtime), and
// computers without a graphics card that KataGo can use. Which of them there are depends on the system.

export const KATAGO_BUILDS = [
  "bundled",
  "cuda",
  "tensorrt",
  "rocm",
  "rocm103x",
  "rocm110x",
  "rocm1151",
  "rocm120x",
  "openvino",
  "directml",
  "eigenavx2",
  "eigen",
] as const;
export type KatagoBuild = (typeof KATAGO_BUILDS)[number];

export const isKatagoBuild = (id: string): id is KatagoBuild => (KATAGO_BUILDS as readonly string[]).includes(id);

/**
 * The build a KataGo path is: blank (or the bundled path) for the bundled one, the folder a build is downloaded to for
 * that build, or null for a KataGo of the user's own.
 */
export function katagoBuildOf(path: string): KatagoBuild | null {
  const p = path.trim().replace(/\\/g, "/");
  if (!p || /^katrain\/KataGo\/katago(\.exe)?$/.test(p)) return "bundled";
  const m = /\/katago-([a-z0-9]+)\/katago(?:\.exe)?$/.exec(p);
  const build = m?.[1];
  return build && build !== "bundled" && isKatagoBuild(build) ? build : null;
}

/** Whether the KataGo at a path can contribute to KataGo's training: KataGo left that out of its ONNX Runtime builds. */
export function canContributeWith(path: string): boolean {
  const build = katagoBuildOf(path);
  return build !== "openvino" && build !== "directml";
}
