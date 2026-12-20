import type { SComboboxOption } from "@/components/ui/SCombobox.vue";
import type { SystemFontFamily } from "@shared/types/systemFonts";
import {
  bundledFamilies,
  LYRIC_YAHEI,
  LYRIC_YAHEI_BOLD,
  LYRIC_KOREAN,
  LYRIC_KOREAN_BOLD,
  LYRIC_KOREAN_BLACK,
} from "@/utils/lyric/bundledFont";
import type { BundledFontKey } from "@shared/types/bundledFonts";

interface Family extends SystemFontFamily {
  label?: string;
}

const weightNames: Record<number, string> = {
  100: "Thin",
  200: "Extra Light",
  300: "Light",
  350: "Demi Light",
  380: "Book",
  400: "Regular",
  500: "Medium",
  600: "Semi Bold",
  700: "Bold",
  800: "Extra Bold",
  900: "Black",
  1000: "Extra Black",
};

/**
 * 将同一内置字体的不同字重合为一个可展开的字体族
 * @param labels - 本地化的内置字体名
 * @returns 当前可用的内置字体
 */
export const bundledFontChoices = (
  labels: Record<BundledFontKey | "koreanFamily", string>,
): Family[] => {
  const { regular, bold, korean, koreanBold, latin } = bundledFamilies;
  const families: Family[] = [];
  if (regular) {
    families.push({ family: regular, label: labels.regular, weights: bold ? [400, 700] : [400] });
  } else if (bold) {
    families.push({ family: bold, label: labels.bold, weights: [700] });
  }
  if (korean && koreanBold) {
    families.push({ family: LYRIC_KOREAN, label: labels.koreanFamily, weights: [700, 900] });
  } else if (korean) {
    families.push({ family: korean, label: labels.korean, weights: [900] });
  } else if (koreanBold) {
    families.push({ family: koreanBold, label: labels.koreanBold, weights: [700] });
  }
  if (latin) families.push({ family: latin, label: labels.latin, weights: [900] });
  return families;
};

/**
 * 构造字体族和字重选项，组合键仅在选择器内部使用
 * @param families - 可用字体族
 * @param automatic - 继承当前字重的选项名称
 * @returns 下拉树和选中值对应的字体、字重
 */
export const createFontChoices = (families: Family[], automatic: string) => {
  const choices = new Map<string, { family: string; weight?: number }>();
  const options = families.map(({ family, label = family, weights }): SComboboxOption => {
    const style = { fontFamily: JSON.stringify(family) };
    if (weights.length < 2) {
      const weight = weights[0];
      choices.set(family, { family, weight });
      const name = weightNames[weight] ?? String(weight);
      const suffix = weight && label === family && !label.endsWith(name) ? ` · ${name}` : "";
      return { value: family, label: label + suffix, style: { ...style, fontWeight: weight } };
    }
    choices.set(family, { family });
    const children: SComboboxOption[] = [{ value: family, label, shortLabel: automatic, style }];
    for (const weight of weights) {
      const name = weightNames[weight];
      const shortLabel = name ? `${name} (${weight})` : String(weight);
      const value = JSON.stringify([family, weight]);
      choices.set(value, { family, weight });
      children.push({
        value,
        label: `${label} · ${shortLabel}`,
        shortLabel,
        style: { ...style, fontWeight: weight },
      });
    }
    return { value: JSON.stringify([family]), label, style, children };
  });
  return { options, choices };
};

type ChoiceIndex = ReturnType<typeof createFontChoices>["choices"];

/**
 * 将保存的 CSS 字体栈还原成选择器标签，兼容独立注册的内置字重
 * @param chain - 保存的字体栈
 * @param weight - 当前区域的实际字重
 * @param choices - 当前选择器可用的选项
 * @returns 已选项的值
 */
export const selectedFontValues = (
  chain: string,
  weight: number | undefined,
  choices: ChoiceIndex,
): string[] =>
  chain
    .split(",")
    .map((f) => f.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean)
    .map((family) => {
      let value = JSON.stringify([family, weight]);
      if (family === LYRIC_YAHEI_BOLD) value = JSON.stringify([LYRIC_YAHEI, 700]);
      if (family === LYRIC_KOREAN_BOLD) value = JSON.stringify([LYRIC_KOREAN, 700]);
      if (family === LYRIC_KOREAN_BLACK) value = JSON.stringify([LYRIC_KOREAN, 900]);
      return choices.has(value) ? value : family;
    });

/**
 * 同一字体族切换字重时原位替换，保留备用字体顺序
 * @param previous - 原先的已选值
 * @param next - 本次选择后的值
 * @param weight - 该行当前字重
 * @param choices - 当前选择器可用的选项
 * @returns CSS 字体栈和这行文字共用的字重
 */
export const updateFontSelection = (
  previous: string[],
  next: string[],
  weight: number | undefined,
  choices: ChoiceIndex,
) => {
  const added = next.find((value) => !previous.includes(value));
  const choice = added === undefined ? undefined : choices.get(added);
  const families = new Set(next.map((value) => choices.get(value)?.family ?? value));
  const chain = Array.from(families, (family) =>
    /[\s,]/.test(family) ? JSON.stringify(family) : family,
  ).join(", ");
  // 追加单字重或跟随字重的备用字体时，不覆盖已选主字体的字重
  const isFallback =
    choice &&
    added === choice.family &&
    families.size > 1 &&
    !previous.some((value) => choices.get(value)?.family === choice.family);
  const nextWeight = choice && !isFallback ? choice.weight : weight;
  return { chain, weight: chain ? nextWeight : undefined };
};
