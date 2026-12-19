import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { getLyricFonts } from "./lyricFonts";

test(
  "Linux 歌词字体兼容开发目录和带空格的打包路径",
  { skip: process.platform !== "linux" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "歌词 字体 #"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const asar = join(root, "resources", "app.asar");
    const dir = join(root, "resources", "lyric-fonts");
    await mkdir(dir, { recursive: true });
    assert.equal(getLyricFonts(asar, "file:"), undefined);

    const bold = join(dir, "msyhbd.ttc");
    await writeFile(bold, "");
    assert.equal(getLyricFonts(asar, "file:"), undefined);
    await writeFile(join(dir, "msyh.ttc"), "");
    assert.equal(getLyricFonts(root, "http:")?.regular, "/resources/lyric-fonts/msyh.ttc");
    const regular = join(dir, "msyh.ttf");
    await writeFile(regular, "");
    assert.deepEqual(getLyricFonts(asar, "file:"), {
      regular: pathToFileURL(regular).href,
      bold: pathToFileURL(bold).href,
    });
  },
);
