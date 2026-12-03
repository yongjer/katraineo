// KataGo's release builds in the engine settings: which build a KataGo path is (src/core/katagoBuilds.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePo } from "../src/core/i18n";
import { canContributeWith, DOCKER_PROBLEMS, KATAGO_BUILDS, katagoBuildOf } from "../src/core/katagoBuilds";

describe("the KataGo build of a path", () => {
  it("is the bundled one for a blank path or the bundled KataGo", () => {
    expect(katagoBuildOf("")).toBe("bundled");
    expect(katagoBuildOf("  ")).toBe("bundled");
    expect(katagoBuildOf("katrain/KataGo/katago")).toBe("bundled");
    expect(katagoBuildOf("katrain\\KataGo\\katago.exe")).toBe("bundled");
  });

  it("is a downloaded build by the folder the app unpacks it to", () => {
    expect(katagoBuildOf("/home/me/.local/share/io.github.yongjer.katraineo/katago-cuda/katago")).toBe("cuda");
    expect(
      katagoBuildOf("C:\\Users\\me\\AppData\\Roaming\\io.github.yongjer.katraineo\\katago-tensorrt\\katago.exe"),
    ).toBe("tensorrt");
    expect(katagoBuildOf("/data/katago-eigen/katago")).toBe("eigen");
    expect(katagoBuildOf("/data/katago-cudadocker/katago")).toBe("cudadocker");
    expect(katagoBuildOf("D:\\katago-rocm120x\\katago.exe")).toBe("rocm120x");
    expect(katagoBuildOf("/data/katago-eigenavx2/katago")).toBe("eigenavx2");
  });

  it("is the user's own otherwise", () => {
    for (const own of [
      "/opt/homebrew/bin/katago",
      "/data/katago-opencl/katago",
      "/data/katago-bundled/katago",
      "katago",
    ])
      expect([own, katagoBuildOf(own)]).toEqual([own, null]);
  });

  it("has a name and a note on what it needs, in English and Traditional Chinese", () => {
    for (const lang of ["en", "tw"]) {
      const po = parsePo(readFileSync(join(__dirname, `../src/i18n/${lang}.po`), "utf-8"));
      for (const build of KATAGO_BUILDS) {
        expect(po[`engine:build:${build}`], `${lang} ${build}`).toBeTruthy();
        expect(po[`engine:build:needs:${build}`], `${lang} ${build}`).toBeTruthy();
      }
      for (const problem of DOCKER_PROBLEMS) expect(po[`engine:docker:${problem}`], `${lang} ${problem}`).toBeTruthy();
    }
  });

  it("matches the builds the desktop app downloads", () => {
    const rust = readFileSync(join(__dirname, "../src-tauri/src/models.rs"), "utf-8");
    const start = rust.indexOf("const KATAGO_BUILDS");
    const table = rust.slice(start, rust.indexOf("\n];", start));
    const releases = table.split(/^ {4}Release \{/m).slice(1);
    const id = (release: string) => /\bid: "([a-z0-9]+)"/.exec(release)?.[1];
    expect(releases.map(id)).toEqual(KATAGO_BUILDS.filter((b) => b !== "bundled"));
    // KataGo's ONNX Runtime builds are the ones that cannot contribute
    const onnx = releases.filter((release) => /onnx_provider: Some/.test(release)).map(id);
    expect(onnx).toEqual(KATAGO_BUILDS.filter((b) => !canContributeWith(`/data/katago-${b}/katago`)));
  });

  it("knows what the desktop app says is missing for Docker", () => {
    const rust = readFileSync(join(__dirname, "../src-tauri/src/docker.rs"), "utf-8");
    const problems = /pub enum Problem \{([^}]*)\}/.exec(rust)?.[1].match(/^ {4}[A-Z][a-z]+(?=,$)/gm) ?? [];
    expect(problems.map((p) => p.trim().toLowerCase())).toEqual([...DOCKER_PROBLEMS]);
  });

  it("can contribute to KataGo's training unless it is an ONNX Runtime build", () => {
    expect(canContributeWith("")).toBe(true);
    expect(canContributeWith("/opt/katago")).toBe(true);
    expect(canContributeWith("/data/katago-rocm/katago")).toBe(true);
    expect(canContributeWith("/data/katago-cudadocker/katago")).toBe(true);
    expect(canContributeWith("C:\\data\\katago-directml\\katago.exe")).toBe(false);
  });
});
