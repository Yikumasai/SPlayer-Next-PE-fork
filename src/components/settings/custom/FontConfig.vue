<script setup lang="ts">
import {
  bundledFontChoices,
  createFontChoices,
  selectedFontValues,
  updateFontSelection,
} from "./fontChoices";
import { useSettingsStore } from "@/stores/settings";
import { useSystemFonts } from "@/composables/useSystemFonts";
import { bundledFamilies } from "@/utils/lyric/bundledFont";
import IconLucideRotateCcw from "~icons/lucide/rotate-ccw";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const settings = useSettingsStore();
const { families: fonts, loading: loadingFonts, ensureLoaded } = useSystemFonts();

type FontDraftKey =
  | "global"
  | "lyric"
  | "lyricChinese"
  | "lyricJapanese"
  | "lyricKorean"
  | "lyricLatin"
  | "desktopLyric"
  | "dynamicIsland"
  | "taskbarLyric";
type FontGroup = "general" | "appLyric" | "externalLyric";
type FontMode = "select" | "custom";

interface FontDraft {
  global: string;
  lyric: string;
  lyricChinese: string;
  lyricJapanese: string;
  lyricKorean: string;
  lyricLatin: string;
  desktopLyric: string;
  dynamicIsland: string;
  taskbarLyric: string;
}

interface FontTarget {
  key: FontDraftKey;
  label: string;
  defaultLabel: string;
}

interface FontOption {
  value: string;
  label: string;
}

const draftWeights = reactive<Partial<Record<FontDraftKey, number>>>({});
const lyricWindows = ["desktopLyric", "dynamicIsland", "taskbarLyric"] as const;

const open = ref(false);
const mode = ref<FontMode>("select");

const draft = reactive<FontDraft>({
  global: "",
  lyric: "",
  lyricChinese: "",
  lyricJapanese: "",
  lyricKorean: "",
  lyricLatin: "",
  desktopLyric: "",
  dynamicIsland: "",
  taskbarLyric: "",
});

/** 字段定义 */
const TARGET_DEFS: Array<{ key: FontDraftKey; group: FontGroup }> = [
  { key: "global", group: "general" },
  { key: "lyric", group: "appLyric" },
  { key: "lyricChinese", group: "appLyric" },
  { key: "lyricJapanese", group: "appLyric" },
  { key: "lyricKorean", group: "appLyric" },
  { key: "lyricLatin", group: "appLyric" },
  { key: "desktopLyric", group: "externalLyric" },
  { key: "dynamicIsland", group: "externalLyric" },
  { key: "taskbarLyric", group: "externalLyric" },
];

const GROUP_ORDER: FontGroup[] = ["general", "appLyric", "externalLyric"];

const bundledLabels = computed(() => ({
  regular: t("settings.fontConfig.bundledYaHei"),
  bold: t("settings.fontConfig.bundledYaHeiBold"),
  koreanFamily: t("settings.fontConfig.bundledKoreanFamily"),
  korean: t("settings.fontConfig.bundledKorean"),
  koreanBold: t("settings.fontConfig.bundledKoreanBold"),
  latin: t("settings.fontConfig.bundledLatin"),
}));

/** 分组目标 */
const groupedTargets = computed<Array<{ group: FontGroup; items: FontTarget[] }>>(() => {
  /**
   * 根据当前可用的字体展示清空选择后的实际默认值
   * @param key - 字体配置项
   * @returns 配置项名称及默认字体提示
   */
  const buildTarget = (key: FontDraftKey): FontTarget => {
    const name = t(`settings.fontConfig.fields.${key}`);
    let defaultLabel = t("settings.fontConfig.useSystem");
    if (key === "lyric") {
      if (bundledFamilies.bold) defaultLabel = bundledLabels.value.bold;
      else if (bundledFamilies.regular && !draft.global) defaultLabel = bundledLabels.value.regular;
      else defaultLabel = t("settings.fontConfig.useGlobal");
    } else if (key.startsWith("lyric")) {
      defaultLabel = t("settings.fontConfig.useLyric");
      if (!draft.lyric) {
        if (key === "lyricChinese" && bundledFamilies.bold) defaultLabel = bundledLabels.value.bold;
        if (key === "lyricKorean") {
          if (bundledFamilies.korean) defaultLabel = bundledLabels.value.korean;
          else if (bundledFamilies.koreanBold) defaultLabel = bundledLabels.value.koreanBold;
        }
        if (key === "lyricLatin" && bundledFamilies.latin) defaultLabel = bundledLabels.value.latin;
      }
    } else if (bundledFamilies.regular && key !== "taskbarLyric") {
      defaultLabel = bundledLabels.value.regular;
    }
    return { key, label: t("settings.fontConfig.fieldLabel", { name }), defaultLabel };
  };
  return GROUP_ORDER.map((group) => ({
    group,
    items: TARGET_DEFS.filter((d) => d.group === group).map((d) => buildTarget(d.key)),
  })).filter((g) => g.items.length > 0);
});

