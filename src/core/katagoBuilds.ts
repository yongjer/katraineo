// KataGo's release builds that the engine settings offer for Windows and Linux (src-tauri/src/models.rs downloads
// them into the app data folder, each in a folder of its own): the bundled OpenCL one, and those for NVIDIA cards and
// for computers without a graphics card that KataGo can use.

export const KATAGO_BUILDS = ["bundled", "cuda", "tensorrt", "eigenavx2", "eigen"] as const;
export type KatagoBuild = (typeof KATAGO_BUILDS)[number];

/**
 * The build a KataGo path is: blank (or the bundled path) for the bundled one, the folder a build is downloaded to for
 * that build, or null for a KataGo of the user's own.
 */
export function katagoBuildOf(path: string): KatagoBuild | null {
  const p = path.trim().replace(/\\/g, "/");
  if (!p || /^katrain\/KataGo\/katago(\.exe)?$/.test(p)) return "bundled";
  const m = /\/katago-([a-z0-9]+)\/katago(?:\.exe)?$/.exec(p);
  const build = m?.[1];
  return build && build !== "bundled" && (KATAGO_BUILDS as readonly string[]).includes(build)
    ? (build as KatagoBuild)
    : null;
}
