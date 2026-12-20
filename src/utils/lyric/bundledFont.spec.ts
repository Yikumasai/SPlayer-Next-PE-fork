import { afterEach, expect, it, vi } from "vitest";
import type { BundledFontUrls } from "@shared/types/bundledFonts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/**
 * 模拟预加载脚本向当前窗口提供的字体
 * @param lyricFonts - 当前窗口可用的字体地址
 * @returns 字体解析模块和字体注册记录
 */
const setup = async (lyricFonts?: BundledFontUrls) => {
  const add = vi.fn();
  const face = vi.fn();
  vi.stubGlobal("api", { system: { lyricFonts } });
  vi.stubGlobal("document", { fonts: { add } });
  vi.stubGlobal("FontFace", face);
  return { ...(await import("./bundledFont")), add, face };
};

it("普通构建不改变歌词继承规则", async () => {
  const { add, playerLyricFontFamily, lyricFontFamily } = await setup();
  expect(add).not.toHaveBeenCalled();
  expect(playerLyricFontFamily()).toBeUndefined();
  expect(lyricFontFamily()).toBeUndefined();
  expect(lyricFontFamily("微软雅黑")).toBe("微软雅黑");
});

it("仅有常规体时保留手动选择及字体顺序", async () => {
  const regular = "file:///test/msyh.ttf";
  const { add, face, LYRIC_YAHEI, lyricFontFamily, playerLyricFontFamily } = await setup({
    regular,
  });
  expect(face).toHaveBeenCalledWith(LYRIC_YAHEI, `url("${regular}")`, {
    weight: "400",
    display: "swap",
  });
  expect(add).toHaveBeenCalledTimes(1);
  expect(lyricFontFamily()).toContain(LYRIC_YAHEI);
  expect(playerLyricFontFamily()).toBe(lyricFontFamily());
  expect(playerLyricFontFamily("", "Custom UI")).toBeUndefined();
  expect(lyricFontFamily("Custom")).toBe("Custom");
  expect(lyricFontFamily('Arial, "Microsoft YaHei", serif')).toBe(`Arial, "${LYRIC_YAHEI}", serif`);
  expect(lyricFontFamily("微软雅黑")).toBe(`"${LYRIC_YAHEI}"`);
});

it("播放页及海报默认选用独立粗体，手选字体和外部窗口保留原设置", async () => {
  const regular = "file:///test/msyh.ttf";
  const bold = "file:///test/msyhbd.ttf";
  const {
    face,
    LYRIC_YAHEI,
    LYRIC_YAHEI_BOLD,
    lyricFontFamily,
    playerLyricFontFamily,
    lyricFontOverride,
  } = await setup({ regular, bold });
  for (const family of [LYRIC_YAHEI, LYRIC_YAHEI_BOLD]) {
    expect(face).toHaveBeenCalledWith(family, `url("${bold}")`, {
      weight: "700",
      display: "swap",
    });
  }
  expect(playerLyricFontFamily("", "Custom UI")).toBe(`"${LYRIC_YAHEI_BOLD}", sans-serif`);
  expect(playerLyricFontFamily("Manual")).toBe("Manual");
  expect(playerLyricFontFamily("微软雅黑")).toBe(`"${LYRIC_YAHEI}"`);
  expect(lyricFontOverride('Arial, "微软雅黑粗体", serif')).toBe(
    `Arial, "${LYRIC_YAHEI_BOLD}", serif`,
  );
  expect(lyricFontFamily()).toBe(`"${LYRIC_YAHEI}", sans-serif`);
});

it("只有粗体时也可供主歌词使用", async () => {
  const { add, LYRIC_YAHEI_BOLD, playerLyricFontFamily, lyricFontFamily } = await setup({
    bold: "file:///test/msyhbd.ttf",
  });
  expect(add).toHaveBeenCalledTimes(1);
  expect(playerLyricFontFamily()).toContain(LYRIC_YAHEI_BOLD);
  expect(playerLyricFontFamily("Microsoft YaHei Bold")).toBe(`"${LYRIC_YAHEI_BOLD}"`);
  expect(lyricFontFamily()).toBeUndefined();
});

it("全局使用微软雅黑常规体，混合歌词按拉丁、韩文和中文分别匹配字形", async () => {
  const urls = {
    regular: "file:///test/regular.ttf",
    bold: "file:///test/bold.ttf",
    korean: "file:///test/AppleSDGothicNeo-Black.ttf",
    koreanBold: "file:///test/AppleSDGothicNeo-Bold.ttf",
    latin: "file:///test/en.ttf",
  };
  const { face, globalFontFamily, playerLyricFontFamily, lyricFontOverride, bundledFamilies } =
    await setup(urls);
  const { regular, bold, korean, koreanBold, latin } = bundledFamilies;
  expect(globalFontFamily()).toBe(`"${regular}"`);
  expect(globalFontFamily("Custom UI")).toBe("Custom UI");
  expect(globalFontFamily("Microsoft YaHei")).toBe(`"${regular}"`);
  expect(playerLyricFontFamily()).toBe(`"${latin}", "${korean}", "${bold}", sans-serif`);
  expect(playerLyricFontFamily("Manual")).toBe("Manual");
  expect(face).toHaveBeenCalledWith(
    korean,
    `url("${urls.korean}")`,
    expect.objectContaining({
      weight: "900",
      unicodeRange: expect.stringContaining("U+AC00-D7A3"),
    }),
  );
  expect(face).toHaveBeenCalledWith(
    koreanBold,
    `url("${urls.koreanBold}")`,
    expect.objectContaining({
      weight: "700",
      unicodeRange: expect.stringContaining("U+AC00-D7A3"),
    }),
  );
  expect(face).toHaveBeenCalledWith(
    latin,
    `url("${urls.latin}")`,
    expect.objectContaining({
      weight: "900",
      unicodeRange: expect.stringContaining("U+0020-007E"),
    }),
  );
  expect(lyricFontOverride("AppleSDGothicNeoH00")).toBe(`"${korean}"`);
  expect(lyricFontOverride("AppleSDGothicNeo-Black")).toBe(`"${korean}"`);
  expect(lyricFontOverride("AppleSDGothicNeoB00")).toBe(`"${koreanBold}"`);
  expect(lyricFontOverride("Apple SD Gothic Neo")).toBe(`"${korean}"`);
  expect(lyricFontOverride("BlinkMacSystemFont")).toBe(`"${latin}"`);
  expect(
    lyricFontOverride('"Apple SD Gothic Neo Bold", "BlinkMacSystemFont Black", sans-serif'),
  ).toBe(`"${koreanBold}", "${latin}", sans-serif`);
});
