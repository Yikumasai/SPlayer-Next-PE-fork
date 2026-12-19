/** 独立的字体族名，避免覆盖应用界面字体栈中的系统微软雅黑 */
export const LYRIC_YAHEI = "SPlayer YaHei";
const fonts = globalThis.window?.api?.system?.lyricFonts;
export const hasBundledYaHei = !!fonts?.regular;

if (fonts?.regular) {
  // 注册时只提供地址，实际排版用到相应字重时再读取字体
  for (const [weight, url] of [
    ["400", fonts.regular],
    ["700", fonts.bold],
  ] as const) {
    if (url) {
      document.fonts.add(new FontFace(LYRIC_YAHEI, `url("${url}")`, { weight, display: "swap" }));
    }
  }
}

/**
 * 兼容已保存的中英文字体名称，空值仍跟随上层字体
 * @param family - 手动指定的字体栈
 * @returns 含内置字体别名的字体栈
 */
export const lyricFontOverride = (family = ""): string | undefined => {
  if (!family) return undefined;
  if (!hasBundledYaHei) return family;
  return family.replace(
    /(^|,\s*)["']?(?:Microsoft YaHei|微软雅黑)["']?(?=\s*(?:,|$))/gi,
    `$1"${LYRIC_YAHEI}"`,
  );
};

/**
 * 优先使用手选歌词字体，其次跟随自定义全局字体
 * @param family - 当前歌词区域指定的字体
 * @param global - 主窗口的自定义全局字体
 * @returns 歌词字体栈，未指定时由父元素继承
 */
export const lyricFontFamily = (family = "", global = ""): string | undefined => {
  if (family) return lyricFontOverride(family);
  if (!hasBundledYaHei) return undefined;
  if (global) {
    const resolved = lyricFontOverride(global);
    return resolved === global ? undefined : resolved;
  }
  return `"${LYRIC_YAHEI}", sans-serif`;
};