/** 设置方式选项 */
const modeOptions = computed<FontOption[]>(() => [
  { value: "select", label: t("settings.fontConfig.modeSelect") },
  { value: "custom", label: t("settings.fontConfig.modeCustom") },
]);

/** 外部窗口中的原生任务栏仅读取系统字体 */
const systemFonts = computed(() =>
  createFontChoices(fonts.value, t("settings.fontConfig.autoWeight")),
);
const appFonts = computed(() => {
  const bundled = createFontChoices(
    bundledFontChoices(bundledLabels.value),
    t("settings.fontConfig.autoWeight"),
  );
  return {
    options: [...bundled.options, ...systemFonts.value.options],
    choices: new Map([...bundled.choices, ...systemFonts.value.choices]),
  };
});

/**
 * 根据目标区域获取可选的字体与字重
 * @param key - 字体配置项
 * @returns 当前选择器的选项和索引
 */
const choicesFor = (key: FontDraftKey) =>
  key === "taskbarLyric" ? systemFonts.value : appFonts.value;

/**
 * 读取选中的字体及字重标签
 * @param key - 字体配置项
 * @returns 保持字体栈顺序的选中值
 */
const selectedFonts = (key: FontDraftKey) =>
  selectedFontValues(draft[key], draftWeights[key], choicesFor(key).choices);

/** 打开弹窗时读取最新字体和已保存的字重，取消时不写入设置 */
const syncDraft = (): void => {
  const weights = settings.lyric.languageFontWeights;
  draftWeights.global = settings.appearance.fontWeight;
  draftWeights.lyric = settings.lyric.fontWeight;
  draftWeights.lyricChinese = weights["zh-CN"];
  draftWeights.lyricJapanese = weights.ja;
  draftWeights.lyricKorean = weights.ko;
  draftWeights.lyricLatin = weights["und-Latn"];
  for (const key of lyricWindows) {
    draft[key] = settings.system[key].fontFamily;
    draftWeights[key] = settings.system[key].fontWeight;
  }
  draft.global = settings.appearance.fontFamily;
  draft.lyric = settings.lyric.fontFamily;
  draft.lyricChinese = settings.lyric.fontFamilyChinese;
  draft.lyricJapanese = settings.lyric.fontFamilyJapanese;
  draft.lyricKorean = settings.lyric.fontFamilyKorean;
  draft.lyricLatin = settings.lyric.fontFamilyLatin;
};

/** 打开字体配置 */
watch(open, (value) => {
  if (!value) return;
  syncDraft();
  ensureLoaded();
});

/**
 * 更新当前行的字体栈和选中字重
 * @param key - 字体配置项
 * @param value - 组合框选中的选项
 */
const handleChainChange = (
  key: FontDraftKey,
  value: string | number | (string | number)[],
): void => {
  const chain = Array.isArray(value) ? value : [value];
  const selection = updateFontSelection(
    selectedFonts(key),
    chain.map(String),
    draftWeights[key],
    choicesFor(key).choices,
  );
  draft[key] = selection.chain;
  draftWeights[key] = selection.weight;
};

/**
 * 保存手动输入的字体栈
 * @param key - 字体配置项
 * @param value - 手动输入的字体名称
 */
const handleManualInput = (key: FontDraftKey, value: string): void => {
  draft[key] = value.trim();
  if (!draft[key]) draftWeights[key] = undefined;
};

/**
 * 清空字体选择及附带的字重
 * @param key - 需要重置的配置项
 */
const handleResetField = (key: FontDraftKey): void => {
  draft[key] = "";
  draftWeights[key] = undefined;
};

/** 更新设置方式 */
const updateMode = (value: string | number | boolean): void => {
  mode.value = value === "custom" ? "custom" : "select";
};

