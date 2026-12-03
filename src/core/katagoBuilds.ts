// KataGo's release builds that the engine settings offer for Windows and Linux (src-tauri/src/models.rs downloads
// them into the app data folder, each in a folder of its own): the bundled OpenCL one, and those for NVIDIA cards, AMD
// cards (ROCm: one for Linux, and for Windows one for each family of cards), Intel and other cards (ONNX Runtime), and
// computers without a graphics card that KataGo can use. Which of them there are depends on the system. "cudadocker" is
// the CUDA build in a Docker container that has CUDA and cuDNN (src-tauri/src/docker.rs): Linux only.

export const KATAGO_BUILDS = [
  "bundled",
  "cuda",
  "cudadocker",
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
 * What keeps KataGo from running in a Docker container on a computer with an NVIDIA card and Docker: no driver of
 * NVIDIA's that is new enough, a Docker that does not run, that the user may not use, or that is Docker Desktop, or no
 * NVIDIA Container Toolkit.
 */
export const DOCKER_PROBLEMS = ["driver", "daemon", "permission", "desktop", "toolkit"] as const;
export type DockerProblem = (typeof DOCKER_PROBLEMS)[number];

/** A build there is for this computer, the size of its download in bytes, and what is missing to run it. */
export interface AvailableBuild {
  id: string;
  size: number;
  problem?: DockerProblem | null;
}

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
