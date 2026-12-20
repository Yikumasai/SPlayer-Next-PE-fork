import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { getLyricFonts } from "./lyricFonts";
import { BUNDLED_FONT_FILES, type BundledFontKey } from "../../shared/types/bundledFonts";

test("内置字体不依赖用户目录，在开发和桌面安装包中均可读取", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "内置 字体 #"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "resources", "lyric-fonts");
  await mkdir(dir, { recursive: true });
  for (const file of Object.values(BUNDLED_FONT_FILES)) await writeFile(join(dir, file), "");
  await writeFile(join(dir, "msyh.ttf"), "");

  const packaged = getLyricFonts(join(root, "resources", "app.asar"), "file:", root);
  const dev = getLyricFonts(root, "http:", root);
  assert.ok(packaged?.korean?.endsWith("/AppleSDGothicNeo-Black.ttf"));
  assert.ok(packaged?.koreanBold?.endsWith("/AppleSDGothicNeo-Bold.ttf"));
  for (const key of Object.keys(BUNDLED_FONT_FILES) as BundledFontKey[]) {
    const file = BUNDLED_FONT_FILES[key];
    assert.equal(packaged?.[key], pathToFileURL(join(dir, file)).href);
    assert.equal(dev?.[key], "/resources/lyric-fonts/" + encodeURIComponent(file));
  }
});

test(
  "Linux 歌词字体兼容开发目录和带空格的打包路径",
  { skip: process.platform !== "linux" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "歌词 字体 #"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const asar = join(root, "resources", "app.asar");
    const dir = join(root, "resources", "lyric-fonts");
    await mkdir(dir, { recursive: true });
    assert.equal(getLyricFonts(asar, "file:", root), undefined);

    const bold = join(dir, "msyhbd.ttc");
    await writeFile(bold, "");
    assert.equal(getLyricFonts(asar, "file:", root)?.bold, pathToFileURL(bold).href);
    await writeFile(join(dir, "msyh.ttc"), "");
    assert.equal(getLyricFonts(root, "http:", root)?.regular, "/resources/lyric-fonts/msyh.ttc");
    const regular = join(dir, "msyh.ttf");
    await writeFile(regular, "");
    assert.deepEqual(getLyricFonts(asar, "file:", root), {
      regular: pathToFileURL(regular).href,
      bold: pathToFileURL(bold).href,
    });
  },
);

test(
  "AppImage 可单独加载用户粗体，包内同字重优先，开发服务器不读取用户字体",
  { skip: process.platform !== "linux" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "AppImage 字体 #"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const asar = join(root, "resources", "app.asar");
    const userDir = join(root, "SPlayer-Next", "lyric-fonts");
    const userBold = join(userDir, "msyhbd.ttf");
    await mkdir(userDir, { recursive: true });
    await writeFile(userBold, "");
    assert.deepEqual(getLyricFonts(asar, "file:", root), {
      bold: pathToFileURL(userBold).href,
    });
    assert.equal(getLyricFonts(root, "http:", root), undefined);

    const bundledDir = join(root, "resources", "lyric-fonts");
    const bundledBold = join(bundledDir, "msyhbd.ttc");
    const userRegular = join(userDir, "msyh.ttf");
    await mkdir(bundledDir, { recursive: true });
    await writeFile(userRegular, "");
    await writeFile(bundledBold, "");
    assert.deepEqual(getLyricFonts(asar, "file:", root), {
      regular: pathToFileURL(userRegular).href,
      bold: pathToFileURL(bundledBold).href,
    });
  },
);
