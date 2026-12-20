import { type AfterPackContext, Arch } from "electron-builder";
import { join } from "path";
import { chmod, rename, rm, stat, symlink, writeFile } from "node:fs/promises";

let hasWarnedCleanupOnce = false;
const printCleanupWarningOnce = () => {
  if (!hasWarnedCleanupOnce) {
    hasWarnedCleanupOnce = true;
    console.warn(
      `[AfterPack] 部分文件清理失败。这不会影响 App 构建和运行，但可能导致包体积略大于预期。`,
    );
  }
};

const tryRm = async (path: string, options?: object): Promise<void> => {
  try {
    await rm(path, options);
  } catch (error: any) {
    printCleanupWarningOnce();
    console.warn(`[AfterPack] 清理失败 "${path}": ${error.message}`);
  }
};

/**
 * 按平台裁剪原生依赖，并仅为独立构建的 Arch 包替换启动器
 * @param context - 当前架构的打包上下文
 */
const afterPack = async (context: AfterPackContext): Promise<void> => {
  const resourceDir = join(
    context.appOutDir,
    context.packager.platform.name === "mac"
      ? `${context.packager.appInfo.productFilename}.app/Contents/Resources`
      : "resources",
  );

  await Promise.all([
    trimBetterSqlite3(resourceDir, context),
    trimFontListLibs(resourceDir, context),
  ]);

  // afterPack 对同架构的所有目标只执行一次，混合打包时必须保留运行时
  if (context.electronPlatformName === "linux") {
    const executableArgs =
      (context.packager.platformSpecificBuildOptions as { executableArgs?: string[] })
        .executableArgs ?? [];
    if (context.targets.length === 1 && context.targets[0].name === "pacman") {
      await convertToSystemElectron(context.appOutDir, executableArgs);
    } else {
      await wrapBundledLinuxLauncher(context.appOutDir, executableArgs);
    }
  }
};

const SYSTEM_ELECTRON = "/usr/bin/electron";
const DEFAULT_LINUX_OZONE_ARG = "--ozone-platform=x11";

/**
 * 将单个参数转义为 POSIX sh 安全字面量
 * @param arg - 命令行参数
 * @returns 单引号转义后的参数片段
 */
const shellQuote = (arg: string): string => `'${arg.replaceAll("'", "'\\''")}'`;

/**
 * 生成 Linux 启动器脚本：在 Chromium 初始化前默认传入 X11 后端，用户显式指定 --ozone-platform 时不覆盖
 * @param execCommand - 实际执行的二进制路径片段
 * @param executableArgs - 来自打包配置的附加参数
 * @param appEntryArg - 可选的应用入口参数（如 system-wide electron 的 app.asar 路径）
 * @returns POSIX sh 启动脚本内容
 */
const buildLinuxLauncher = (
  execCommand: string,
  executableArgs: string[],
  appEntryArg?: string,
): string => {
  const fixedArgs = executableArgs
    .filter((arg) => arg !== "--ozone-platform" && !arg.startsWith("--ozone-platform="))
    .map((arg) => ` ${shellQuote(arg)}`)
    .join("");
  const entrySuffix = appEntryArg ? ` ${appEntryArg}` : "";
  return `#!/bin/sh
set -eu
app_dir=$(dirname "$(readlink -f "$0")")
has_ozone=0
for arg in "$@"; do
  case "$arg" in
    --ozone-platform|--ozone-platform=*) has_ozone=1 ;;
  esac
done
if [ "$has_ozone" -eq 1 ]; then
  exec ${execCommand}${fixedArgs}${entrySuffix} "$@"
else
  exec ${execCommand}${fixedArgs} ${shellQuote(DEFAULT_LINUX_OZONE_ARG)}${entrySuffix} "$@"
fi
`;
};

/**
 * 为自带运行时的 Linux 打包产物包装启动脚本，确保双击或直接运行二进制默认走 X11
 * @param appOutDir - electron-builder 产出的应用目录
 * @param executableArgs - electron-builder 配置里的启动参数
 */
const wrapBundledLinuxLauncher = async (
  appOutDir: string,
  executableArgs: string[],
): Promise<void> => {
  const launcherPath = join(appOutDir, "SPlayer-Next");
  const binaryPath = join(appOutDir, "SPlayer-Next.bin");
  if (!(await stat(launcherPath)).isFile()) {
    throw new Error(`[AfterPack] 缺少 Linux 启动二进制: ${launcherPath}`);
  }
  await rename(launcherPath, binaryPath);
  const launcher = buildLinuxLauncher('"$app_dir/SPlayer-Next.bin"', executableArgs);
  await writeFile(launcherPath, launcher, "utf8");
  await chmod(launcherPath, 0o755);
  console.log(`[AfterPack] 已包装 Linux 默认 X11 启动器: ${appOutDir}`);
};

