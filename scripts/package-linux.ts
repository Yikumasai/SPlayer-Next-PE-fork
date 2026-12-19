import { execFileSync } from "node:child_process";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parse, stringify } from "yaml";

const cli = createRequire(import.meta.url).resolve("electron-builder/cli.js");
const flags = process.argv.slice(2);
const targets: string[] = [];
while (flags.length && !flags[0].startsWith("-")) targets.push(flags.shift()!);

/**
 * 同一次 electron-builder 调用中的目标共享 linux-unpacked
 * @param formats - 本次生成的格式，空数组使用配置中的默认目标
 */
const pack = (formats: string[]) => {
  execFileSync(
    process.execPath,
    [cli, "--config", "electron-builder.config.ts", "--linux", ...formats, ...flags],
    { stdio: "inherit" },
  );
};

const bundled = targets.filter((target) => target !== "pacman");
const withPacman = !targets.length || targets.includes("pacman");
const withBundled = !targets.length || bundled.length > 0;

// 最后生成自带运行时的包，使 linux-unpacked 也能直接运行
if (withPacman) pack(["pacman"]);
if (withBundled) {
  // 两次打包会写入同名的更新清单，保留各架构的 pacman 更新条目
  const manifests = withPacman ? globSync("dist/*-linux*.yml") : [];
  const snapshots = manifests.map((file) => ({
    file,
    previous: parse(readFileSync(file, "utf8")),
  }));
  pack(bundled);
  for (const { file, previous } of snapshots) {
    const current = parse(readFileSync(file, "utf8"));
    for (const entry of previous.files) {
      if (!current.files.some((item: { url: string }) => item.url === entry.url)) {
        current.files.push(entry);
      }
    }
    writeFileSync(file, stringify(current, { lineWidth: 0 }));
  }
}
