import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  BUNDLED_FONT_FILES,
  type BundledFontKey,
  type BundledFontUrls,
} from "../../shared/types/bundledFonts";

/**
 * 按文件定位桌面端内置字体，兼容旧版 Linux 的本地微软雅黑文件名
 * @param appDir - 开发时的项目根目录或打包后的 app.asar 路径
 * @param pageProtocol - 开发服务器使用项目路径，打包后的页面使用文件地址
 * @param dataHome - Linux 用户的 XDG 数据目录
 * @returns 当前窗口可访问的字体地址，没有字体时沿用系统设置
 */
export const getLyricFonts = (
  appDir: string,
  pageProtocol: string,
  dataHome = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
): BundledFontUrls | undefined => {
  const root = basename(appDir) === "app.asar" ? dirname(appDir) : join(appDir, "resources");
  const dirs = [join(root, "lyric-fonts")];
  if (process.platform === "linux" && pageProtocol === "file:") {
    dirs.push(join(dataHome, "SPlayer-Next", "lyric-fonts"));
  }

  const fonts: BundledFontUrls = {};
  for (const key of Object.keys(BUNDLED_FONT_FILES) as BundledFontKey[]) {
    const names: string[] = [BUNDLED_FONT_FILES[key]];
    if (key === "regular") names.push("msyh.ttf", "msyh.ttc");
    if (key === "bold") names.push("msyhbd.ttf", "msyhbd.ttc");
    for (const dir of dirs) {
      const file = names.find((name) => existsSync(join(dir, name)));
      if (!file) continue;
      fonts[key] =
        pageProtocol === "file:"
          ? pathToFileURL(join(dir, file)).href
          : "/resources/lyric-fonts/" + encodeURIComponent(file);
      break;
    }
  }
  return Object.keys(fonts).length ? fonts : undefined;
};
