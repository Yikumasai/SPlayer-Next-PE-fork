import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * 从应用目录定位 Linux 歌词字体，兼容系统 Electron 启动的 Arch 包
 * @param appDir - 开发时的项目根目录或打包后的 app.asar 路径
 * @param pageProtocol - 当前页面协议，开发服务器通过项目路径提供字体
 * @returns 当前窗口可访问的字体地址，缺少常规体时沿用系统字体
 */
export const getLyricFonts = (appDir: string, pageProtocol: string) => {
  if (process.platform !== "linux") return;
  const root = basename(appDir) === "app.asar" ? dirname(appDir) : join(appDir, "resources");
  const fonts = ["msyh", "msyhbd"].map((name) => {
    for (const ext of ["ttf", "ttc"]) {
      const filename = name + "." + ext;
      const path = join(root, "lyric-fonts", filename);
      if (!existsSync(path)) continue;
      return pageProtocol === "file:"
        ? pathToFileURL(path).href
        : "/resources/lyric-fonts/" + filename;
    }
    return undefined;
  });
  const [regular, bold] = fonts;
  return regular ? { regular, bold } : undefined;
};
