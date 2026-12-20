import { flushPromises, shallowMount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import DesktopLyric from "../desktop-lyric/App.vue";
import DynamicIsland from "../dynamic-island/App.vue";

vi.mock("@/utils/config", () => ({ isLinux: true, isMac: false }));
vi.mock("@windows/shared/composables/useNowPlayingSync", () => ({
  getNowPlayingPositionMs: () => 0,
  useNowPlayingSync: () => ({
    track: ref(null),
    lyric: ref([]),
    wordTimed: ref(false),
    playing: ref(false),
    liked: ref(false),
    position: ref(0),
    primaryIndex: ref(-1),
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
});

for (const [name, component, disabled] of [
  ["桌面歌词", DesktopLyric, "locked"],
  ["灵动岛", DynamicIsland, null],
] as const) {
  it.each([true, false])(
    `${name} 在 Wayland=%s 下选择拖动方式并响应配置变化`,
    async (isWayland) => {
      const bridge = {
        onConfigChange: vi.fn(),
        onCursorInside: vi.fn(),
        onModeChange: vi.fn(),
        getMode: vi.fn().mockResolvedValue("floating"),
        setLayout: vi.fn(),
        setUnlockButtonBounds: vi.fn(),
        setShape: vi.fn(),
        setHeight: vi.fn(),
        resize: vi.fn(),
        move: vi.fn(),
        saveState: vi.fn(),
        showContextMenu: vi.fn(),
      };
      vi.stubGlobal("api", {
        system: { isWayland, focusMainWindow: vi.fn().mockResolvedValue(undefined) },
        config: { get: vi.fn().mockResolvedValue({ useCSSDrag: false }) },
        desktopLyric: bridge,
        dynamicIsland: bridge,
      });
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        measureText: () => ({ width: 120 }),
      } as unknown as CanvasRenderingContext2D);
      Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
      const wrapper = shallowMount(component, {
        global: {
          stubs: {
            IconLucideSkipBack: true,
            IconLucidePlay: true,
            IconLucidePause: true,
            IconLucideSkipForward: true,
            IconLucideSettings: true,
            IconLucideUnlock: true,
            IconLucideLock: true,
            IconLucideGripVertical: true,
            IconLucideX: true,
          },
        },
      });
      await flushPromises();
      vi.useFakeTimers({ toFake: ["requestAnimationFrame"] });
      const root = wrapper.get(".root");
      const update = bridge.onConfigChange.mock.calls[0][0];
      /**
       * 检查拖动和松开指针时是否调用自定义定位接口
       * @param count - 预期的窗口移动和保存次数
       */
      const checkPointer = async (count: number) => {
        bridge.move.mockClear();
        bridge.saveState.mockClear();
        await root.trigger("pointerdown", { button: 0, clientX: 50, clientY: 50 });
        await root.trigger("pointermove", { screenX: 160, screenY: 140 });
        vi.advanceTimersToNextFrame();
        await root.trigger("pointerup");
        expect(bridge.move).toHaveBeenCalledTimes(count);
        expect(bridge.saveState).toHaveBeenCalledTimes(count);
      };
      expect(root.classes("native-drag")).toBe(isWayland);
      await checkPointer(isWayland ? 0 : 1);
      if (component === DesktopLyric && isWayland) {
        expect(bridge.onCursorInside).not.toHaveBeenCalled();
        const header = wrapper.get(".header");
        await header.trigger("mouseenter");
        expect(root.classes("hovered")).toBe(true);
        await header.trigger("mouseleave");
        expect(root.classes("hovered")).toBe(false);
      }
      update({ useCSSDrag: true });
      await nextTick();
      expect(root.classes("native-drag")).toBe(true);
      await checkPointer(0);
      if (disabled) {
        update({ [disabled]: true });
        await nextTick();
        expect(root.classes("native-drag")).toBe(false);
        await checkPointer(0);
        update({ useCSSDrag: false });
        await nextTick();
        await checkPointer(0);
      } else {
        update({ useCSSDrag: false });
        await nextTick();
        expect(root.classes("native-drag")).toBe(isWayland);
        await checkPointer(isWayland ? 0 : 1);
      }
      wrapper.unmount();
    },
  );
}
