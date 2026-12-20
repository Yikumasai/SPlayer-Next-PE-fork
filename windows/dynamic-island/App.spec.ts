import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LyricLine } from "lyric-kit";
import type { Track } from "@shared/types/player";
import DynamicIsland from "./App.vue";

const trackRef = ref<Track | null>(null);
const lyricRef = shallowRef<LyricLine[]>([]);
const primaryIndexRef = ref(-1);
const playingRef = ref(false);
const likedRef = ref(false);
const positionRef = ref(60_000);

vi.mock("@/utils/config", () => ({ isLinux: true, isMac: false }));
vi.mock("@windows/shared/composables/useNowPlayingSync", () => ({
  getNowPlayingPositionMs: () => positionRef.value,
  getNowPlayingCurrentMs: () => positionRef.value,
  useNowPlayingSync: () => ({
    track: trackRef,
    lyric: lyricRef,
    wordTimed: ref(false),
    playing: playingRef,
    liked: likedRef,
    position: positionRef,
    primaryIndex: primaryIndexRef,
  }),
}));

const sampleTrack: Track = {
  id: "track-1",
  title: "夜曲",
  artists: [{ id: "artist-1", name: "周杰伦" }],
  album: { id: "album-1", name: "十一月的萧邦" },
  duration: 226_000,
  cover: "cover://track-1.jpg",
  source: "local",
};

const sampleLyricLine: LyricLine = {
  words: [{ startTime: 50_000, endTime: 65_000, word: "사실은 널 사랑해" }],
  translatedLyric: "其实我爱你",
  romanLyric: "",
  startTime: 50_000,
  endTime: 65_000,
  isBG: false,
  isDuet: false,
};

const iconStubs = {
  IconLucideHeart: true,
  IconLucideSkipBack: true,
  IconLucidePlay: true,
  IconLucidePause: true,
  IconLucideSkipForward: true,
  IconLucideCaptions: true,
  IconLucideGripVertical: true,
  IconLucideSettings: true,
  IconLucideX: true,
};

/**
 * 挂载灵动岛测试实例并返回关键 mock 接口
 * @param options - 初始配置与运行环境选项
 */
const mountIsland = async (options?: {
  expandOnHover?: boolean;
  isWayland?: boolean;
  showTranslation?: boolean;
}) => {
  const expandOnHover = options?.expandOnHover ?? true;
  const isWayland = options?.isWayland ?? false;
  const showTranslation = options?.showTranslation ?? false;
  let cursorCallback: ((inside: boolean) => void) | null = null;
  let configCallback: ((next: Record<string, unknown>) => void) | null = null;

  const dispatch = vi.fn();
  const focusMainWindow = vi.fn().mockResolvedValue(undefined);
  const openSettings = vi.fn().mockResolvedValue(undefined);
  const closeDynamicIsland = vi.fn().mockResolvedValue(undefined);
  const setConfig = vi.fn().mockResolvedValue(undefined);
  const showContextMenu = vi.fn();
  const setHeight = vi.fn();
  const resize = vi.fn();

  vi.stubGlobal("api", {
    system: {
      isWayland,
      focusMainWindow,
      openSettings,
    },
    config: {
      get: vi.fn().mockResolvedValue({
        expandOnHover,
        scale: 1,
        showTranslation,
        useCSSDrag: false,
      }),
      set: setConfig,
    },
    player: {
      dispatch,
    },
    window: {
      closeDynamicIsland,
    },
    dynamicIsland: {
      onConfigChange: vi.fn((cb: (next: Record<string, unknown>) => void) => {
        configCallback = cb;
        return () => {};
      }),
      onCursorInside: vi.fn((cb: (inside: boolean) => void) => {
        cursorCallback = cb;
        return () => {};
      }),
      onModeChange: vi.fn(() => () => {}),
      getMode: vi.fn().mockResolvedValue("snapped"),
      setShape: vi.fn(),
      setHeight,
      resize,
      move: vi.fn(),
      saveState: vi.fn(),
      showContextMenu,
    },
  });

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    measureText: () => ({ width: 120 }),
  } as unknown as CanvasRenderingContext2D);
  Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

  const wrapper = mount(DynamicIsland, {
    global: { stubs: iconStubs },
  });
  await flushPromises();

  return {
    wrapper,
    dispatch,
    focusMainWindow,
    openSettings,
    closeDynamicIsland,
    setConfig,
    showContextMenu,
    setHeight,
    resize,
    emitCursor: (inside: boolean) => cursorCallback?.(inside),
    emitConfig: (next: Record<string, unknown>) => configCallback?.(next),
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  trackRef.value = sampleTrack;
  lyricRef.value = [sampleLyricLine];
  primaryIndexRef.value = 0;
  playingRef.value = true;
  likedRef.value = false;
  positionRef.value = 60_000;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fonts");
});

