import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSystemFonts } from "./systemFonts";

test("同族常规、粗体和重复的斜体样式保留两个字重", () => {
  const text = "Microsoft YaHei\t200\nMicrosoft YaHei\t80\nMicrosoft YaHei\t200\n";
  assert.deepEqual(parseSystemFonts(text, true), [
    { family: "Microsoft YaHei", weights: [400, 700] },
  ]);
});

test("Fontconfig 非线性刻度映射到 CSS 数值，零值为极细字重", () => {
  const text = [0, 40, 50, 55, 75, 80, 100, 180, 190, 200, 205, 210, 215]
    .map((weight) => `思源黑体\t${weight}`)
    .join("\n");
  assert.deepEqual(
    parseSystemFonts(text, true)[0].weights,
    [100, 200, 300, 350, 380, 400, 500, 600, 650, 700, 800, 900, 1000],
  );
});

test("可变字体按范围生成字重，包含两端和命名实例", () => {
  const text = "Variant\t[20 200]\nVariant\t80\nVariant\t92.1212\n";
  assert.deepEqual(parseSystemFonts(text, true), [
    { family: "Variant", weights: [150, 200, 300, 400, 461, 500, 600, 700] },
  ]);
});

test("非 Linux 的字重直接使用 CSS 数值，缺少数据时保留族名", () => {
  const text = " A B \t700\r\nA B\t400\r\nSingle\t900\r\nUnknown\t\nUnknown\n\t500\n";
  assert.deepEqual(parseSystemFonts(text, false), [
    { family: "A B", weights: [400, 700] },
    { family: "Single", weights: [900] },
    { family: "Unknown", weights: [] },
  ]);
});
