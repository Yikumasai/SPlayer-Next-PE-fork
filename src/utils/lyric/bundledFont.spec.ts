import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/**
 * 模拟预加载脚本向当前窗口提供的字体
 * @param lyricFonts - 可用的常规体和粗体地址
 * @returns 字体解析模块和字体注册记录
 */
const setup = async (lyricFonts?: { regular?: string; bold?: string }) => {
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
  expect(lyricFontFamily("Custom", "Global")).toBe("Custom");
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
