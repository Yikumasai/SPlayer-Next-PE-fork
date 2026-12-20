import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getFonts } from "font-list";
import type { SystemFontFamily } from "@shared/types/systemFonts";

const run = promisify(execFile);

// Fontconfig 使用非线性标尺，与 FcWeightToOpenTypeDouble 的转折点保持一致
const fontconfigWeights = [
  [0, 100],
  [40, 200],
  [50, 300],
  [55, 350],
  [75, 380],
  [80, 400],
  [100, 500],
  [180, 600],
  [200, 700],
  [205, 800],
  [210, 900],
  [215, 1000],
] as const;

/**
 * 将 Fontconfig 字重换算为 CSS 字重，保留可变字体的中间值
 * @param value - Fontconfig 的数字字重
 * @returns 最接近的整数字重
 */
const toCssWeight = (value: number): number => {
  for (let i = 1; i < fontconfigWeights.length; i++) {
    const [end, high] = fontconfigWeights[i];
    if (value > end) continue;
    const [start, low] = fontconfigWeights[i - 1];
    return Math.round(low + ((value - start) * (high - low)) / (end - start));
  }
  return 1000;
};

// 只传入固定脚本，字体名称和字重通过标准输出返回
const windowsFonts = `
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName PresentationCore
$zh = [Windows.Markup.XmlLanguage]::GetLanguage('zh-cn')
foreach ($family in [Windows.Media.Fonts]::SystemFontFamilies) {
  $name = $family.FamilyNames[$zh]
  if (!$name) { $name = $family.Source }
  foreach ($face in $family.GetTypefaces()) {
    $name + [char]9 + $face.Weight.ToOpenTypeWeight()
  }
}
`;

// AppKit 的成员字重使用 0 到 15 的整数标尺，5 为常规，9 为粗体
const macFonts = `
ObjC.import("AppKit")
const manager = $.NSFontManager.sharedFontManager
const weights = [100,100,100,200,300,400,500,600,600,700,800,800,900,900,900,1000]
const rows = []
ObjC.deepUnwrap(manager.availableFontFamilies).forEach(function (family) {
  const members = ObjC.deepUnwrap(manager.availableMembersOfFontFamily(family)) || []
  members.forEach(function (face) {
    rows.push(family + "\\t" + weights[face[2]])
  })
})
rows.join("\\n")
`;

/**
 * 按字体族合并样式，保留同族内的不同字重
 * @param text - 每行以制表符分隔的字体族名和字重
 * @param fontconfig - 是否使用 Fontconfig 字重刻度和区间
 * @returns 每个字体族及其从细到粗的可选字重
 */
export const parseSystemFonts = (text: string, fontconfig: boolean): SystemFontFamily[] => {
  const families = new Map<string, Set<number>>();
  for (const line of text.split(/\r?\n/)) {
    const [name, raw] = line.split("\t");
    const family = name.trim();
    if (!family) continue;
    const weights = families.get(family) ?? new Set<number>();
    families.set(family, weights);
    if (!raw?.trim()) continue;
    const range = fontconfig && /^\[(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\]$/.exec(raw);
    if (range) {
      const min = toCssWeight(Number(range[1]));
      const max = toCssWeight(Number(range[2]));
      weights.add(min).add(max);
      for (let w = Math.ceil(min / 100) * 100; w <= max; w += 100) weights.add(w);
    } else {
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0) continue;
      const weight = fontconfig ? toCssWeight(value) : value;
      if (weight >= 1 && weight <= 1000) weights.add(weight);
    }
  }
  return Array.from(families, ([family, weights]) => ({
    family,
    weights: [...weights].sort((a, b) => a - b),
  }));
};

/**
 * 从平台字体服务读取每个字体族的可用字重，缺少系统工具时退回原有字体族列表
 * @returns 已安装的字体族及可用字重
 */
export const listSystemFonts = async (): Promise<SystemFontFamily[]> => {
  const options = { windowsHide: true, maxBuffer: 10 * 1024 * 1024 };
  try {
    let text = "";
    if (process.platform === "linux") {
      text = (await run("fc-list", ["-f", "%{family[0]}\t%{weight}\n"], options)).stdout;
    } else if (process.platform === "win32") {
      text = (
        await run(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", windowsFonts],
          options,
        )
      ).stdout;
    } else if (process.platform === "darwin") {
      text = (await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", macFonts], options))
        .stdout;
    }
    const fonts = parseSystemFonts(text, process.platform === "linux");
    if (fonts.length) return fonts;
  } catch {
    // 部分系统禁用脚本或仅提供 fc-list2，此时沿用原有枚举方式
  }
  const names = await getFonts({ disableQuoting: true });
  return parseSystemFonts(names.join("\n"), false);
};