describe("灵动岛悬停交互与控制卡片", () => {
  it("开启悬停展开卡片时，展开后展示实时歌词与完整播控，收起后恢复紧凑高度", async () => {
    const {
      wrapper,
      dispatch,
      focusMainWindow,
      openSettings,
      closeDynamicIsland,
      setConfig,
      setHeight,
      emitCursor,
    } = await mountIsland({ expandOnHover: true, showTranslation: true });

    expect(wrapper.find(".expanded-card").exists()).toBe(false);

    emitCursor(true);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);

    vi.advanceTimersByTime(170);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);
    expect(wrapper.get(".card-title").text()).toBe("夜曲");
    expect(wrapper.get(".card-artist").text()).toBe("周杰伦");
    expect(wrapper.get(".card-lyric").text()).toContain("사실은 널 사랑해");
    expect(wrapper.get(".card-lyric-sub").text()).toBe("其实我爱你");
    expect(setHeight).toHaveBeenLastCalledWith(202);

    await wrapper.get(".play-btn").trigger("click");
    expect(dispatch).toHaveBeenCalledWith("pause");

    playingRef.value = false;
    await nextTick();
    await wrapper.get(".play-btn").trigger("click");
    expect(dispatch).toHaveBeenCalledWith("play");

    const navBtns = wrapper.findAll(".nav-btn");
    await navBtns[0].trigger("click");
    expect(dispatch).toHaveBeenCalledWith("prev");
    await navBtns[1].trigger("click");
    expect(dispatch).toHaveBeenCalledWith("next");

    const sideBtns = wrapper.findAll(".side-btn");
    await sideBtns[0].trigger("click");
    expect(dispatch).toHaveBeenCalledWith("toggleLike");
    await sideBtns[1].trigger("click");
    expect(setConfig).toHaveBeenCalledWith("dynamicIsland.showTranslation", false);

    await wrapper.get(".card-cover").trigger("click");
    expect(focusMainWindow).toHaveBeenCalledTimes(1);

    const utilBtns = wrapper.findAll(".util-btn");
    await utilBtns[0].trigger("click");
    expect(openSettings).toHaveBeenCalledWith("externalLyric", "dynamicIslandEnabled");
    await utilBtns[1].trigger("click");
    expect(closeDynamicIsland).toHaveBeenCalledTimes(1);

    // 进度条拖动期间锁定卡片不收起
    const slider = wrapper.get(".progress-hit");
    vi.spyOn(slider.element, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 16,
      right: 200,
      bottom: 16,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    await slider.trigger("pointerdown", { button: 0, clientX: 100, pointerId: 1 });
    emitCursor(false);
    vi.advanceTimersByTime(300);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);

    await slider.trigger("pointerup", { button: 0, clientX: 100, pointerId: 1 });
    expect(dispatch).toHaveBeenCalledWith("seekTo", { position: 113_000 });

    // 松开后延迟收起，并恢复紧凑高度
    vi.advanceTimersByTime(260);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);
    expect(setHeight).toHaveBeenLastCalledWith(56);

    wrapper.unmount();
  });

  it("关闭悬停展开卡片时，悬停整条灵动岛居中显示播放/暂停按钮", async () => {
    const { wrapper, dispatch, emitCursor, emitConfig } = await mountIsland({
      expandOnHover: false,
    });

    expect(wrapper.find(".compact-play-btn").exists()).toBe(false);

    emitCursor(true);
    await nextTick();
    vi.advanceTimersByTime(300);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);
    expect(wrapper.get(".content").classes("has-compact-control")).toBe(true);
    expect(wrapper.find(".compact-play-btn").exists()).toBe(true);

    await wrapper.get(".compact-play-btn").trigger("click");
    expect(dispatch).toHaveBeenCalledWith("pause");

    // 切换到开启展开卡片，悬停状态自动展开
    emitConfig({ expandOnHover: true });
    await nextTick();
    vi.advanceTimersByTime(170);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);

    // 再切回关闭，立即收起并恢复居中紧凑按钮
    emitConfig({ expandOnHover: false });
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);
    expect(wrapper.find(".compact-play-btn").exists()).toBe(true);

    emitCursor(false);
    await nextTick();
    expect(wrapper.find(".compact-play-btn").exists()).toBe(false);

    wrapper.unmount();
  });

  it("原生 Wayland 下交互区与拖动区为同级节点，避免父级 no-drag 吞掉拖动区域", async () => {
    const { wrapper, focusMainWindow, showContextMenu, emitConfig } = await mountIsland({
      expandOnHover: false,
      isWayland: true,
    });

    const root = wrapper.get(".root");
    const content = wrapper.get(".content");
    const interactive = wrapper.get(".compact-interactive");
    const dragHandle = wrapper.get(".wayland-drag-handle");

    expect(content.classes("no-drag")).toBe(false);
    expect(interactive.classes("no-drag")).toBe(true);
    expect(dragHandle.element.closest(".no-drag")).toBeNull();

    await interactive.trigger("mouseenter");
    await nextTick();
    expect(wrapper.find(".compact-play-btn").exists()).toBe(true);

    // 双击按钮不触发唤起主窗口
    await wrapper.get(".compact-play-btn").trigger("dblclick");
    expect(focusMainWindow).not.toHaveBeenCalled();

    // 双击灵动岛主体唤起主窗口
    await root.trigger("dblclick");
    expect(focusMainWindow).toHaveBeenCalledTimes(1);

    // 右键呼出快捷菜单
    await root.trigger("contextmenu");
    expect(showContextMenu).toHaveBeenCalledTimes(1);

    // 展开卡片后，顶部拖动条与拖动手柄均不位于任何 no-drag 祖先内
    emitConfig({ expandOnHover: true });
    await nextTick();
    vi.advanceTimersByTime(170);
    await nextTick();
    expect(wrapper.get(".card-drag-bar").element.closest(".no-drag")).toBeNull();
    expect(wrapper.get(".drag-handle").element.closest(".no-drag")).toBeNull();

    await root.trigger("mouseleave");
    vi.advanceTimersByTime(260);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);

    wrapper.unmount();
  });
});
