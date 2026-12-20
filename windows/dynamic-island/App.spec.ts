import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LyricLine } from "lyric-kit";
import type { Track } from "@shared/types/player";
import type { DynamicIslandMode } from "@shared/types/settings";
import type { DynamicIslandEdgePull } from "@shared/types/window";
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
 * @returns 灵动岛组件、进程消息入口和调用记录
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
  let modeCallback: ((next: DynamicIslandMode) => void) | null = null;
  let edgePullCallback: ((next: DynamicIslandEdgePull) => void) | null = null;
  const move = vi.fn();
  const saveState = vi.fn();
  const dispatch = vi.fn();
  const focusMainWindow = vi.fn().mockResolvedValue(undefined);
  const openSettings = vi.fn().mockResolvedValue(undefined);
  const closeDynamicIsland = vi.fn().mockResolvedValue(undefined);
  const setConfig = vi.fn().mockResolvedValue(undefined);
  const showContextMenu = vi.fn();
  const setShape = vi.fn();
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
      onModeChange: vi.fn((cb: (next: DynamicIslandMode) => void) => {
        modeCallback = cb;
        return () => {};
      }),
      onEdgePull: vi.fn((cb: (next: DynamicIslandEdgePull) => void) => {
        edgePullCallback = cb;
        return () => {};
      }),
      getMode: vi.fn().mockResolvedValue("snapped"),
      setShape,
      setHeight,
      resize,
      move,
      saveState,
      showContextMenu,
    },
  });

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    measureText: (text: string) => ({ width: text.length > 40 ? 1200 : 120 }),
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
    setShape,
    setHeight,
    resize,
    emitCursor: (inside: boolean) => cursorCallback?.(inside),
    emitConfig: (next: Record<string, unknown>) => configCallback?.(next),
    move,
    saveState,
    emitMode: (next: DynamicIslandMode) => modeCallback?.(next),
    emitEdgePull: (next: DynamicIslandEdgePull) => edgePullCallback?.(next),
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("screen", { width: 1920 });
  vi.stubGlobal("innerWidth", 652);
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
  it.each(["bounce", "smooth"])(
    "X11 的 %s 换句在固定窗口内显示完整长句和译文",
    async (transition) => {
      const { wrapper, resize, setHeight, setShape, emitConfig } = await mountIsland({
        showTranslation: true,
      });
      emitConfig({ transition });
      await nextTick();
      vi.advanceTimersByTime(50);
      const longText = "歌词".repeat(30);
      const translation = "译文".repeat(36);
      lyricRef.value = [
        sampleLyricLine,
        {
          ...sampleLyricLine,
          words: [{ ...sampleLyricLine.words[0], word: longText }],
          translatedLyric: "",
        },
        { ...sampleLyricLine, translatedLyric: translation },
      ];
      resize.mockClear();
      for (const index of [1, 2, 0]) {
        primaryIndexRef.value = index;
        await nextTick();
        const lyric = wrapper.get<HTMLElement>(".lyric");
        expect(lyric.classes()).not.toContain("is-shrinking");
        expect(lyric.element.style.opacity).toBe("1");
        expect(lyric.element.style.width).toBe(index === 0 ? "120px" : "552px");
        if (index === 1) expect(lyric.text()).toContain(longText);
        if (index === 2) expect(lyric.text()).toContain(translation);
        expect(resize).toHaveBeenLastCalledWith(
          652,
          218,
          index === 0 ? 210 : 642,
          index === 1 ? 40 : 56,
        );
      }
      vi.advanceTimersByTime(600);
      expect(resize.mock.calls.every(([w, h]) => w === 652 && h === 218)).toBe(true);
      expect(setHeight).not.toHaveBeenCalled();
      expect(setShape).not.toHaveBeenCalled();
      wrapper.unmount();
    },
  );

  it.each(["pointerup", "lostpointercapture"])(
    "换句后通过根节点的 %s 提交最后一次拖动",
    async (event) => {
      const { wrapper, move, saveState } = await mountIsland();
      const root = wrapper.get<HTMLElement>(".root");
      const capture = vi.fn();
      root.element.setPointerCapture = capture;
      root.element.releasePointerCapture = vi.fn();
      const oldLine = wrapper.get(".lyric-content");
      await oldLine.trigger("pointerdown", { button: 0, pointerId: 7, clientX: 40, clientY: 15 });
      expect(capture).toHaveBeenCalledWith(7);
      lyricRef.value = [sampleLyricLine, { ...sampleLyricLine }];
      primaryIndexRef.value = 1;
      await nextTick();
      expect(wrapper.get(".lyric-content").element).not.toBe(oldLine.element);
      await root.trigger("pointermove", { pointerId: 7, screenX: 180, screenY: 91 });
      await root.trigger("pointermove", { pointerId: 8, screenX: 10, screenY: 10 });
      root.element.dispatchEvent(new PointerEvent(event, { pointerId: 7 }));
      vi.advanceTimersToNextFrame();
      expect(move).toHaveBeenCalledExactlyOnceWith(140, 76);
      expect(saveState).toHaveBeenCalledOnce();
      expect(move).toHaveBeenCalledBefore(saveState);
      wrapper.unmount();
    },
  );

  it("X11 原生拖动区域使用全局光标补充悬停事件", async () => {
    const { wrapper, emitConfig, emitCursor } = await mountIsland();
    emitConfig({ useCSSDrag: true });
    emitCursor(true);
    await nextTick();
    vi.advanceTimersByTime(170);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);
    emitCursor(false);
    await nextTick();
    vi.advanceTimersByTime(200);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);
    wrapper.unmount();
  });

  it("X11 悬停卡片展示完整播控，收起后仅恢复可见区域大小", async () => {
    const {
      wrapper,
      dispatch,
      focusMainWindow,
      openSettings,
      closeDynamicIsland,
      setConfig,
      resize,
      emitCursor,
      showContextMenu,
    } = await mountIsland({ expandOnHover: true, showTranslation: true });

    expect(wrapper.find(".expanded-card").exists()).toBe(false);

    await wrapper.get(".root").trigger("mouseenter");
    emitCursor(true);
    await nextTick();
    vi.advanceTimersByTime(170);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);

    await wrapper.get(".content").trigger("contextmenu");
    expect(showContextMenu).toHaveBeenCalledOnce();
    await wrapper.get(".content").trigger("mouseenter");
    emitCursor(false);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);

    vi.advanceTimersByTime(170);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);
    expect(wrapper.get(".card-title").text()).toBe("夜曲");
    expect(wrapper.get(".card-artist").text()).toBe("周杰伦");
    expect(wrapper.get(".card-lyric").text()).toContain("사실은 널 사랑해");
    expect(wrapper.get(".card-lyric-sub").text()).toBe("其实我爱你");
    expect(resize).toHaveBeenLastCalledWith(652, 218, 362, 196);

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
    await wrapper.get(".content").trigger("mouseleave");
    vi.advanceTimersByTime(300);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);

    await slider.trigger("pointerup", { button: 0, clientX: 100, pointerId: 1 });
    expect(dispatch).toHaveBeenCalledWith("seekTo", { position: 113_000 });

    // 松开后延迟收起，宿主窗口尺寸保持不变
    vi.advanceTimersByTime(200);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);
    expect(resize).toHaveBeenLastCalledWith(652, 218, 210, 56);

    wrapper.unmount();
  });

  it("关闭悬停展开卡片时，悬停整条灵动岛居中显示播放/暂停按钮", async () => {
    const { wrapper, dispatch, emitConfig } = await mountIsland({
      expandOnHover: false,
    });

    expect(wrapper.find(".compact-play-btn").exists()).toBe(false);

    await wrapper.get(".content").trigger("mouseenter");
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

    await wrapper.get(".content").trigger("mouseleave");
    expect(wrapper.find(".compact-play-btn").exists()).toBe(false);

    wrapper.unmount();
  });

  it("原生 Wayland 下卡片内部移入拖动区维持展开，展开收起仅更新 setShape 不缩小宿主窗口", async () => {
    const { wrapper, focusMainWindow, showContextMenu, emitConfig, resize, setShape } =
      await mountIsland({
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

    // 切换到平滑模式并展开卡片，验证内部区域不带 no-drag、外缘感应条存在
    emitConfig({ expandOnHover: true, transition: "smooth" });
    await nextTick();
    vi.advanceTimersByTime(170);
    await nextTick();
    expect(wrapper.findAll(".card-edge")).toHaveLength(4);
    expect(wrapper.get(".card-meta").element.closest(".no-drag")).toBeNull();
    expect(wrapper.get(".card-lyric").element.closest(".no-drag")).toBeNull();

    vi.spyOn(root.element, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 340,
      height: 178,
      right: 340,
      bottom: 178,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    // 光标从按钮/边界条移入卡片内部拖动区（如歌词上方标题处）：不应收起
    await root.trigger("mouseleave", { clientX: 160, clientY: 50 });
    vi.advanceTimersByTime(300);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);

    // 光标真正移出卡片外缘：收起且不缩小宿主窗口，仅用 setShape 裁回胶囊区域
    resize.mockClear();
    setShape.mockClear();
    await root.trigger("mouseleave", { clientX: 160, clientY: 0 });
    vi.advanceTimersByTime(200);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(false);
    expect(resize).not.toHaveBeenCalled();
    expect(setShape).toHaveBeenLastCalledWith(expect.any(Number), 40);

    wrapper.unmount();
  });

  it("三边贴合与黑滴效应：顶部与左右贴边渲染外翻凹弧耳翼，拉离时渲染黑滴液态桥", async () => {
    const { wrapper, emitMode, emitEdgePull } = await mountIsland({ expandOnHover: true });

    // 默认顶部吸附：渲染左右一对顶部外翻凹弧耳翼
    expect(wrapper.find(".drop-ear-top-left").exists()).toBe(true);
    expect(wrapper.find(".drop-ear-top-right").exists()).toBe(true);

    // 切换为左侧贴边：渲染左上下凹弧耳翼，靠左对齐
    emitMode("snapped-left");
    await nextTick();
    expect(wrapper.get(".root").classes("dock-left")).toBe(true);
    expect(wrapper.find(".drop-ear-left-top").exists()).toBe(true);
    expect(wrapper.find(".drop-ear-left-bottom").exists()).toBe(true);

    // 向右拉扯时切换为黑滴液态桥
    emitEdgePull({ edge: "left", progress: 1, stretch: 0.6, offsetX: 0, offsetY: 0 });
    await nextTick();
    expect(wrapper.find(".drop-neck-left").exists()).toBe(true);

    // 切换为右侧贴边：渲染右上下凹弧耳翼
    emitEdgePull({ edge: null, progress: 0, stretch: 0, offsetX: 0, offsetY: 0 });
    emitMode("snapped-right");
    await nextTick();
    expect(wrapper.get(".root").classes("dock-right")).toBe(true);
    expect(wrapper.find(".drop-ear-right-top").exists()).toBe(true);
    expect(wrapper.find(".drop-ear-right-bottom").exists()).toBe(true);

    // 脱离为浮动并接近右边界时应用水平补偿与单侧圆角扁平化
    emitMode("floating");
    emitEdgePull({ edge: "right", progress: 0.8, stretch: 0, offsetX: 24, offsetY: 8 });
    await nextTick();
    expect(wrapper.findAll(".drop-ear")).toHaveLength(0);
    const contentStyle = wrapper.get(".content").attributes("style") ?? "";
    expect(contentStyle).toContain("translate(24px, 8px)");

    wrapper.unmount();
  });

  it("在展开卡片偏离中心处拖动时立即收起为胶囊并将胶囊重锚定到光标下方", async () => {
    const { wrapper, move, saveState, resize, emitMode, emitEdgePull } = await mountIsland({
      expandOnHover: true,
      showTranslation: false,
    });
    emitMode("floating");
    emitEdgePull({ edge: null, progress: 0, stretch: 0, offsetX: 0, offsetY: 0 });
    await nextTick();

    // 悬停展开控制卡片（X11 固定宿主 652x218，卡片 340x178，胶囊主体 188x40 居中于 x=232..420, y=0..40）
    await wrapper.get(".content").trigger("mouseenter");
    vi.advanceTimersByTime(170);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);

    const root = wrapper.get<HTMLElement>(".root");
    root.element.setPointerCapture = vi.fn();
    root.element.releasePointerCapture = vi.fn();

    // 微小抖动（< 3px）不误触发拖动，也不收起卡片
    await wrapper.get(".card-lyric").trigger("pointerdown", {
      button: 0,
      pointerId: 3,
      clientX: 480,
      clientY: 165,
      screenX: 1000,
      screenY: 500,
    });
    await root.trigger("pointermove", { pointerId: 3, screenX: 1001, screenY: 501 });
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);
    expect(move).not.toHaveBeenCalled();

    // 产生实际位移后立即收起为胶囊，并把抓取点夹到胶囊内部安全区（x 居中 232..420 内边距 36 -> 384，y 0..40 内边距 14 -> 26）
    resize.mockClear();
    await root.trigger("pointermove", { pointerId: 3, screenX: 1020, screenY: 520 });
    vi.advanceTimersToNextFrame();
    await nextTick();

    expect(wrapper.find(".expanded-card").exists()).toBe(false);
    expect(resize).toHaveBeenCalledWith(652, 218, 188, 40);
    expect(move).toHaveBeenCalledExactlyOnceWith(1020 - 384, 520 - 26);
    expect(resize).toHaveBeenCalledBefore(move);

    root.element.dispatchEvent(new PointerEvent("pointerup", { pointerId: 3 }));
    expect(saveState).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it("在底部边缘浮动卡片上拖动时保留主进程基准偏移对齐，胶囊准确落在光标下", async () => {
    const { wrapper, move, emitMode, emitEdgePull } = await mountIsland({
      expandOnHover: true,
      showTranslation: false,
    });
    emitMode("floating");
    // 模拟胶囊停靠在工作区底部时的边缘补偿偏移
    emitEdgePull({ edge: null, progress: 0, stretch: 0, offsetX: 180, offsetY: 178 });
    await nextTick();

    await wrapper.get(".content").trigger("mouseenter");
    vi.advanceTimersByTime(170);
    await nextTick();
    expect(wrapper.find(".expanded-card").exists()).toBe(true);
    // 卡片展开后主进程广播卡片态夹紧后的偏移
    emitEdgePull({ edge: null, progress: 0, stretch: 0, offsetX: 156, offsetY: 40 });
    await nextTick();

    const root = wrapper.get<HTMLElement>(".root");
    root.element.setPointerCapture = vi.fn();
    root.element.releasePointerCapture = vi.fn();

    // 在卡片左上角按下并拖动
    await wrapper.get(".card-meta").trigger("pointerdown", {
      button: 0,
      pointerId: 5,
      clientX: 330,
      clientY: 58,
      screenX: 1598,
      screenY: 920,
    });
    await root.trigger("pointermove", { pointerId: 5, screenX: 1605, screenY: 920 });
    vi.advanceTimersToNextFrame();
    await nextTick();

    // bodyLeft=232, clampedRelX=36, compactBaseOffsetX=180 => offsetX=448
    // bodyTop=0, clampedRelY=18, compactBaseOffsetY=178 => offsetY=196
    expect(move).toHaveBeenCalledExactlyOnceWith(1605 - 448, 920 - 196);
    wrapper.unmount();
  });
});
