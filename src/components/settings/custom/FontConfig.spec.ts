import { flushPromises, mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import { createI18n } from "vue-i18n";
import zh from "@/i18n/locales/zh-CN.json";
import type { SComboboxOption } from "@/components/ui/SCombobox.vue";
import FontConfig from "./FontConfig.vue";

vi.mock("@/utils/lyric/bundledFont", () => ({
  LYRIC_YAHEI: "SPlayer YaHei",
  LYRIC_YAHEI_BOLD: "SPlayer YaHei Bold",
  bundledFamilies: { regular: "SPlayer YaHei", bold: "SPlayer YaHei Bold" },
}));
vi.mock("@/composables/useSystemFonts", () => ({
  useSystemFonts: () => ({
    families: ref([
      { family: "Example Font", weights: [400, 700] },
      { family: "Fallback", weights: [400] },
    ]),
    loading: ref(false),
    ensureLoaded: vi.fn(),
  }),
}));
const settings = {
  appearance: { fontFamily: "", fontWeight: undefined },
  lyric: {
    fontFamily: '"SPlayer YaHei Bold"',
    fontWeight: 700,
    languageFontWeights: {},
    fontFamilyChinese: "",
    fontFamilyJapanese: "",
    fontFamilyKorean: "",
    fontFamilyLatin: "",
  },
  system: {
    desktopLyric: { fontFamily: "", fontWeight: 600 },
    dynamicIsland: { fontFamily: "", fontWeight: 500 },
    taskbarLyric: { fontFamily: "", fontWeight: 400 },
  },
  setSystem: vi.fn(),
};
vi.mock("@/stores/settings", () => ({ useSettingsStore: () => settings }));

it("切换同族字重时替换原选项，保留备用字体，保存并重开后各行独立", async () => {
  const combobox = defineComponent({
    props: {
      options: { type: Array, required: true },
      modelValue: { type: Array, required: true },
    },
    emits: ["update:modelValue"],
    template: "<div />",
  });
  const wrapper = mount(FontConfig, {
    global: {
      plugins: [createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": zh } })],
      stubs: {
        SCombobox: combobox,
        SButton: { template: "<button><slot/></button>" },
        SCard: { template: "<div><slot/></div>" },
        SDialog: { template: '<section><slot/><slot name="footer" :close="() => {}"/></section>' },
        SSelect: true,
        SInput: true,
      },
    },
  });
  await wrapper.get("button").trigger("click");
  const boxes = wrapper.findAllComponents(combobox);
  const [global, lyric, chinese, , , , desktop, , taskbar] = boxes;
  const [yahei, example, fallback] = global.props("options") as SComboboxOption[];
  expect(yahei.children?.map((child) => child.shortLabel)).toEqual([
    "跟随当前字重",
    "Regular (400)",
    "Bold (700)",
  ]);
  expect(taskbar.props("options")).toEqual([example, fallback]);
  expect(lyric.props("modelValue")).toEqual([yahei.children![2].value]);
  /**
   * 模拟多选框追加新选项
   * @param box - 目标字体配置行
   * @param option - 字体或指定字重
   */
  const select = async (box: typeof lyric, option: SComboboxOption) => {
    box.vm.$emit("update:modelValue", [...box.props("modelValue"), option.value]);
    await nextTick();
  };
  await select(lyric, yahei.children![1]);
  await select(global, example.children![2]);
  await select(global, fallback);
  await select(chinese, yahei.children![2]);
  await select(desktop, example.children![1]);
  expect(lyric.props("modelValue")).toEqual([yahei.children![1].value]);
  expect(settings.lyric.fontWeight).toBe(700);
  await wrapper.findAll("button").at(-1)!.trigger("click");
  await flushPromises();
  expect(settings.appearance).toEqual({ fontFamily: '"Example Font", Fallback', fontWeight: 700 });
  expect(settings.lyric).toMatchObject({
    fontFamily: '"SPlayer YaHei"',
    fontWeight: 400,
    fontFamilyChinese: '"SPlayer YaHei"',
    languageFontWeights: { "zh-CN": 700 },
  });
  expect(settings.setSystem).toHaveBeenCalledWith("desktopLyric.fontFamily", '"Example Font"');
  expect(settings.setSystem).toHaveBeenCalledWith("desktopLyric.fontWeight", 400);
  await wrapper.get("button").trigger("click");
  expect(global.props("modelValue")).toEqual([example.children![2].value, fallback.value]);
  expect(lyric.props("modelValue")).toEqual([yahei.children![1].value]);
  expect(chinese.props("modelValue")).toEqual([yahei.children![2].value]);
  wrapper.unmount();
});
