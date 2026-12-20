import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { createI18n } from "vue-i18n";
import {
  ComboboxAnchor,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxRoot,
  ComboboxTrigger,
  ComboboxViewport,
  ComboboxVirtualizer,
} from "reka-ui";
import SCombobox from "./SCombobox.vue";

const options = [
  {
    label: "Family",
    value: "family",
    children: [
      {
        value: "reg",
        label: "Family · Regular (400)",
        shortLabel: "Regular (400)",
        style: { fontWeight: 400 },
      },
      {
        value: "bold",
        label: "Family · Bold (700)",
        shortLabel: "Bold (700)",
        style: { fontWeight: 700 },
      },
    ],
  },
  { label: "Single", value: "single" },
];
let wrapper: VueWrapper;
afterEach(() => {
  wrapper?.unmount();
  vi.restoreAllMocks();
});

/**
 * 挂载真实列表，模拟有高度的滚动容器以启用虚拟器
 * @param virtual - 是否使用虚拟列表
 * @returns 可交互的多选框
 */
const open = async (virtual: boolean) => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(240);
  const box = mount(SCombobox, {
    attachTo: document.body,
    props: {
      options,
      multiple: true,
      virtual,
      modelValue: [],
      searchPlaceholder: "搜索",
      emptyText: "无结果",
    },
    global: {
      plugins: [createI18n({ legacy: false })],
      components: {
        ComboboxAnchor,
        ComboboxContent,
        ComboboxEmpty,
        ComboboxInput,
        ComboboxItem,
        ComboboxItemIndicator,
        ComboboxRoot,
        ComboboxTrigger,
        ComboboxViewport,
        ComboboxVirtualizer,
      },
      stubs: {
        ComboboxPortal: { template: "<slot/>" },
        STag: { template: "<span><slot/></span>" },
        IconLucideX: true,
        IconLucideSearch: true,
        IconLucideCheck: true,
        IconLucideChevronDown: true,
      },
    },
  });
  wrapper = box;
  await box.get('[aria-haspopup="listbox"]').trigger("click");
  await flushPromises();
  return box;
};

it.each([true, false])("展开和收起分组，选中子项保留完整名称，虚拟列表 %s", async (virtual) => {
  const box = await open(virtual);
  const group = box.get('[title="Family"]');
  await group.trigger("click");
  expect(box.emitted("update:modelValue")).toBeUndefined();
  expect(group.attributes("aria-expanded")).toBe("true");
  const bold = box.get('[title="Family · Bold (700)"]');
  expect(bold.text()).toBe("Bold (700)");
  expect(bold.attributes("style")).toContain("font-weight: 700");
  await bold.trigger("click");
  expect(box.emitted("update:modelValue")).toEqual([[["bold"]]]);
  await box.setProps({ modelValue: ["bold"] });
  await group.trigger("click");
  expect(box.find('[title="Family · Bold (700)"]').exists()).toBe(false);
  expect(box.get('[aria-haspopup="listbox"]').text()).toContain("Family · Bold (700)");
});

it("搜索子项时显示分组，按回车切换分组且保留单项选择", async () => {
  const box = await open(true);
  const input = box.get("input");
  await input.setValue("bold");
  expect(box.get('[title="Family"]').attributes("aria-expanded")).toBe("true");
  expect(box.findAll('[role="option"]').map((item) => item.text())).toEqual([
    "Family",
    "Bold (700)",
  ]);
  await box.get('[title="Family"]').trigger("pointermove");
  await input.trigger("keydown", { key: "Enter" });
  expect(box.get('[title="Family"]').attributes("aria-expanded")).toBe("false");
  expect(box.emitted("update:modelValue")).toBeUndefined();
  await input.setValue("single");
  await box.get('[title="Single"]').trigger("click");
  expect(box.emitted("update:modelValue")).toEqual([[["single"]]]);
});

it("键盘展开后可移动到目标字重并选中", async () => {
  const box = await open(true);
  const input = box.get("input");
  await input.setValue("family");
  await vi.waitFor(() => expect(box.get("[data-highlighted]").text()).toBe("Family"));
  await input.trigger("keydown", { key: "Enter" });
  await input.trigger("keydown", { key: "ArrowDown" });
  await input.trigger("keydown", { key: "Enter" });
  expect(box.emitted("update:modelValue")).toEqual([[["reg"]]]);
});

it.each([true, false])("无分组时仍可搜索、显示空状态和直接选中，虚拟列表 %s", async (virtual) => {
  const box = await open(virtual);
  await box.setProps({ options: [{ label: "Single", value: "single" }] });
  const input = box.get("input");
  await input.setValue("missing");
  expect(box.text()).toContain("无结果");
  await input.setValue("sin");
  const item = box.get('[title="Single"]');
  expect(item.attributes("aria-expanded")).toBeUndefined();
  await item.trigger("click");
  expect(box.emitted("update:modelValue")).toEqual([[["single"]]]);
});
