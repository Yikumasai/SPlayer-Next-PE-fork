import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("普通构建不改变歌词继承规则", async () => {
  vi.stubGlobal("api", { system: {} });
  const { hasBundledYaHei, lyricFontFamily } = await import("./bundledFont");
  expect(hasBundledYaHei).toBe(false);
  expect(lyricFontFamily()).toBeUndefined();
  expect(lyricFontFamily("微软雅黑")).toBe("微软雅黑");
});

it("仅注册随包提供的字重，保留手动选择及字体顺序", async () => {
  const regular = "file:///test/msyh.ttf";
  const add = vi.fn();
  vi.stubGlobal("api", { system: { lyricFonts: { regular } } });
  vi.stubGlobal("document", { fonts: { add } });
  const constructor = vi.fn();
  vi.stubGlobal("FontFace", constructor);
  const { LYRIC_YAHEI, lyricFontFamily } = await import("./bundledFont");
  expect(constructor).toHaveBeenCalledWith(LYRIC_YAHEI, `url("${regular}")`, {
    weight: "400",
    display: "swap",
  });
  expect(add).toHaveBeenCalledTimes(1);
  expect(lyricFontFamily()).toContain(LYRIC_YAHEI);
  expect(lyricFontFamily("", "Custom UI")).toBeUndefined();
  expect(lyricFontFamily("Custom", "Global")).toBe("Custom");
  expect(lyricFontFamily('Arial, "Microsoft YaHei", serif')).toBe(`Arial, "${LYRIC_YAHEI}", serif`);
  expect(lyricFontFamily("微软雅黑")).toBe(`"${LYRIC_YAHEI}"`);
});
