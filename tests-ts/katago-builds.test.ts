// KataGo's release builds in the engine settings: which build a KataGo path is (src/core/katagoBuilds.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePo } from "../src/core/i18n";
import { KATAGO_BUILDS, katagoBuildOf } from "../src/core/katagoBuilds";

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
    }
  });

  it("matches the builds the desktop app downloads", () => {
    const rust = readFileSync(join(__dirname, "../src-tauri/src/models.rs"), "utf-8");
    const table = rust.slice(
      rust.indexOf("const KATAGO_BUILDS"),
      rust.indexOf("];", rust.indexOf("const KATAGO_BUILDS")),
    );
    const downloadable = [...table.matchAll(/^\s+"([a-z0-9]+)",\n\s+"v\d/gm)].map((m) => m[1]);
    expect(downloadable).toEqual(KATAGO_BUILDS.filter((b) => b !== "bundled"));
  });
});
