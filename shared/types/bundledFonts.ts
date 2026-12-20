/** 桌面打包和预加载共用的字体文件名 */
export const BUNDLED_FONT_FILES = {
  regular: "微软雅黑.ttf",
  bold: "微软雅黑粗体.ttf",
  korean: "AppleSDGothicNeo-Black.ttf",
  koreanBold: "AppleSDGothicNeo-Bold.ttf",
  latin: "blinkmacsystemfont-black.ttf",
} as const;

export type BundledFontKey = keyof typeof BUNDLED_FONT_FILES;
export type BundledFontUrls = Partial<Record<BundledFontKey, string>>;
