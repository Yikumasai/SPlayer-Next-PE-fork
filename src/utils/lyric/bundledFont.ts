/** 独立的字体族名，避免覆盖应用界面字体栈中的系统微软雅黑 */
export const LYRIC_YAHEI = "SPlayer YaHei";
export const LYRIC_YAHEI_BOLD = "SPlayer YaHei Bold";
const fonts = globalThis.window?.api?.system?.lyricFonts;
export const hasBundledYaHei = !!fonts?.regular;
export const hasBundledYaHeiBold = !!fonts?.bold;

if (fonts) {
  // 粗体独立命名，让字号和字重不同的歌词行、海报也能选中同一份粗体
  for (const [family, weight, url] of [
    [LYRIC_YAHEI, "400", fonts.regular],
    [LYRIC_YAHEI, "700", fonts.regular && fonts.bold],
    [LYRIC_YAHEI_BOLD, "700", fonts.bold],
  ] as const) {
    if (url) {
      document.fonts.add(new FontFace(family, `url("${url}")`, { weight, display: "swap" }));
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
  if (hasBundledYaHeiBold) {
    family = family.replace(
      /(^|,\s*)["']?(?:Microsoft YaHei Bold|微软雅黑粗体)["']?(?=\s*(?:,|$))/gi,
      `$1"${LYRIC_YAHEI_BOLD}"`,
    );
  }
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

/**
 * 播放页及歌词海报默认选用微软雅黑粗体，手选歌词字体优先
 * @param family - 手选的歌词字体栈
 * @param global - 无粗体时沿用的全局字体栈
 * @returns 播放页和海报共用的歌词字体栈
 */
export const playerLyricFontFamily = (family = "", global = ""): string | undefined => {
  if (!family && hasBundledYaHeiBold) return `"${LYRIC_YAHEI_BOLD}", sans-serif`;
  return lyricFontFamily(family, global);
};