/**
 * electron 运行时文件清单，打包 system-wide 包时全部剔除，只保留应用自身资源
 */
const RUNTIME_ENTRIES = [
  "chrome-sandbox",
  "chrome_crashpad_handler",
  "chrome_100_percent.pak",
  "chrome_200_percent.pak",
  "icudtl.dat",
  "libffmpeg.so",
  "libvk_swiftshader.so",
  "libvulkan.so.1",
  "resources.pak",
  "snapshot_blob.bin",
  "v8_context_snapshot.bin",
  "vk_swiftshader_icd.json",
  "locales",
  // Chromium 的第三方许可全文（约 20 MB）：运行时由系统 electron 包分发，
  // 应用目录再带一份等于白占 19.77 MiB 安装体积
  "LICENSES.chromium.html",
];

/**
 * 将 Linux 打包产物转换为 Arch system-wide electron 形态
 *
 * 运行时改为依赖系统 electron 包，应用目录只保留 resources 与原生模块，
 * 避免每个应用都塞一份完整 Chromium 运行时
 * @param appOutDir - electron-builder 产出的应用目录
 * @param executableArgs - electron-builder 配置里的启动参数（替换二进制后需自行透传）
 */
const convertToSystemElectron = async (
  appOutDir: string,
  executableArgs: string[],
): Promise<void> => {
  const asar = join(appOutDir, "resources/app.asar");
  if (!(await stat(asar)).isFile()) throw new Error(`[AfterPack] 缺少应用入口: ${asar}`);

  // 通过 /usr/bin 下的软链接启动时，也要从真实安装目录加载资源
  const launcher = buildLinuxLauncher(
    SYSTEM_ELECTRON,
    executableArgs,
    '"$app_dir/resources/app.asar"',
  );
  const launcherPath = join(appOutDir, "SPlayer-Next");
  await writeFile(launcherPath, launcher, "utf8");
  await chmod(launcherPath, 0o755);
  await symlink(SYSTEM_ELECTRON, join(appOutDir, "electron"));

  for (const entry of RUNTIME_ENTRIES) {
    await rm(join(appOutDir, entry), { recursive: true, force: true });
  }

  console.log(`[AfterPack] 已转换为 system-wide electron 形态: ${appOutDir}`);
};

const trimBetterSqlite3 = async (resourceDir: string, context: AfterPackContext) => {
  const dir = join(resourceDir, "app.asar.unpacked/node_modules/better-sqlite3/");
  const allPlatform = ["win32", "darwin", "linux", "linuxmusl"];
  const allArch = ["x64", "arm64"];
  const keepPlatform = new Set<string>([context.electronPlatformName]); // 暂时不考虑 linuxmusl
  const keepArch = new Set<string>();

  switch (context.arch) {
    case Arch.x64:
      keepArch.add("x64");
      break;
    case Arch.arm64:
      keepArch.add("arm64");
      break;
    case Arch.universal:
      keepArch.add("x64");
      keepArch.add("arm64");
      break;
    default:
      printCleanupWarningOnce();
      console.error("[AfterPack] 未知架构: " + context.arch);
      return;
  }

  const deletePromises: Promise<void>[] = [];
  for (const platform of allPlatform) {
    for (const arch of allArch) {
      if (keepPlatform.has(platform) && keepArch.has(arch)) continue;
      const fileName = `${platform}-${arch}`;
      deletePromises.push(
        tryRm(join(dir, "prebuilds", `${fileName}.node`), { force: true }),
        tryRm(join(dir, "lib", `${fileName}.js`), { force: true }),
      );
    }
  }

  await Promise.all(deletePromises);
};

const trimFontListLibs = async (resourceDir: string, context: AfterPackContext) => {
  const dir = join(resourceDir, "app.asar.unpacked/node_modules/font-list/libs/");
  const allPlatform = ["win32", "darwin", "linux"];
  const keepPlatform = new Set<string>([context.electronPlatformName]);

  const deletePromises: Promise<void>[] = [];
  for (const platform of allPlatform) {
    if (keepPlatform.has(platform)) continue;
    deletePromises.push(tryRm(join(dir, platform), { recursive: true, force: true }));
  }

  await Promise.all(deletePromises);
};

export default afterPack;
