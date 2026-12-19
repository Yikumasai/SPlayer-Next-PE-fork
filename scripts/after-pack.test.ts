import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Arch, type AfterPackContext } from "electron-builder";
import afterPack from "./after-pack";

for (const formats of [
  ["appImage", "deb", "rpm", "tar.gz", "pacman"],
  ["appImage", "deb", "rpm", "tar.gz"],
  ["pacman"],
  [],
]) {
  test(
    `Linux 打包保留正确的运行时：${formats.join(", ") || "dir"}`,
    { skip: process.platform !== "linux" },
    async (t) => {
      const dir = await mkdtemp(join(tmpdir(), "SPlayer 测试 "));
      t.after(() => rm(dir, { recursive: true, force: true }));
      const entry = join(dir, "SPlayer-Next");
      const asar = join(dir, "resources", "app.asar");
      const runtime = join(dir, "icudtl.dat");
      await mkdir(join(dir, "resources"));
      await writeFile(asar, "app");
      await writeFile(entry, "ELF");
      await writeFile(runtime, "icu");

      await afterPack({
        appOutDir: dir,
        arch: Arch.x64,
        electronPlatformName: "linux",
        targets: formats.map((name) => ({ name })),
        packager: {
          platform: { name: "linux" },
          platformSpecificBuildOptions: { executableArgs: ["--class=top.imsyy.splayer_next"] },
        },
      } as unknown as AfterPackContext);

      const launcher = await readFile(entry, "utf8");
      if (formats.length !== 1 || formats[0] !== "pacman") {
        assert.equal(launcher, "ELF");
        assert.equal(await readFile(runtime, "utf8"), "icu");
        return;
      }

      assert.equal(existsSync(runtime), false);
      assert.match(launcher, /exec \/usr\/bin\/electron /);
      // 通过软链接调用启动器，用 printf 记录实际参数，不启动 Electron
      await writeFile(entry, launcher.replace("/usr/bin/electron", "printf '%s\\n'"));
      const link = join(dir, "resources", "launcher");
      await symlink(entry, link);
      const args = execFileSync(link, ["音乐 文件.mp3"], { encoding: "utf8" });
      assert.deepEqual(args.trimEnd().split("\n"), [
        "--class=top.imsyy.splayer_next",
        asar,
        "音乐 文件.mp3",
      ]);
    },
  );
}