/**
 * 保存字重和字体栈，主歌词和外部窗口复用各自原有的字重设置
 * @returns 外部窗口设置保存完成的任务
 */
const handleSave = async (): Promise<void> => {
  settings.appearance.fontFamily = draft.global;
  settings.appearance.fontWeight = draftWeights.global;
  if (draftWeights.lyric !== undefined) settings.lyric.fontWeight = draftWeights.lyric;
  settings.lyric.languageFontWeights = {
    "zh-CN": draftWeights.lyricChinese,
    ja: draftWeights.lyricJapanese,
    ko: draftWeights.lyricKorean,
    "und-Latn": draftWeights.lyricLatin,
  };
  settings.lyric.fontFamily = draft.lyric;
  settings.lyric.fontFamilyChinese = draft.lyricChinese;
  settings.lyric.fontFamilyJapanese = draft.lyricJapanese;
  settings.lyric.fontFamilyKorean = draft.lyricKorean;
  settings.lyric.fontFamilyLatin = draft.lyricLatin;
  const writes: Promise<void>[] = [];
  for (const key of lyricWindows) {
    if (draft[key] !== settings.system[key].fontFamily) {
      writes.push(settings.setSystem(`${key}.fontFamily`, draft[key]));
    }
    const weight = draftWeights[key];
    if (weight !== undefined && weight !== settings.system[key].fontWeight) {
      writes.push(settings.setSystem(`${key}.fontWeight`, weight));
    }
  }
  await Promise.all(writes);
  open.value = false;
};
</script>

<template>
  <SButton type="primary" variant="secondary" size="small" @click="open = true">
    {{ t("common.configure") }}
  </SButton>
  <SDialog
    v-model:open="open"
    :title="t('settings.fontConfig.title')"
    :description="t('settings.fontConfig.description')"
    width="620px"
  >
    <div class="flex flex-col gap-3">
      <!-- 设置方式 -->
      <SCard variant="settings" class="flex items-center gap-3">
        <div class="min-w-0 flex-1">
          <div class="text-base">{{ t("settings.fontConfig.modeLabel") }}</div>
          <div class="text-sm text-on-surface-variant/70 mt-0.5">
            {{ t("settings.fontConfig.modeHint") }}
          </div>
        </div>
        <div class="shrink-0 w-60">
          <SSelect :model-value="mode" :options="modeOptions" @update:model-value="updateMode" />
        </div>
      </SCard>

      <!-- 各分组 -->
      <div v-for="g in groupedTargets" :key="g.group" class="flex flex-col gap-2.5">
        <h4 class="flex items-center gap-2 text-base text-on-surface px-1">
          <span class="w-1 h-4 rounded-full bg-primary" />
          {{ t(`settings.fontConfig.groups.${g.group}`) }}
        </h4>
        <SCard
          v-for="target in g.items"
          :key="target.key"
          variant="settings"
          class="flex flex-col gap-2.5"
        >
          <div class="flex items-center gap-3">
            <div class="min-w-0 flex-1 text-base">{{ target.label }}</div>
            <SButton
              variant="ghost"
              circle
              size="small"
              :disabled="!draft[target.key]"
              :title="t('settings.fontConfig.resetRow')"
              @click="handleResetField(target.key)"
            >
              <template #icon><IconLucideRotateCcw /></template>
            </SButton>
          </div>
          <SCombobox
            v-if="mode === 'select'"
            class="w-full"
            :model-value="selectedFonts(target.key)"
            :options="choicesFor(target.key).options"
            :disabled="loadingFonts"
            :placeholder="loadingFonts ? t('settings.fontConfig.loading') : target.defaultLabel"
            multiple
            clearable
            virtual
            fallback-option
            @update:model-value="handleChainChange(target.key, $event)"
          />
          <SInput
            v-else
            class="w-full"
            :model-value="draft[target.key]"
            :placeholder="target.defaultLabel"
            clearable
            @update:model-value="handleManualInput(target.key, $event)"
          />
        </SCard>
      </div>
    </div>

    <template #footer="{ close }">
      <SButton variant="secondary" @click="close">{{ t("common.cancel") }}</SButton>
      <SButton type="primary" @click="handleSave">{{ t("common.save") }}</SButton>
    </template>
  </SDialog>
</template>
