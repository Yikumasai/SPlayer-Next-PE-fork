<script setup lang="ts">
import type { StyleValue } from "vue";
import { useSettingsStore } from "@/stores/settings";
import { useSystemFonts } from "@/composables/useSystemFonts";
import { bundledFamilies } from "@/utils/lyric/bundledFont";
import type { BundledFontKey } from "@shared/types/bundledFonts";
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
  style?: StyleValue;
}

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

const bundledLabels = computed<Record<BundledFontKey, string>>(() => ({
  regular: t("settings.fontConfig.bundledYaHei"),
  bold: t("settings.fontConfig.bundledYaHeiBold"),
  korean: "Apple SD Gothic Neo Bold",
  latin: "BlinkMacSystemFont Black",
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
        if (key === "lyricKorean" && bundledFamilies.korean)
          defaultLabel = bundledLabels.value.korean;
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

/** 系统字体下拉项 */
const fontOptions = computed<FontOption[]>(() =>
  fonts.value.map((font) => ({ value: font, label: font, style: { fontFamily: `"${font}"` } })),
);

/** 内置字体限于使用浏览器字体的区域，原生任务栏只使用系统字体 */
const appFontOptions = computed<FontOption[]>(() => {
  const options: FontOption[] = [];
  for (const key of Object.keys(bundledFamilies) as BundledFontKey[]) {
    const family = bundledFamilies[key];
    if (!family) continue;
    options.push({
      value: family,
      label: bundledLabels.value[key],
      style: { fontFamily: `"${family}"` },
    });
  }
  return options.concat(fontOptions.value);
});

/** 字符串 → 数组 */
const parseFontChain = (value: string): string[] => {
  if (!value) return [];
  return value
    .split(",")
    .map((f) => f.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
};

/** 数组 → 字符串 */
const stringifyFontChain = (chain: string[]): string => {
  return chain.map((f) => (/[\s,]/.test(f) ? `"${f}"` : f)).join(", ");
};

/** 同步字体配置 */
const syncDraft = (): void => {
  draft.global = settings.appearance.fontFamily;
  draft.lyric = settings.lyric.fontFamily;
  draft.lyricChinese = settings.lyric.fontFamilyChinese;
  draft.lyricJapanese = settings.lyric.fontFamilyJapanese;
  draft.lyricKorean = settings.lyric.fontFamilyKorean;
  draft.lyricLatin = settings.lyric.fontFamilyLatin;
  draft.desktopLyric = settings.system.desktopLyric.fontFamily;
  draft.dynamicIsland = settings.system.dynamicIsland.fontFamily;
  draft.taskbarLyric = settings.system.taskbarLyric.fontFamily;
};

/** 打开字体配置 */
watch(open, (value) => {
  if (!value) return;
  syncDraft();
  ensureLoaded();
});

/** 选择字体 */
const handleChainChange = (
  key: FontDraftKey,
  value: string | number | (string | number)[],
): void => {
  const chain = Array.isArray(value) ? value : [value];
  draft[key] = stringifyFontChain(chain.map(String));
};

/** 手动输入字体 */
const handleManualInput = (key: FontDraftKey, value: string): void => {
  draft[key] = value.trim();
};

/** 重置字段 */
const handleResetField = (key: FontDraftKey): void => {
  draft[key] = "";
};

/** 更新设置方式 */
const updateMode = (value: string | number | boolean): void => {
  mode.value = value === "custom" ? "custom" : "select";
};

/** 保存字体配置 */
const handleSave = async (): Promise<void> => {
  settings.appearance.fontFamily = draft.global;
  settings.lyric.fontFamily = draft.lyric;
  settings.lyric.fontFamilyChinese = draft.lyricChinese;
  settings.lyric.fontFamilyJapanese = draft.lyricJapanese;
  settings.lyric.fontFamilyKorean = draft.lyricKorean;
  settings.lyric.fontFamilyLatin = draft.lyricLatin;
  await Promise.all([
    settings.setSystem("desktopLyric.fontFamily", draft.desktopLyric),
    settings.setSystem("dynamicIsland.fontFamily", draft.dynamicIsland),
    settings.setSystem("taskbarLyric.fontFamily", draft.taskbarLyric),
  ]);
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
            :model-value="parseFontChain(draft[target.key])"
            :options="target.key === 'taskbarLyric' ? fontOptions : appFontOptions"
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
