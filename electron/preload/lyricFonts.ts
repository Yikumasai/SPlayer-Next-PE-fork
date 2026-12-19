import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * 按字重查找 Linux 歌词字体，打包版缺少的字重可从用户目录补齐
 * @param appDir - 开发时的项目根目录或打包后的 app.asar 路径
 * @param pageProtocol - 当前页面协议，开发服务器通过项目路径提供字体
 * @param dataHome - 当前用户的 XDG 数据目录
 * @returns 当前窗口可访问的字体地址，无可用字体时沿用系统设置
 */
export const getLyricFonts = (
  appDir: string,
  pageProtocol: string,
  dataHome = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
) => {
  if (process.platform !== "linux") return;
  const root = basename(appDir) === "app.asar" ? dirname(appDir) : join(appDir, "resources");
  const dirs = [join(root, "lyric-fonts")];
  if (pageProtocol === "file:") dirs.push(join(dataHome, "SPlayer-Next", "lyric-fonts"));
  const [regular, bold] = ["msyh", "msyhbd"].map((name) => {
    for (const dir of dirs) {
      for (const ext of ["ttf", "ttc"]) {
        const filename = name + "." + ext;
        const path = join(dir, filename);
        if (!existsSync(path)) continue;
        return pageProtocol === "file:"
          ? pathToFileURL(path).href
          : "/resources/lyric-fonts/" + filename;
      }
    }
    return undefined;
  });
  return regular || bold ? { regular, bold } : undefined;
};
