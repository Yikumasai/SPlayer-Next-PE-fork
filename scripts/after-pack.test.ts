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
    `Linux 打包保留正确的运行时并默认以 X11 启动：${formats.join(", ") || "dir"}`,
    { skip: process.platform !== "linux" },
    async (t) => {
      const dir = await mkdtemp(join(tmpdir(), "SPlayer 测试 "));
      t.after(() => rm(dir, { recursive: true, force: true }));
      const entry = join(dir, "SPlayer-Next");
      const binary = join(dir, "SPlayer-Next.bin");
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
      const link = join(dir, "resources", "launcher");
      await symlink(entry, link);

      if (formats.length !== 1 || formats[0] !== "pacman") {
        assert.equal(await readFile(binary, "utf8"), "ELF");
        assert.equal(await readFile(runtime, "utf8"), "icu");
        assert.match(launcher, /exec "\$app_dir\/SPlayer-Next\.bin" /);

        // 用 printf 替代真实二进制，验证默认注入 X11 与显式 Wayland 覆盖
        await writeFile(
          entry,
          launcher.replaceAll('"$app_dir/SPlayer-Next.bin"', "printf '%s\\n'"),
        );
        const defaultArgs = execFileSync(link, ["音乐 文件.mp3"], { encoding: "utf8" });
        assert.deepEqual(defaultArgs.trimEnd().split("\n"), [
          "--class=top.imsyy.splayer_next",
          "--ozone-platform=x11",
          "音乐 文件.mp3",
        ]);
        const waylandArgs = execFileSync(link, ["--ozone-platform=wayland", "音乐 文件.mp3"], {
          encoding: "utf8",
        });
        assert.deepEqual(waylandArgs.trimEnd().split("\n"), [
          "--class=top.imsyy.splayer_next",
          "--ozone-platform=wayland",
          "音乐 文件.mp3",
        ]);
        return;
      }

      assert.equal(existsSync(runtime), false);
      assert.equal(existsSync(binary), false);
      assert.match(launcher, /exec \/usr\/bin\/electron /);
      await writeFile(entry, launcher.replaceAll("/usr/bin/electron", "printf '%s\\n'"));
      const defaultArgs = execFileSync(link, ["音乐 文件.mp3"], { encoding: "utf8" });
      assert.deepEqual(defaultArgs.trimEnd().split("\n"), [
        "--class=top.imsyy.splayer_next",
        "--ozone-platform=x11",
        asar,
        "音乐 文件.mp3",
      ]);
      const waylandArgs = execFileSync(link, ["--ozone-platform=wayland", "音乐 文件.mp3"], {
        encoding: "utf8",
      });
      assert.deepEqual(waylandArgs.trimEnd().split("\n"), [
        "--class=top.imsyy.splayer_next",
        asar,
        "--ozone-platform=wayland",
        "音乐 文件.mp3",
      ]);
    },
  );
}
