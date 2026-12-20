import type { BundledFontKey } from "@shared/types/bundledFonts";

/** 独立族名避免和系统字体重名，沿用已保存的微软雅黑选项 */
export const LYRIC_YAHEI = "SPlayer YaHei";
export const LYRIC_YAHEI_BOLD = "SPlayer YaHei Bold";
export const LYRIC_KOREAN = "SPlayer Apple SD Gothic Neo";
export const LYRIC_KOREAN_BOLD = "SPlayer Apple SD Gothic Neo Bold";
export const LYRIC_KOREAN_BLACK = "SPlayer Apple SD Gothic Neo Black";
export const LYRIC_LATIN = "SPlayer BlinkMacSystemFont Black";

const fonts = globalThis.window?.api?.system?.lyricFonts;
export const bundledFamilies = {
  regular: fonts?.regular && LYRIC_YAHEI,
  bold: fonts?.bold && LYRIC_YAHEI_BOLD,
  korean: fonts?.korean && LYRIC_KOREAN_BLACK,
  koreanBold: fonts?.koreanBold && LYRIC_KOREAN_BOLD,
  latin: fonts?.latin && LYRIC_LATIN,
} satisfies Record<BundledFontKey, string | undefined>;

if (fonts) {
  const hangul = "U+1100-11FF, U+3130-318F, U+A960-A97F, U+AC00-D7A3, U+D7B0-D7FF, U+FFA0-FFDC";
  // 限制韩文、拉丁文覆盖范围，避免混合行中的汉字和其他字母被整行替换
  const faces: [string, string | undefined, FontFaceDescriptors][] = [
    [LYRIC_YAHEI, fonts.regular, { weight: "400" }],
    [LYRIC_YAHEI, fonts.regular && fonts.bold, { weight: "700" }],
    [LYRIC_YAHEI_BOLD, fonts.bold, { weight: "700" }],
    // 默认字体独立注册，主歌词的 700 字重不会把韩文默认值切回 Bold
    [LYRIC_KOREAN_BLACK, fonts.korean, { weight: "900", unicodeRange: hangul }],
    [LYRIC_KOREAN_BOLD, fonts.koreanBold, { weight: "700", unicodeRange: hangul }],
    [LYRIC_KOREAN, fonts.korean, { weight: "900", unicodeRange: hangul }],
    [LYRIC_KOREAN, fonts.koreanBold, { weight: "700", unicodeRange: hangul }],
    [
      LYRIC_LATIN,
      fonts.latin,
      {
        weight: "900",
        unicodeRange: "U+0020-007E, U+00A0-024F, U+1E00-1EFF",
      },
    ],
  ];
  for (const [family, url, descriptors] of faces) {
    if (url) {
      document.fonts.add(
        new FontFace(family, `url("${url}")`, { display: "swap", ...descriptors }),
      );
    }
  }
}

const aliases = new Map<string, BundledFontKey>([
  ["microsoft yahei", "regular"],
  ["微软雅黑", "regular"],
  ["microsoft yahei bold", "bold"],
  ["微软雅黑粗体", "bold"],
  ["微软雅黑 bold", "bold"],
  ["applesdgothicneoh00", "korean"],
  ["apple sd gothic neo", "korean"],
  ["apple sd gothic neo black", "korean"],
  ["applesdgothicneo-black", "korean"],
  ["applesdgothicneob00", "koreanBold"],
  ["apple sd gothic neo bold", "koreanBold"],
  ["applesdgothicneo-bold", "koreanBold"],
  ["blinkmacsystemfont", "latin"],
  ["blinkmacsystemfont black", "latin"],
  ["blink macsystem font black", "latin"],
  ["blinkmacsystemfont-black", "latin"],
]);

/**
 * 将已保存的系统名称映射到同名内置字体，保留手选顺序和其他字体
 * @param family - 手动指定的字体栈
 * @returns 可用于界面和歌词的字体栈
 */
export const lyricFontOverride = (family = ""): string | undefined => {
  if (!family) return undefined;
  if (!fonts) return family;
  return family.replace(
    /(^|,\s*)["']?([^,"']+?)["']?(?=\s*(?:,|$))/g,
    (original, prefix, name: string) => {
      const key = aliases.get(name.toLowerCase());
      const bundled = key && bundledFamilies[key];
      return bundled ? `${prefix}"${bundled}"` : original;
    },
  );
};

/**
 * 全局字体优先使用手选项，未设置时使用微软雅黑常规体
 * @param family - 外观设置中的全局字体栈
 * @returns 界面和海报共用的字体栈
 */
export const globalFontFamily = (family = ""): string | undefined =>
  lyricFontOverride(family) ?? (bundledFamilies.regular ? `"${LYRIC_YAHEI}"` : undefined);

/**
 * 外部歌词窗口沿用各自的字体选择
 * @param family - 当前窗口指定的字体
 * @returns 歌词字体栈，未提供字体时由父元素继承
 */
export const lyricFontFamily = (family = ""): string | undefined => {
  if (family) return lyricFontOverride(family);
  return bundledFamilies.regular ? `"${LYRIC_YAHEI}", sans-serif` : undefined;
};

const defaultLyrics = [
  bundledFamilies.latin,
  bundledFamilies.korean ?? bundledFamilies.koreanBold,
  bundledFamilies.bold,
]
  .filter(Boolean)
  .map((family) => `"${family}"`);

/**
 * 播放页和海报按字符选用内置字形，兼容未标注语言的翻译和逐字歌词
 * @param family - 手选的歌词字体栈
 * @param global - 未提供粗体时使用的全局字体
 * @returns 主歌词字体栈
 */
export const playerLyricFontFamily = (family = "", global = ""): string | undefined => {
  if (family) return lyricFontOverride(family);
  if (!defaultLyrics.length) return global ? undefined : lyricFontFamily();
  const fallback = bundledFamilies.bold ? undefined : globalFontFamily(global);
  return [...defaultLyrics, fallback, "sans-serif"].filter(Boolean).join(", ");
};
