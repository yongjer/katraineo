// When KataGo stops (it crashed, did not start, or the KataGo server went away): what most likely went wrong, from its
// error message, its exit status and the last lines it printed, and which part of ENGINE.md helps with it.

import type { KataGoEngine } from "../core/engine";
import { ENGINE_HELP_URL } from "../core/links";
import type { LogEntry } from "./appState";

export type EngineProblem =
  /** there is no KataGo server to connect to, and this app cannot start KataGo itself */
  | "no-server"
  /** the KataGo server did not answer, or went away */
  | "remote"
  /** there is no KataGo program at the path, or for the command */
  | "not-found"
  /** KataGo's model or config file is missing */
  | "missing-file"
  /** KataGo could not load a library it needs (a DLL, a .so, a .dylib) */
  | "library"
  /** Docker did not start KataGo's container */
  | "docker"
  /** KataGo could not use the graphics card */
  | "gpu"
  /** anything else */
  | "crashed";

/** The engine's error and exit status, and its last lines. */
export interface EngineFailure {
  error: string;
  exitCode: number | null;
  remote: boolean;
  remoteUrl: string;
  lines: string[];
}

const NOT_FOUND =
  /KataGo executable not found|KataGo was not found|os error 2\b|cannot find the file specified|\bENOENT\b/i;
const MISSING_FILE = /\b(model|config) not found at\b/i;
/** What Docker says, and the NVIDIA Container Toolkit, and the exit status of `docker run` when it is Docker that failed. */
const DOCKER =
  /^docker: |Docker (does not answer|did not start)|for Docker:|Error response from daemon|nvidia-container|could not select device driver/im;
const DOCKER_CODE = 125;
const LIBRARY =
  /error while loading shared libraries|cannot open shared object|Library not loaded|image not found|\.dll\b|entry point/i;
/**
 * Exit statuses of a missing library: 127 from the Linux loader, and Windows' STATUS_DLL_NOT_FOUND,
 * STATUS_INVALID_IMAGE_FORMAT (a DLL for another architecture) and STATUS_ENTRYPOINT_NOT_FOUND, signed and not.
 */
const LIBRARY_CODES = new Set([127, -1073741515, 3221225781, -1073741701, 3221225595, -1073741511, 3221225785]);
const GPU =
  /OpenCL|clGetPlatformIDs|\bCL_[A-Z_]{3,}|CUDA|cuDNN|TensorRT|ROCm|MIOpen|\bHIP\b|ONNX|OpenVINO|DirectML|MTLDevice|Metal device|no (GPU|devices)/i;

export function classifyEngineProblem(f: EngineFailure, remoteEngineOnly: boolean): EngineProblem {
  if (f.remote) return f.remoteUrl.trim() ? "remote" : "no-server";
  if (remoteEngineOnly) return "no-server";
  const text = [f.error, ...f.lines].join("\n");
  if (NOT_FOUND.test(f.error)) return "not-found";
  if (MISSING_FILE.test(f.error)) return "missing-file";
  if (f.exitCode === DOCKER_CODE || DOCKER.test(text)) return "docker";
  if ((f.exitCode !== null && LIBRARY_CODES.has(f.exitCode)) || LIBRARY.test(text)) return "library";
  if (GPU.test(text)) return "gpu";
  return "crashed";
}

/** What the engine and the log say about why it stopped: the last lines KataGo printed, and the errors. */
export function engineFailure(engine: KataGoEngine, logs: LogEntry[], lineCount = 8): EngineFailure {
  const error = engine.connectionMessage ?? "";
  return {
    error,
    exitCode: engine.exitCode,
    remote: engine.isRemote,
    remoteUrl: engine.settings.remote_url ?? "",
    lines: logs
      .filter((l) => (l.level === "stderr" || l.level === "error") && l.message !== error)
      .map((l) => l.message)
      .slice(-lineCount),
  };
}

export type OperatingSystem = "Windows" | "Mac" | "Linux";

export function operatingSystem(userAgent: string): OperatingSystem {
  if (/Windows/i.test(userAgent)) return "Windows";
  if (/Mac/i.test(userAgent)) return "Mac";
  return "Linux";
}

/** The section of ENGINE.md about the problem (on this operating system). */
export function engineHelpUrl(problem: EngineProblem, os: OperatingSystem): string {
  const anchor = {
    "no-server": "Remote",
    remote: "Remote",
    "not-found": os,
    library: os,
    "missing-file": "Models",
    docker: "Docker",
    gpu: "CPU",
    crashed: "General",
  }[problem];
  return `${ENGINE_HELP_URL}#${anchor}`;
}

/**
 * Whether another build of KataGo may help: the CPU (Eigen) one, which needs no graphics card and few libraries, or the
 * one for Docker, which has its libraries with it.
 */
export function anotherBuildMayHelp(problem: EngineProblem): boolean {
  return ["docker", "gpu", "library", "crashed", "not-found"].includes(problem);
}
