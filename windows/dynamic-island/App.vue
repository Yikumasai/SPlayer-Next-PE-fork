<script setup lang="ts">
import { lyricFontFamily } from "@/utils/lyric/bundledFont";
import type { DynamicIslandMode, DynamicIslandSettings } from "@shared/types/settings";
import type { DynamicIslandEdgePull } from "@shared/types/window";
import type { LyricLine } from "lyric-kit";

import { DYNAMIC_ISLAND_BASE_HEIGHT } from "@shared/defaults/settings";
import DEFAULT_COVER from "@/assets/images/song.jpg";
import IslandLyricLine from "./components/IslandLyricLine.vue";
import IslandExpandedCard from "./components/IslandExpandedCard.vue";
import { pickAdvanceOnEndIndex } from "lyric-kit";
import { useNowPlayingSync } from "@windows/shared/composables/useNowPlayingSync";
import { useDragWindow } from "./composables/useDragWindow";
import { isLinux, isMac } from "@/utils/config";
import { formatArtists } from "@shared/utils/track";

const config = reactive<DynamicIslandSettings>({
  expandOnHover: true,
  scale: 1,
  fontWeight: 500,
  fontFamily: "",
  wordByWord: true,
  transition: "bounce",
  playedColor: "rgba(255, 255, 255, 1)",
  unplayedColor: "rgba(255, 255, 255, 0.5)",
  backgroundColor: "rgba(0, 0, 0, 1)",
  alwaysOnTop: true,
  snapCentered: true,
  notchFusion: false,
  doubleLine: false,
  showTranslation: false,
  useCSSDrag: false,
});

const NOTCH_WIDTH = 181;
const NOTCH_HEIGHT = 29;
const NOTCH_TOP_FILL = 3;
const SHAPE_SIDE_OVERHANG = 5;
const MIN_SHAPE_WIDTH = NOTCH_WIDTH + SHAPE_SIDE_OVERHANG * 2;
const MAX_WINDOW_WIDTH = 620;
const MAX_WINDOW_WIDTH_RATIO = 0.55;
const MIN_LYRIC_SCALE = 0.78;
const CARD_BASE_WIDTH = 340;
const CARD_BASE_HEIGHT = 178;
const CARD_SUBLINE_EXTRA = 18;
const WAYLAND_GRIP_WIDTH = 28;
const WAYLAND_CARD_EDGE_MARGIN = 4;
const HOVER_EXPAND_DELAY_MS = 148;
const HOVER_COLLAPSE_DELAY_MS = 180;
/** 非固定窗口切换卡片时为视口缩放预留的单帧缓冲（毫秒） */
const RESIZE_HANDOFF_MS = 16;
/** 贴边黑滴外翻凹弧基础耳翼尺寸（px） */
const EDGE_FILLET_BASE = 11;
/** 左右贴边拉离时为黑滴液态桥预留的非贴边侧余量（px） */
const SIDE_PEEL_ALLOWANCE = 10;
/** 黑滴液态桥最大拉扯间距（px） */
const PEEL_GAP_MAX = 8;

const { isWayland } = window.api.system;
const useFixedHostX11 = isLinux && !isWayland;
const rootRef = ref<HTMLElement | null>(null);

/* 悬停与展开控制卡片状态 */
const hovering = ref(false);
const isExpanded = ref(false);
const isSeekingCard = ref(false);

/* 窗口尺寸计算 */
const mainRowHeight = computed(() => Math.round(DYNAMIC_ISLAND_BASE_HEIGHT * config.scale));

/* 主元素尺寸 */
const padX = computed(() => Math.round(mainRowHeight.value * 0.4));
const gap = computed(() => Math.round(mainRowHeight.value * 0.25));
const coverSize = computed(() => Math.round(mainRowHeight.value * 0.65));
const coverRadius = computed(() => Math.max(6, Math.round(coverSize.value * 0.35)));
const compactBtnSize = computed(() =>
  Math.min(
    Math.max(16, mainRowHeight.value - 4),
    Math.max(22, Math.round(mainRowHeight.value * 0.72)),
  ),
);
const fontSize = computed(() => Math.max(13, Math.round(mainRowHeight.value * 0.5)));
const snapRadius = computed(() => Math.round(mainRowHeight.value * 0.6));
const shapeBottomRadius = computed(() =>
  isExpanded.value ? cardRadius.value : Math.max(14, Math.round(coverRadius.value * 2)),
);

/* 展开卡片尺寸：缩放范围柔和收敛，保证极小或极大缩放下都易点易读 */
const cardScale = computed(() => Math.min(1.25, Math.max(0.9, 0.7 + config.scale * 0.3)));
const cardRadius = computed(() => Math.round(20 * cardScale.value));

/* 副行尺寸 */
const subFontSize = computed(() => Math.max(11, Math.round(fontSize.value * 0.65)));
const subRowHeight = computed(() => Math.round(subFontSize.value * 1.2));

const { track, lyric, wordTimed, playing, liked, position, primaryIndex } = useNowPlayingSync({
  pickIndex: pickAdvanceOnEndIndex,
  logTag: "dynamic-island",
});
const cssDragEnabled = computed(() => isWayland || config.useCSSDrag);
const { isDragging, onRootPointerDown, shiftDragOffset } = useDragWindow({
  onDragStart: (offsetX, offsetY) => handleExpandedDragStart(offsetX, offsetY),
});

/* 关闭悬停展开卡片时，悬停在灵动岛中央展示快捷播放/暂停按钮 */
const showCompactPlayBtn = computed(
  () => !config.expandOnHover && hovering.value && !isDragging.value && !isExpanded.value,
);

/* 窗口模式与边缘磁吸反馈 */
const mode = ref<DynamicIslandMode>("snapped");
const edgePull = reactive<DynamicIslandEdgePull>({
  edge: null,
  progress: 0,
  stretch: 0,
  offsetX: 0,
  offsetY: 0,
});
/** 胶囊态最近一次来自主进程的边缘补偿偏移，供卡片拖拽收起时与主进程基准偏移对齐 */
let compactOffsetX = 0;
let compactOffsetY = 0;
const magneticPulse = ref<"" | "snap-top" | "snap-left" | "snap-right" | "detach">("");
let magneticPulseTimer: number | null = null;
let modeInitialized = false;
const viewportWidth = ref(Math.max(MIN_SHAPE_WIDTH, window.innerWidth || MIN_SHAPE_WIDTH));
const viewportHeight = ref(Math.max(NOTCH_HEIGHT, window.innerHeight || NOTCH_HEIGHT));
const animatedShapeWidth = ref(viewportWidth.value);
const notchFusionEnabled = computed(() => isMac && config.notchFusion && mode.value === "snapped");

/** 非刘海融合下的当前贴靠屏幕边 */
const dockEdge = computed<"top" | "left" | "right" | null>(() => {
  if (notchFusionEnabled.value) return null;
  if (mode.value === "snapped") return "top";
  if (mode.value === "snapped-left") return "left";
  if (mode.value === "snapped-right") return "right";
  return null;
});
const isSideDocked = computed(() => dockEdge.value === "left" || dockEdge.value === "right");
const edgeEar = computed(() =>
  Math.round(EDGE_FILLET_BASE * Math.min(1.3, Math.max(0.85, config.scale))),
);
const earPaddingX = computed(() => (dockEdge.value === "top" ? edgeEar.value : 0));
const earPaddingY = computed(() => (isSideDocked.value ? edgeEar.value : 0));
const peelAllowanceX = computed(() => (isSideDocked.value ? SIDE_PEEL_ALLOWANCE : 0));

/**
 * 触发一次磁吸落位或脱离的弹性动画标记
 * @param pulse - 动画类型
 */
const triggerMagneticPulse = (pulse: "snap-top" | "snap-left" | "snap-right" | "detach"): void => {
  if (magneticPulseTimer !== null) {
    window.clearTimeout(magneticPulseTimer);
    magneticPulseTimer = null;
  }
  magneticPulse.value = "";
  requestAnimationFrame(() => {
    magneticPulse.value = pulse;
    magneticPulseTimer = window.setTimeout(() => {
      magneticPulseTimer = null;
      magneticPulse.value = "";
    }, 380);
  });
};

/* 文本测量：优先使用 config.fontFamily，确保与渲染一致 */
const fontFamily = computed(() => lyricFontFamily(config.fontFamily));
const measureCtx = document.createElement("canvas").getContext("2d")!;
const measureTextWidth = (text: string, sizePx: number = fontSize.value): number => {
  const family = fontFamily.value || getComputedStyle(document.documentElement).fontFamily;
  measureCtx.font = `${config.fontWeight} ${sizePx}px ${family}`;
  return Math.ceil(measureCtx.measureText(text).width);
};

/* 艺术家显示文本 */
const artistsText = computed<string>(() => formatArtists(track.value?.artists) || "未知艺术家");

/* 当前行 */
const currentLine = computed<LyricLine | null>(() => {
  const idx = primaryIndex.value;
  if (idx < 0) return null;
  return lyric.value[idx] ?? null;
});

/* 备用文本 */
const fallbackText = computed<string>(() => {
  const t = track.value;
  if (!t) return "SPlayer Next Pro";
  return artistsText.value ? `${t.title} - ${artistsText.value}` : t.title;
});

/* 实际显示的内容 */
const displayLine = shallowRef<LyricLine | null>(null);
/* 备用文本 */
const displayFallback = ref("SPlayer Next Pro");
/* 当前行索引 */
const displayIndex = ref(-1);
/* 副行文本 */
const displaySubText = ref("");

/* 副行是否出现 */
const showSubLine = computed(() => config.doubleLine || displaySubText.value !== "");

const cardContentHeight = computed(() =>
  Math.round((CARD_BASE_HEIGHT + (showSubLine.value ? CARD_SUBLINE_EXTRA : 0)) * cardScale.value),
);

const contentHeight = computed(() =>
  isExpanded.value
    ? cardContentHeight.value
    : mainRowHeight.value + (showSubLine.value ? subRowHeight.value : 0),
);

/* 窗口高度 */
const windowHeight = computed(
  () =>
    contentHeight.value +
    (notchFusionEnabled.value ? NOTCH_HEIGHT + NOTCH_TOP_FILL : earPaddingY.value * 2),
);

// 回弹 easing cubic-bezier(0.34, 1.56, 0.64, 1) 峰值约 1.10
// 15% 留安全余量避免文本被裁
const BOUNCE_OVERSHOOT = 0.15;
const SMOOTH_OVERSHOOT = 0.15;

/* 歌词宽度 */
const rawLyricWidth = ref(measureTextWidth(displayFallback.value));
const lyricWidth = ref(rawLyricWidth.value);
const lyricOpacity = ref(1);

/* 是否正在收缩 */
const shrinking = ref(false);
/* 窗口阶段 */
let phase: "idle" | "shrinking" | "expanding" = "idle";

/* 是否已经渲染过 */
let hasPainted = false;

/* 行文本 */
const lineText = (line: LyricLine): string => line.words.map((w) => w.word).join("");

/* 计算副行文本 */
const computeSubText = (idx: number, line: LyricLine | null): string => {
  if (config.showTranslation && line?.translatedLyric) return line.translatedLyric;
  if (!config.doubleLine || idx < 0) return "";
  const next = lyric.value[idx + 1];
  return next ? lineText(next) : "";
};

/* 计算目标宽度 */
const measureTarget = (): number => {
  const line = currentLine.value;
  const mainText = line ? lineText(line) : fallbackText.value;
  const mainPx = Math.max(1, measureTextWidth(mainText));
  const subText = computeSubText(primaryIndex.value, line);
  const subPx = subText ? measureTextWidth(subText, subFontSize.value) : 0;
  return Math.max(mainPx, subPx);
};

/**
 * 按屏幕限制内容宽度，X11 下为大字号歌词预留更多空间
 * @returns 内容最大宽度（逻辑像素）
 */
const getRendererWindowLimit = (): number => {
  const limit = useFixedHostX11
    ? Math.round(MAX_WINDOW_WIDTH * Math.max(1, config.scale))
    : MAX_WINDOW_WIDTH;
  return Math.max(
    MIN_SHAPE_WIDTH,
    Math.min(limit, Math.floor(window.screen.width * MAX_WINDOW_WIDTH_RATIO)),
  );
};

const fixedContentWidth = computed(
  () =>
    padX.value +
    coverSize.value +
    gap.value +
    (isWayland ? WAYLAND_GRIP_WIDTH + Math.round(padX.value * 0.5) : padX.value),
);
const shapeExtraWidth = computed(() => (notchFusionEnabled.value ? SHAPE_SIDE_OVERHANG * 2 : 0));

const cardWidth = computed(() =>
  Math.max(
    MIN_SHAPE_WIDTH,
    Math.min(
      getRendererWindowLimit() - shapeExtraWidth.value,
      Math.round(CARD_BASE_WIDTH * cardScale.value),
    ),
  ),
);

const maxLyricSlotWidth = computed(() => {
  const windowLimit = getRendererWindowLimit();
  const currentWindowWidth = Math.max(MIN_SHAPE_WIDTH, viewportWidth.value);
  return Math.max(
    1,
    Math.min(windowLimit, currentWindowWidth) - fixedContentWidth.value - shapeExtraWidth.value,
  );
});

/**
 * 将歌词槽限制在固定窗口内，保留原始测量宽度供文字缩放使用
 * @param lyricPx - 歌词和副行的最大测量宽度
 * @returns 歌词槽的实际宽度
 */
const getLyricSlotWidth = (lyricPx: number): number => {
  const width = Math.max(1, Math.round(lyricPx));
  return useFixedHostX11 || notchFusionEnabled.value
    ? Math.min(width, maxLyricSlotWidth.value)
    : width;
};

/**
 * 计算指定展开状态下不含透明动画留白的实际可见主体宽度
 * @param lyricPx - 歌词槽测量宽度
 * @param expanded - 是否按展开卡片计算
 * @returns 可见主体宽度（px）
 */
const computeVisibleWidthFor = (lyricPx: number, expanded: boolean): number => {
  if (expanded) {
    return Math.max(
      notchFusionEnabled.value ? MIN_SHAPE_WIDTH : 1,
      cardWidth.value + shapeExtraWidth.value + earPaddingX.value * 2,
    );
  }
  return Math.max(
    notchFusionEnabled.value ? MIN_SHAPE_WIDTH : 1,
    fixedContentWidth.value + lyricPx + shapeExtraWidth.value + earPaddingX.value * 2,
  );
};

/**
 * 计算指定展开状态下的宿主窗口宽度
 * @param lyricPx - 歌词槽测量宽度
 * @param expanded - 是否按展开卡片计算
 * @returns 宿主窗口宽度（px）
 */
const computeWindowWidthFor = (lyricPx: number, expanded: boolean): number => {
  if (expanded) {
    return Math.max(
      notchFusionEnabled.value ? MIN_SHAPE_WIDTH : 1,
      cardWidth.value + shapeExtraWidth.value + earPaddingX.value * 2 + peelAllowanceX.value,
    );
  }
  const overshoot =
    config.transition === "bounce"
      ? BOUNCE_OVERSHOOT
      : config.transition === "smooth" && !notchFusionEnabled.value
        ? SMOOTH_OVERSHOOT
        : 0;
  const overshootExtra = Math.max(Math.ceil(lyricPx * overshoot), peelAllowanceX.value);
  return Math.max(
    notchFusionEnabled.value ? MIN_SHAPE_WIDTH : 1,
    fixedContentWidth.value +
      lyricPx +
      overshootExtra +
      shapeExtraWidth.value +
      earPaddingX.value * 2,
  );
};

/**
 * 计算指定展开状态下的宿主窗口高度
 * @param expanded - 是否按展开卡片计算
 * @returns 宿主窗口高度（px）
 */
const computeWindowHeightFor = (expanded: boolean): number => {
  const bodyH = expanded
    ? cardContentHeight.value
    : mainRowHeight.value + (showSubLine.value ? subRowHeight.value : 0);
  return bodyH + (notchFusionEnabled.value ? NOTCH_HEIGHT + NOTCH_TOP_FILL : earPaddingY.value * 2);
};

/**
 * 根据当前展开状态计算可见区域宽度
 * @param lyricPx - 歌词槽宽度
 * @returns 不含透明留白的主体宽度
 */
const computeVisibleWidth = (lyricPx: number): number =>
  computeVisibleWidthFor(lyricPx, isExpanded.value);

/**
 * 根据当前展开状态计算窗口所需宽度
 * @param lyricPx - 歌词槽宽度
 * @returns 含动画留白的窗口宽度
 */
const computeWindowWidth = (lyricPx: number): number =>
  computeWindowWidthFor(lyricPx, isExpanded.value);

/**
 * 向主进程上报窗口尺寸，仅当可见宽度小于窗口宽度时附带 visibleWidth
 * @param targetWidth - 目标宿主窗口宽度
 * @param nextHeight - 可选的目标高度
 * @param visibleWidth - 实际可见主体宽度
 */
const sendWindowResize = (
  targetWidth: number,
  nextHeight: number | undefined,
  visibleWidth: number,
): void => {
  if (visibleWidth < targetWidth) {
    window.api.dynamicIsland.resize(targetWidth, nextHeight, visibleWidth);
  } else if (nextHeight !== undefined) {
    window.api.dynamicIsland.resize(targetWidth, nextHeight);
  } else {
    window.api.dynamicIsland.resize(targetWidth);
  }
};

/* 记录最近一次已随 resize 原子同步给主进程的高度，避免重复发 setHeight */
let lastSyncedHeight: number | null = null;

/** 原生 Wayland 宿主高度：固定容纳当前模式下的最大内容高度，避免展开/收起缩放窗口导致 KWin 重定位 */
const waylandHostHeight = computed(() =>
  config.expandOnHover
    ? Math.round((CARD_BASE_HEIGHT + CARD_SUBLINE_EXTRA) * cardScale.value)
    : mainRowHeight.value + subRowHeight.value,
);
let waylandHostWidth = 0;
let lastWaylandHostWidth = 0;
let lastWaylandHostHeight = 0;

/**
 * 原生 Wayland 下保持宿主窗口不随展开/收起缩小，仅用 setShape 同步可见与可交互区域
 * @param visibleWidth - 当前可见胶囊或卡片的宽度
 * @param visibleHeight - 当前可见胶囊或卡片的高度
 */
const syncWaylandRegion = (visibleWidth: number, visibleHeight: number): void => {
  const minWidth = Math.max(visibleWidth, config.expandOnHover ? cardWidth.value : 0);
  if (minWidth > waylandHostWidth) waylandHostWidth = minWidth;
  const hostHeight = Math.max(visibleHeight, waylandHostHeight.value);
  if (waylandHostWidth !== lastWaylandHostWidth || hostHeight !== lastWaylandHostHeight) {
    lastWaylandHostWidth = waylandHostWidth;
    lastWaylandHostHeight = hostHeight;
    window.api.dynamicIsland.resize(waylandHostWidth, hostHeight);
  }
  window.api.dynamicIsland.setShape(visibleWidth, visibleHeight);
};

/** X11 窗口尺寸只依赖屏幕与缩放，避免换句时 KWin 先移动窗口、再绘制新视口 */
const x11HostWidth = computed(
  () => getRendererWindowLimit() + edgeEar.value * 2 + SIDE_PEEL_ALLOWANCE,
);
const x11HostHeight = computed(
  () => Math.round((CARD_BASE_HEIGHT + CARD_SUBLINE_EXTRA) * cardScale.value) + edgeEar.value * 2,
);

/**
 * 同步宿主和可点击区域，X11 换句只更新可见尺寸
 * @param lyricPx - 歌词测量宽度
 * @param syncHeight - 是否同步窗口高度
 * @param immediate - 是否跳过延迟缩窗
 */
const resizeWindow = (lyricPx: number, syncHeight = false, immediate = false): void => {
  if (useFixedHostX11) {
    lastSyncedHeight = windowHeight.value;
    const visibleWidth = computeVisibleWidth(getLyricSlotWidth(lyricPx));
    window.api.dynamicIsland.resize(
      x11HostWidth.value,
      x11HostHeight.value,
      visibleWidth,
      windowHeight.value,
    );
    return;
  }
  const targetWidth = computeWindowWidth(lyricPx);
  const visibleWidth = computeVisibleWidth(lyricPx);
  if (isWayland) {
    if (pendingWindowShrinkTimer !== null) {
      window.clearTimeout(pendingWindowShrinkTimer);
      pendingWindowShrinkTimer = null;
    }
    syncWaylandRegion(targetWidth, windowHeight.value);
    return;
  }
  const nextHeight = syncHeight ? windowHeight.value : undefined;
  if (config.transition === "smooth" && !notchFusionEnabled.value) {
    if (pendingWindowShrinkTimer !== null) {
      window.clearTimeout(pendingWindowShrinkTimer);
      pendingWindowShrinkTimer = null;
    }
    if (immediate) {
      if (nextHeight !== undefined) lastSyncedHeight = nextHeight;
      window.api.dynamicIsland.setShape(null);
      sendWindowResize(targetWidth, nextHeight, visibleWidth);
      return;
    }
    const currentWidth = Math.max(1, viewportWidth.value);
    if (targetWidth >= currentWidth) {
      if (nextHeight !== undefined) lastSyncedHeight = nextHeight;
      window.api.dynamicIsland.setShape(null);
      sendWindowResize(targetWidth, nextHeight, visibleWidth);
    } else {
      pendingWindowShrinkTimer = window.setTimeout(() => {
        pendingWindowShrinkTimer = null;
        if (config.transition === "smooth" && !notchFusionEnabled.value && !isExpanded.value) {
          if (!isDragging.value) {
            window.api.dynamicIsland.setShape(null);
            sendWindowResize(targetWidth, undefined, visibleWidth);
          } else {
            window.api.dynamicIsland.setShape(targetWidth);
          }
        }
      }, 520);
    }
    return;
  }
  window.api.dynamicIsland.setShape(null);
  if (!notchFusionEnabled.value) {
    if (pendingWindowShrinkTimer !== null) {
      window.clearTimeout(pendingWindowShrinkTimer);
      pendingWindowShrinkTimer = null;
    }
    if (nextHeight !== undefined) lastSyncedHeight = nextHeight;
    sendWindowResize(targetWidth, nextHeight, visibleWidth);
    return;
  }

  const currentWidth = Math.max(MIN_SHAPE_WIDTH, viewportWidth.value);
  if (targetWidth >= currentWidth) {
    if (pendingWindowShrinkTimer !== null) {
      window.clearTimeout(pendingWindowShrinkTimer);
      pendingWindowShrinkTimer = null;
    }
    if (nextHeight !== undefined) lastSyncedHeight = nextHeight;
    sendWindowResize(targetWidth, nextHeight, visibleWidth);
    requestAnimationFrame(() => {
      animatedShapeWidth.value = targetWidth;
    });
    return;
  }

  animatedShapeWidth.value = targetWidth;
  if (pendingWindowShrinkTimer !== null) {
    window.clearTimeout(pendingWindowShrinkTimer);
  }
  pendingWindowShrinkTimer = window.setTimeout(() => {
    pendingWindowShrinkTimer = null;
    if (notchFusionEnabled.value) {
      window.api.dynamicIsland.resize(targetWidth);
    }
  }, 520);
};

const applyMeasuredWidth = (targetPx: number, syncHeight = false): void => {
  rawLyricWidth.value = targetPx;
  lyricWidth.value = getLyricSlotWidth(targetPx);
  resizeWindow(targetPx, syncHeight);
};

const truncateTextToWidth = (text: string, maxWidth: number, sizePx: number): string => {
  if (!text || measureTextWidth(text, sizePx) <= maxWidth) return text;
  const ellipsis = "...";
  const ellipsisWidth = measureTextWidth(ellipsis, sizePx);
  if (maxWidth <= ellipsisWidth) return ellipsis;

  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measureTextWidth(`${text.slice(0, mid)}${ellipsis}`, sizePx) <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return `${text.slice(0, low)}${ellipsis}`;
};

/* 同步紧凑态歌词快照 */
const syncDisplayLyric = (): void => {
  displayLine.value = currentLine.value;
  displayFallback.value = fallbackText.value;
  displayIndex.value = primaryIndex.value;
  displaySubText.value = computeSubText(primaryIndex.value, currentLine.value);
};

/* 立即应用 */
const applyImmediate = (): void => {
  syncDisplayLyric();
  const targetPx = measureTarget();
  shrinking.value = false;
  lyricOpacity.value = 1;
  applyMeasuredWidth(targetPx);
  phase = "expanding";
};

/* 开始交换动画 */
const startSwapAnimation = (): void => {
  phase = "shrinking";
  shrinking.value = true;
  lyricWidth.value = 0;
  lyricOpacity.value = 0;
};

/** 直接换行并朝新宽度过渡，避免换句时出现空帧 */
const startSmoothAnimation = (): void => {
  syncDisplayLyric();
  applyMeasuredWidth(measureTarget());
  phase = "idle";
};

/* 歌词过渡结束 */
const onLyricTransitionEnd = (event: TransitionEvent): void => {
  if (event.propertyName !== "width" || isExpanded.value) return;
  if (phase === "shrinking") {
    syncDisplayLyric();
    const targetPx = measureTarget();
    rawLyricWidth.value = targetPx;
    resizeWindow(targetPx);
    /* 双 rAF 先让 class 切换使 transition 规则换到展开，下一帧再设新宽度才能正确触发过渡 */
    requestAnimationFrame(() => {
      if (phase !== "shrinking" || isExpanded.value) return;
      shrinking.value = false;
      requestAnimationFrame(() => {
        if (phase !== "shrinking" || isExpanded.value) return;
        phase = "expanding";
        lyricOpacity.value = 1;
        lyricWidth.value = getLyricSlotWidth(targetPx);
      });
    });
  } else if (phase === "expanding") {
    phase = "idle";
  }
};

/* 悬停展开与收起定时器，以及防闪屏的两阶段尺寸交接定时器 */
let hoverExpandTimer: number | null = null;
let hoverCollapseTimer: number | null = null;
let pendingExpandTimer: number | null = null;
let pendingExpandTargetHeight = 0;
let pendingCollapseResizeTimer: number | null = null;
let expandedPreResized = false;
let collapsedPreResized = false;

/**
 * 取消正在等待扩窗的卡片展开操作
 * @param restoreCompactSize - 是否恢复紧凑状态的窗口尺寸
 */
const cancelPendingExpand = (restoreCompactSize = false): void => {
  if (pendingExpandTimer === null) return;
  window.clearTimeout(pendingExpandTimer);
  pendingExpandTimer = null;
  pendingExpandTargetHeight = 0;
  expandedPreResized = false;
  if (restoreCompactSize && !isExpanded.value) {
    resizeWindow(rawLyricWidth.value, true, true);
  }
};

/** 取消进行中的收起缩窗交接 */
const cancelPendingCollapseResize = (): void => {
  if (pendingCollapseResizeTimer === null) return;
  window.clearTimeout(pendingCollapseResizeTimer);
  pendingCollapseResizeTimer = null;
};

/** 清理悬停展开与收起定时器 */
const clearHoverTimers = (): void => {
  if (hoverExpandTimer !== null) {
    window.clearTimeout(hoverExpandTimer);
    hoverExpandTimer = null;
  }
  if (hoverCollapseTimer !== null) {
    window.clearTimeout(hoverCollapseTimer);
    hoverCollapseTimer = null;
  }
  cancelPendingExpand(false);
  cancelPendingCollapseResize();
};

/** 完成展开卡片切换（在扩窗到位或单帧缓冲后触发，避免卡片被旧小窗裁切闪屏） */
const commitPendingExpand = (): void => {
  if (pendingExpandTimer === null) return;
  window.clearTimeout(pendingExpandTimer);
  pendingExpandTimer = null;
  pendingExpandTargetHeight = 0;
  if (hovering.value && config.expandOnHover && !isDragging.value) {
    expandedPreResized = true;
    isExpanded.value = true;
  } else {
    expandedPreResized = false;
    resizeWindow(rawLyricWidth.value, true, true);
  }
};

/** 固定尺寸的窗口直接展开卡片，其他窗口先扩到卡片尺寸 */
const beginExpandHandoff = (): void => {
  if (isWayland || useFixedHostX11) {
    isExpanded.value = true;
    return;
  }
  cancelPendingCollapseResize();
  syncDisplayLyric();
  const cardWinW = computeWindowWidthFor(rawLyricWidth.value, true);
  const cardVisW = computeVisibleWidthFor(rawLyricWidth.value, true);
  const cardWinH = computeWindowHeightFor(true);
  lastSyncedHeight = cardWinH;
  pendingExpandTargetHeight = cardWinH;
  if (pendingWindowShrinkTimer !== null) {
    window.clearTimeout(pendingWindowShrinkTimer);
    pendingWindowShrinkTimer = null;
  }
  if (config.transition === "smooth" && !notchFusionEnabled.value) {
    window.api.dynamicIsland.setShape(null);
  }
  sendWindowResize(cardWinW, cardWinH, cardVisW);
  pendingExpandTimer = window.setTimeout(commitPendingExpand, RESIZE_HANDOFF_MS);
};

/**
 * 收起控制卡片并同步回胶囊尺寸
 * @param immediateResize - 是否跳过单帧缓冲立即同步胶囊尺寸（拖动收起时使用）
 */
const beginCollapseHandoff = (immediateResize = false): void => {
  if (!isExpanded.value) return;
  syncDisplayLyric();
  const targetPx = measureTarget();
  rawLyricWidth.value = targetPx;
  lyricWidth.value = getLyricSlotWidth(targetPx);
  isExpanded.value = false;
  if (immediateResize) {
    cancelPendingCollapseResize();
    collapsedPreResized = true;
    resizeWindow(targetPx, true, true);
    return;
  }
  if (isWayland || useFixedHostX11) return;
  cancelPendingCollapseResize();
  pendingCollapseResizeTimer = window.setTimeout(() => {
    pendingCollapseResizeTimer = null;
    if (!isExpanded.value) {
      resizeWindow(rawLyricWidth.value, true, true);
    }
  }, RESIZE_HANDOFF_MS);
};

/**
 * 计算当前停靠模式下胶囊态在主进程中的基准补偿偏移
 * @param compactVisibleW - 胶囊可见宽度
 * @param compactVisibleH - 胶囊可见高度
 * @param compactWinW - 胶囊对应的宿主窗口宽度
 * @param compactWinH - 胶囊对应的宿主窗口高度
 * @returns 主进程拖动启动时将读取的基准水平与垂直偏移
 */
const getCompactDragBaseOffsets = (
  compactVisibleW: number,
  compactVisibleH: number,
  compactWinW: number,
  compactWinH: number,
): { offsetX: number; offsetY: number } => {
  if (mode.value === "floating") {
    const maxSide = Math.max(0, Math.round((compactWinW - compactVisibleW) / 2));
    return {
      offsetX: Math.max(-maxSide, Math.min(maxSide, compactOffsetX)),
      offsetY: Math.max(0, Math.min(compactWinH - compactVisibleH, compactOffsetY)),
    };
  }
  if (isSideDocked.value) {
    const maxVertical = Math.max(0, Math.round((compactWinH - compactVisibleH) / 2));
    return {
      offsetX: 0,
      offsetY: Math.max(-maxVertical, Math.min(maxVertical, compactOffsetY)),
    };
  }
  return { offsetX: 0, offsetY: 0 };
};

/**
 * 在展开卡片上开始拖动时立即收起为胶囊，并将抓取点重锚定到胶囊内部安全区域
 * 避免偏离中心拖动时卡片缩为胶囊后与光标拉出较大距离
 * @param grabX - 按下时指针在当前窗口内的横坐标
 * @param grabY - 按下时指针在当前窗口内的纵坐标
 * @returns 收起为胶囊后的新窗口内抓取偏移；未展开时返回 undefined
 */
const handleExpandedDragStart = (
  grabX: number,
  grabY: number,
): { offsetX: number; offsetY: number } | undefined => {
  if (!isExpanded.value) return undefined;
  clearHoverTimers();

  const oldWinW = useFixedHostX11 ? x11HostWidth.value : viewportWidth.value;
  const oldWinH = useFixedHostX11 ? x11HostHeight.value : viewportHeight.value;
  const oldCardW = cardWidth.value;
  const oldCardH = cardContentHeight.value;
  const oldCardLeft =
    dockEdge.value === "left"
      ? 0
      : dockEdge.value === "right"
        ? Math.max(0, oldWinW - oldCardW)
        : Math.round((oldWinW - oldCardW) / 2);
  const oldCardTop = isSideDocked.value
    ? Math.round((oldWinH - oldCardH) / 2)
    : notchFusionEnabled.value
      ? NOTCH_HEIGHT + NOTCH_TOP_FILL
      : 0;
  const oldCardVisualLeft = oldCardLeft + (dockEdge.value ? 0 : edgePull.offsetX);
  const oldCardVisualTop =
    oldCardTop + (dockEdge.value === "top" || notchFusionEnabled.value ? 0 : edgePull.offsetY);

  syncDisplayLyric();
  const targetPx = measureTarget();
  const slotPx = getLyricSlotWidth(targetPx);
  const compactVisibleW = computeVisibleWidthFor(slotPx, false);
  const compactVisibleH = computeWindowHeightFor(false);
  const compactBodyW = Math.max(1, compactVisibleW - earPaddingX.value * 2);
  const compactBodyH = mainRowHeight.value + (showSubLine.value ? subRowHeight.value : 0);
  const compactWinW = useFixedHostX11 ? x11HostWidth.value : computeWindowWidthFor(targetPx, false);
  const compactWinH = useFixedHostX11 ? x11HostHeight.value : compactVisibleH;

  const bodyLeft =
    dockEdge.value === "left"
      ? 0
      : dockEdge.value === "right"
        ? Math.max(0, compactWinW - compactBodyW)
        : Math.round((compactWinW - compactBodyW) / 2);
  const bodyTop = isSideDocked.value
    ? Math.round((compactWinH - compactBodyH) / 2)
    : notchFusionEnabled.value
      ? NOTCH_HEIGHT + NOTCH_TOP_FILL
      : 0;

  let mappedRelX: number;
  if (dockEdge.value === "left") {
    mappedRelX = grabX - oldCardVisualLeft;
  } else if (dockEdge.value === "right") {
    mappedRelX = compactBodyW - (oldCardVisualLeft + oldCardW - grabX);
  } else {
    mappedRelX = compactBodyW / 2 + (grabX - (oldCardVisualLeft + oldCardW / 2));
  }

  const mappedRelY = isSideDocked.value
    ? compactBodyH / 2 + (grabY - (oldCardVisualTop + oldCardH / 2))
    : grabY - oldCardVisualTop;

  const safePadX = Math.min(36, Math.round(compactBodyW * 0.3));
  const safePadY = Math.round(compactBodyH * 0.35);
  const clampedRelX = Math.max(safePadX, Math.min(compactBodyW - safePadX, Math.round(mappedRelX)));
  const clampedRelY = Math.max(safePadY, Math.min(compactBodyH - safePadY, Math.round(mappedRelY)));
  const baseOffsets = getCompactDragBaseOffsets(
    compactVisibleW,
    compactVisibleH,
    compactWinW,
    compactWinH,
  );

  beginCollapseHandoff(true);
  return {
    offsetX: bodyLeft + clampedRelX + baseOffsets.offsetX,
    offsetY: bodyTop + clampedRelY + baseOffsets.offsetY,
  };
};

/** 按当前悬停、拖拽与进度拖动状态调度控制卡片的展开或收起 */
const syncExpandState = (): void => {
  if (!config.expandOnHover) {
    clearHoverTimers();
    beginCollapseHandoff();
    return;
  }
  if (hovering.value) {
    if (hoverCollapseTimer !== null) {
      window.clearTimeout(hoverCollapseTimer);
      hoverCollapseTimer = null;
    }
    if (isDragging.value && !isExpanded.value) {
      if (hoverExpandTimer !== null) {
        window.clearTimeout(hoverExpandTimer);
        hoverExpandTimer = null;
      }
      cancelPendingExpand(true);
      return;
    }
    if (!isExpanded.value && hoverExpandTimer === null && pendingExpandTimer === null) {
      hoverExpandTimer = window.setTimeout(() => {
        hoverExpandTimer = null;
        if (hovering.value && config.expandOnHover && !isDragging.value) {
          beginExpandHandoff();
        }
      }, HOVER_EXPAND_DELAY_MS);
    }
    return;
  }

  if (hoverExpandTimer !== null) {
    window.clearTimeout(hoverExpandTimer);
    hoverExpandTimer = null;
  }
  cancelPendingExpand(true);
  if (isExpanded.value && !isSeekingCard.value && hoverCollapseTimer === null) {
    hoverCollapseTimer = window.setTimeout(() => {
      hoverCollapseTimer = null;
      if (!hovering.value && !isSeekingCard.value) {
        beginCollapseHandoff();
      }
    }, HOVER_COLLAPSE_DELAY_MS);
  }
};

watch([hovering, () => config.expandOnHover, isDragging, isSeekingCard], syncExpandState);

watch(isExpanded, (expanded) => {
  shrinking.value = false;
  lyricOpacity.value = 1;
  phase = "idle";
  if (expanded) {
    syncDisplayLyric();
    if (expandedPreResized) {
      expandedPreResized = false;
      return;
    }
    resizeWindow(rawLyricWidth.value, true, true);
    return;
  }
  syncDisplayLyric();
  const targetPx = measureTarget();
  rawLyricWidth.value = targetPx;
  lyricWidth.value = getLyricSlotWidth(targetPx);
  if (collapsedPreResized) {
    collapsedPreResized = false;
    return;
  }
  if (isWayland || pendingCollapseResizeTimer === null) {
    resizeWindow(targetPx, true, true);
  }
});

/* 开关切换后立即重算副行 + 同步窗口宽度，不走 swap 动画 */
watch([() => config.doubleLine, () => config.showTranslation], () => {
  displaySubText.value = computeSubText(displayIndex.value, displayLine.value);
  if (isExpanded.value || phase !== "idle") return;
  applyMeasuredWidth(measureTarget());
});

/** 字体载入或样式变化后，按实际字形宽度更新窗口 */
const refreshTextWidth = (): void => {
  if (isExpanded.value) {
    resizeWindow(rawLyricWidth.value);
    return;
  }
  if (phase === "idle") applyMeasuredWidth(measureTarget());
};
watch([() => config.scale, () => config.fontWeight, fontFamily], refreshTextWidth);

watch(mode, (next, prev) => {
  if (next === prev) return;
  if (modeInitialized) {
    if (prev === "floating" && next === "snapped") triggerMagneticPulse("snap-top");
    else if (prev === "floating" && next === "snapped-left") triggerMagneticPulse("snap-left");
    else if (prev === "floating" && next === "snapped-right") triggerMagneticPulse("snap-right");
    else if (prev !== "floating" && next === "floating") triggerMagneticPulse("detach");
  }
  if (
    isDragging.value &&
    (prev === "snapped-left" || prev === "snapped-right") &&
    next === "floating"
  ) {
    // 侧边脱离后上下耳翼消失，主体顶边相对可见框上移 edgeEar，补偿拖动抓取纵坐标
    shiftDragOffset(0, -edgeEar.value);
  }
  if (!isDragging.value) {
    resizeWindow(rawLyricWidth.value, true);
  }
});

watch(isDragging, (dragging, wasDragging) => {
  if (!dragging && wasDragging && !isWayland) {
    resizeWindow(rawLyricWidth.value, true);
  }
});

watch(notchFusionEnabled, () => {
  if (isExpanded.value) {
    resizeWindow(rawLyricWidth.value);
    return;
  }
  if (phase !== "idle") return;
  applyMeasuredWidth(measureTarget());
});

/* 歌词变化 */
watch([currentLine, fallbackText], () => {
  const newLine = currentLine.value;
  const changed = newLine
    ? displayIndex.value !== primaryIndex.value
    : displayFallback.value !== fallbackText.value;
  if (!changed) return;
  if (isExpanded.value) {
    syncDisplayLyric();
    rawLyricWidth.value = measureTarget();
    return;
  }
  // X11 直接衔接新旧歌词，回弹由歌词槽自身的宽度过渡完成
  if (useFixedHostX11 || config.transition === "smooth") {
    startSmoothAnimation();
    return;
  }
  // 正在缩，等 transitionend 时自然会用最新数据
  if (phase === "shrinking") return;
  // 首次 paint 尚未完成或 lyricWidth 已经为 0 → 跳过 shrink 直接展开
  if (!hasPainted || lyricWidth.value === 0) {
    applyImmediate();
    return;
  }
  startSwapAnimation();
});

watch(
  () => config.transition,
  () => {
    shrinking.value = false;
    lyricOpacity.value = 1;
    phase = "idle";
    if (isExpanded.value) {
      resizeWindow(rawLyricWidth.value);
      return;
    }
    startSmoothAnimation();
  },
);

const lyricScale = computed(() => {
  if (!notchFusionEnabled.value) return 1;
  const rawWidth = Math.max(1, rawLyricWidth.value);
  const slotWidth = Math.max(1, lyricWidth.value);
  return Math.max(MIN_LYRIC_SCALE, Math.min(1, slotWidth / rawWidth));
});

const lyricLayoutWidth = computed(() =>
  Math.max(1, Math.floor(Math.max(1, lyricWidth.value) / lyricScale.value)),
);

const displayMainText = computed(() =>
  displayLine.value ? lineText(displayLine.value) : displayFallback.value,
);

const lyricContentKey = computed(() =>
  displayLine.value ? `line-${displayIndex.value}` : `fallback-${displayFallback.value}`,
);

const fittedMainText = computed(() =>
  notchFusionEnabled.value
    ? truncateTextToWidth(displayMainText.value, lyricLayoutWidth.value, fontSize.value)
    : displayMainText.value,
);

const mainTextTruncated = computed(() => fittedMainText.value !== displayMainText.value);

const fittedDisplayLine = computed<LyricLine | null>(() => {
  const line = displayLine.value;
  if (!line || !mainTextTruncated.value) return line;
  return {
    ...line,
    words: [
      {
        startTime: line.startTime,
        endTime: line.endTime,
        word: fittedMainText.value,
      },
    ],
  };
});

const fittedSubText = computed(() =>
  notchFusionEnabled.value
    ? truncateTextToWidth(displaySubText.value, lyricLayoutWidth.value, subFontSize.value)
    : displaySubText.value,
);

const shapeWidth = computed(() =>
  Math.max(
    MIN_SHAPE_WIDTH,
    Math.round(notchFusionEnabled.value ? animatedShapeWidth.value : viewportWidth.value),
  ),
);
const shapeHeight = computed(() => Math.max(windowHeight.value, Math.round(viewportHeight.value)));

const notchPath = computed(() => {
  const width = shapeWidth.value;
  const height = shapeHeight.value;
  const overhang = Math.min(SHAPE_SIDE_OVERHANG, width / 4);
  const bodyLeft = overhang;
  const bodyRight = width - overhang;
  const topArc = Math.min(overhang, height / 4);
  const bottomRadius = Math.min(shapeBottomRadius.value, width / 2, height / 2);

  return [
    "M 0 0",
    `L ${width} 0`,
    `Q ${bodyRight} 0 ${bodyRight} ${topArc}`,
    `L ${bodyRight} ${height - bottomRadius}`,
    `Q ${bodyRight} ${height} ${bodyRight - bottomRadius} ${height}`,
    `L ${bodyLeft + bottomRadius} ${height}`,
    `Q ${bodyLeft} ${height} ${bodyLeft} ${height - bottomRadius}`,
    `L ${bodyLeft} ${topArc}`,
    `Q ${bodyLeft} 0 0 0`,
    "Z",
  ].join(" ");
});

/** 左右贴边拉离时黑滴液态桥宽度（px） */
const peelGapPx = computed(() =>
  isSideDocked.value && edgePull.stretch > 0 ? Math.round(edgePull.stretch * PEEL_GAP_MAX) : 0,
);

/** 左右贴边拉离时的黑滴液态桥 SVG 路径（高 = contentHeight + 2 * edgeEar，宽 = peelGapPx + 2） */
const sidePeelNeckPath = computed(() => {
  const gapPx = peelGapPx.value;
  if (!isSideDocked.value || gapPx <= 0) return "";
  const ear = edgeEar.value;
  const h = contentHeight.value + ear * 2;
  const w = gapPx + 2;
  const s = edgePull.stretch;
  const pinch = Math.round(s * Math.min(7, contentHeight.value * 0.16) * 10) / 10;
  const bezelInset = Math.round(ear * 0.35 * s * 10) / 10;
  if (dockEdge.value === "left") {
    return [
      `M 0 ${bezelInset}`,
      `C 0 ${ear + pinch} ${w * 0.55} ${ear + pinch} ${w} ${ear}`,
      `L ${w} ${h - ear}`,
      `C ${w * 0.55} ${h - ear - pinch} 0 ${h - ear - pinch} 0 ${h - bezelInset}`,
      "Z",
    ].join(" ");
  }
  return [
    `M ${w} ${bezelInset}`,
    `C ${w} ${ear + pinch} ${w * 0.45} ${ear + pinch} 0 ${ear}`,
    `L 0 ${h - ear}`,
    `C ${w * 0.45} ${h - ear - pinch} ${w} ${h - ear - pinch} ${w} ${h - bezelInset}`,
    "Z",
  ].join(" ");
});

/** 贴边或接近边缘时的动态圆角（模拟液滴贴近边缘时面向边缘一侧平滑压扁融合） */
const dynamicBorderRadius = computed(() => {
  const fullR = isExpanded.value ? cardRadius.value : Math.round(contentHeight.value / 2);
  const edgeR = isExpanded.value ? cardRadius.value : Math.min(snapRadius.value, fullR);
  if (dockEdge.value === "top") {
    const topR = Math.round(edgeR * 0.2 * edgePull.stretch);
    return `${topR}px ${topR}px ${edgeR}px ${edgeR}px`;
  }
  if (dockEdge.value === "left") {
    const leftR = Math.round(edgeR * 0.2 * edgePull.stretch);
    return `${leftR}px ${edgeR}px ${edgeR}px ${leftR}px`;
  }
  if (dockEdge.value === "right") {
    const rightR = Math.round(edgeR * 0.2 * edgePull.stretch);
    return `${edgeR}px ${rightR}px ${rightR}px ${edgeR}px`;
  }
  if (edgePull.edge && edgePull.progress > 0) {
    const flatR = Math.round(fullR * (1 - edgePull.progress * 0.85));
    if (edgePull.edge === "left") return `${flatR}px ${fullR}px ${fullR}px ${flatR}px`;
    if (edgePull.edge === "right") return `${fullR}px ${flatR}px ${flatR}px ${fullR}px`;
    if (edgePull.edge === "top") return `${flatR}px ${flatR}px ${fullR}px ${fullR}px`;
  }
  return `${fullR}px`;
});

/** 拖拽接近边缘或拉离边缘时的主体黑滴形变样式 */
const contentMotionStyle = computed<Record<string, string>>(() => {
  if (notchFusionEnabled.value) return {};
  const style: Record<string, string> = {
    borderRadius: dynamicBorderRadius.value,
  };
  const ty = edgePull.offsetY;
  if (dockEdge.value) {
    if (edgePull.stretch > 0) {
      const s = edgePull.stretch;
      if (dockEdge.value === "left") {
        style.transformOrigin = "left center";
        style.transform = `translate(${peelGapPx.value}px, ${ty}px) scaleX(${(1 - s * 0.02).toFixed(4)}) scaleY(${(1 - s * 0.015).toFixed(4)})`;
      } else if (dockEdge.value === "right") {
        style.transformOrigin = "right center";
        style.transform = `translate(${-peelGapPx.value}px, ${ty}px) scaleX(${(1 - s * 0.02).toFixed(4)}) scaleY(${(1 - s * 0.015).toFixed(4)})`;
      } else {
        style.transformOrigin = "center top";
        style.transform = `scaleY(${(1 + s * 0.06).toFixed(4)}) scaleX(${(1 - s * 0.025).toFixed(4)})`;
      }
      return style;
    }
    if (ty !== 0) style.transform = `translateY(${ty}px)`;
    return style;
  }
  const tx = edgePull.offsetX;
  if (tx !== 0 || ty !== 0 || (edgePull.edge && edgePull.progress > 0)) {
    const p = edgePull.progress;
    if (edgePull.edge === "left") {
      style.transformOrigin = "left center";
      style.transform = `translate(${tx}px, ${ty}px) scaleX(${(1 + p * 0.035).toFixed(4)}) scaleY(${(1 - p * 0.012).toFixed(4)})`;
    } else if (edgePull.edge === "right") {
      style.transformOrigin = "right center";
      style.transform = `translate(${tx}px, ${ty}px) scaleX(${(1 + p * 0.035).toFixed(4)}) scaleY(${(1 - p * 0.012).toFixed(4)})`;
    } else if (edgePull.edge === "top") {
      style.transformOrigin = "center top";
      style.transform = `translate(${tx}px, ${ty}px) scaleY(${(1 + p * 0.04).toFixed(4)}) scaleX(${(1 - p * 0.012).toFixed(4)})`;
    } else {
      style.transform = `translate(${tx}px, ${ty}px)`;
    }
  }
  return style;
});

/** 顶部黑滴耳翼在下拉拉离时的收窄拉长形变 */
const topEarStyle = computed<Record<string, string>>(() => {
  const style: Record<string, string> = {};
  if (dockEdge.value !== "top" || edgePull.stretch <= 0) return style;
  const s = edgePull.stretch;
  style.transform = `scaleX(${(1 - s * 0.45).toFixed(3)}) scaleY(${(1 + s * 0.35).toFixed(3)})`;
  return style;
});

/** 宿主内水平对齐方向：左贴边靠左、右贴边靠右、其余居中 */
const contentAlignX = computed(() => {
  if (dockEdge.value === "left") return "flex-start";
  if (dockEdge.value === "right") return "flex-end";
  return "center";
});

/** 宿主内垂直对齐方向：左右贴边居中以与主进程垂直中心锚点零跳动同步，其余贴顶 */
const contentAlignY = computed(() => (isSideDocked.value ? "center" : "flex-start"));

/* 根节点样式 */
const rootStyle = computed(() => ({
  "--di-played": config.playedColor,
  "--di-unplayed": config.unplayedColor,
  "--di-bg": config.backgroundColor,
  "--di-padx": `${padX.value}px`,
  "--di-gap": `${gap.value}px`,
  "--di-cover": `${coverSize.value}px`,
  "--di-cover-radius": `${coverRadius.value}px`,
  "--di-compact-btn": `${compactBtnSize.value}px`,
  "--di-card-width": `${cardWidth.value}px`,
  "--di-card-radius": `${cardRadius.value}px`,
  "--di-side-overhang": `${notchFusionEnabled.value ? SHAPE_SIDE_OVERHANG : 0}px`,
  "--di-edge-ear": `${edgeEar.value}px`,
  "--di-ear-x": `${earPaddingX.value}px`,
  "--di-ear-y": `${earPaddingY.value}px`,
  "--di-align-x": contentAlignX.value,
  "--di-align-y": contentAlignY.value,
  "--di-row": `${mainRowHeight.value}px`,
  "--di-content-height": `${contentHeight.value}px`,
  "--di-window-height": `${windowHeight.value}px`,
  "--di-notch": `${NOTCH_HEIGHT}px`,
  "--di-shape-width": `${shapeWidth.value}px`,
  "--di-fusion-content-width": `${Math.max(1, shapeWidth.value - SHAPE_SIDE_OVERHANG * 2)}px`,
  "--di-snap-radius": `${snapRadius.value}px`,
  "--di-lyric-scale": lyricScale.value,
  fontFamily: fontFamily.value,
}));

/** 同步实际视口尺寸，窗口足够高时完成卡片展开 */
const syncViewportSize = (): void => {
  viewportWidth.value = Math.max(MIN_SHAPE_WIDTH, window.innerWidth || MIN_SHAPE_WIDTH);
  viewportHeight.value = Math.max(NOTCH_HEIGHT, window.innerHeight || NOTCH_HEIGHT);
  if (!notchFusionEnabled.value) {
    animatedShapeWidth.value = viewportWidth.value;
  }
  if (
    pendingExpandTimer !== null &&
    pendingExpandTargetHeight > 0 &&
    viewportHeight.value >= pendingExpandTargetHeight - 2
  ) {
    commitPendingExpand();
  }
};

/** 唤起主窗口 */
const focusMainWindow = (): void => {
  window.api.system.focusMainWindow?.().catch(() => {});
};

/** 切换播放或暂停 */
const togglePlay = (): void => {
  window.api.player?.dispatch(playing.value ? "pause" : "play");
};

/** 上一曲 */
const playPrev = (): void => {
  window.api.player?.dispatch("prev");
};

/** 下一曲 */
const playNext = (): void => {
  window.api.player?.dispatch("next");
};

/** 切换当前曲目喜欢状态 */
const toggleLike = (): void => {
  if (!track.value) return;
  window.api.player?.dispatch("toggleLike");
};

/**
 * 跳转播放进度
 * @param positionMs - 目标播放时间（毫秒）
 */
const seekTo = (positionMs: number): void => {
  window.api.player?.dispatch("seekTo", { position: positionMs });
};

/** 切换歌词翻译显示 */
const toggleTranslation = (): void => {
  window.api.config?.set("dynamicIsland.showTranslation", !config.showTranslation).catch(() => {});
};

/** 打开灵动岛设置 */
const openSettings = (): void => {
  window.api.system.openSettings?.("externalLyric", "dynamicIslandEnabled").catch(() => {});
};

/** 关闭灵动岛窗口 */
const closeIsland = (): void => {
  window.api.window?.closeDynamicIsland().catch(() => {});
};

/** Linux 下从可见内容接收悬停事件，避免依赖 XWayland 的全局光标坐标 */
const onRootMouseEnter = (): void => {
  if (isWayland || useFixedHostX11) {
    hovering.value = true;
  }
};

/**
 * 判断 Wayland 展开卡片上的 mouseleave 坐标是否仍位于卡片内部
 * 光标从控件/外缘感应条移入卡片可拖动区域时仍在卡片内，不应触发收起
 * @param event - 鼠标移出事件
 * @returns 坐标是否严格处于卡片边界内侧
 */
const isPointInsideCard = (event: MouseEvent): boolean => {
  const el = rootRef.value;
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= WAYLAND_CARD_EDGE_MARGIN * 2 || rect.height <= WAYLAND_CARD_EDGE_MARGIN * 2) {
    return false;
  }
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  return (
    x > WAYLAND_CARD_EDGE_MARGIN &&
    x < rect.width - WAYLAND_CARD_EDGE_MARGIN &&
    y > WAYLAND_CARD_EDGE_MARGIN &&
    y < rect.height - WAYLAND_CARD_EDGE_MARGIN
  );
};

/**
 * 鼠标移出内容时收起卡片，保留 Wayland 控件之间的悬停状态
 * @param event - 鼠标移出事件
 */
const onRootMouseLeave = (event: MouseEvent): void => {
  if (useFixedHostX11) {
    hovering.value = false;
  } else if (isWayland) {
    if (isExpanded.value && isPointInsideCard(event)) return;
    hovering.value = false;
  }
};

/** 原生 Wayland 下窗口失焦时收起卡片，兜底极快甩出光标越过边界条的场景 */
const onWindowBlur = (): void => {
  if (isWayland && !isSeekingCard.value) {
    hovering.value = false;
  }
};

/**
 * 双击灵动岛非控件区域唤起主窗口
 * @param event - 鼠标双击事件
 */
const onRootDblClick = (event: MouseEvent): void => {
  const target = event.target as HTMLElement | null;
  if (target?.closest("button, [role='slider'], .no-dblclick")) return;
  focusMainWindow();
};

/** 右键打开灵动岛快捷菜单 */
const onRootContextMenu = (): void => {
  window.api.dynamicIsland.showContextMenu?.();
};

watch(
  maxLyricSlotWidth,
  () => {
    if (isExpanded.value || phase === "shrinking") return;
    const width = getLyricSlotWidth(rawLyricWidth.value);
    if (width === lyricWidth.value) return;
    lyricWidth.value = width;
    if (useFixedHostX11) resizeWindow(rawLyricWidth.value);
  },
  { flush: "post" },
);

/* 取消订阅 */
let unsubConfig: (() => void) | null = null;
let unsubMode: (() => void) | null = null;
let unsubEdgePull: (() => void) | null = null;
let unsubCursor: (() => void) | null = null;
let pendingWindowShrinkTimer: number | null = null;

/* 窗口高度变化 */
watch(
  windowHeight,
  (h) => {
    if (isWayland) {
      syncWaylandRegion(computeWindowWidth(rawLyricWidth.value), h);
      return;
    }
    if (useFixedHostX11) {
      if (lastSyncedHeight === h) {
        lastSyncedHeight = null;
        return;
      }
      lastSyncedHeight = null;
      resizeWindow(rawLyricWidth.value, true);
      return;
    }
    if (pendingExpandTimer !== null || pendingCollapseResizeTimer !== null) {
      return;
    }
    if (lastSyncedHeight === h) {
      lastSyncedHeight = null;
      return;
    }
    lastSyncedHeight = null;
    window.api.dynamicIsland.setHeight(h);
  },
  /* flush: "post" 让同一批响应式变化合并后只发一次 IPC */
  { flush: "post" },
);

watch(
  [x11HostWidth, x11HostHeight],
  () => {
    if (!useFixedHostX11) return;
    resizeWindow(rawLyricWidth.value, true);
  },
  { flush: "post" },
);

watch(
  waylandHostHeight,
  () => {
    if (!isWayland) return;
    syncWaylandRegion(computeWindowWidth(rawLyricWidth.value), windowHeight.value);
  },
  { flush: "post" },
);

onMounted(async () => {
  syncViewportSize();
  window.addEventListener("resize", syncViewportSize);
  if (isWayland) window.addEventListener("blur", onWindowBlur);
  document.fonts.addEventListener("loadingdone", refreshTextWidth);
  // 初始窗口宽度匹配 fallback 文本宽度，避免启动时窗口偏心
  resizeWindow(rawLyricWidth.value);
  // 确保初始 width 被浏览器 paint
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      hasPainted = true;
    });
  });
  try {
    /* 获取保存的配置和模式 */
    const [saved, currentMode] = await Promise.all([
      window.api.config.get("dynamicIsland") as Promise<DynamicIslandSettings>,
      window.api.dynamicIsland.getMode(),
    ]);
    Object.assign(config, saved);
    mode.value = currentMode;
    modeInitialized = true;
  } catch (error) {
    modeInitialized = true;
    console.error("[dynamic-island] load state failed", error);
  }
  unsubConfig = window.api.dynamicIsland.onConfigChange((next) =>
    Object.assign(config, next as DynamicIslandSettings),
  );
  unsubMode = window.api.dynamicIsland.onModeChange((next) => {
    mode.value = next;
  });
  unsubEdgePull =
    window.api.dynamicIsland.onEdgePull?.((next) => {
      Object.assign(edgePull, next);
      if (!isExpanded.value) {
        compactOffsetX = next.offsetX;
        compactOffsetY = next.offsetY;
      }
    }) ?? null;
  // X11 仅在原生拖动区域拦截 DOM 事件时使用主进程的光标位置
  if (!isWayland) {
    unsubCursor = window.api.dynamicIsland.onCursorInside((inside) => {
      if (!useFixedHostX11 || config.useCSSDrag) hovering.value = inside;
    });
  }
});

onBeforeUnmount(() => {
  window.removeEventListener("resize", syncViewportSize);
  if (isWayland) window.removeEventListener("blur", onWindowBlur);
  document.fonts.removeEventListener("loadingdone", refreshTextWidth);
  clearHoverTimers();
  if (pendingWindowShrinkTimer !== null) {
    window.clearTimeout(pendingWindowShrinkTimer);
    pendingWindowShrinkTimer = null;
  }
  if (magneticPulseTimer !== null) {
    window.clearTimeout(magneticPulseTimer);
    magneticPulseTimer = null;
  }
  unsubConfig?.();
  unsubConfig = null;
  unsubMode?.();
  unsubMode = null;
  unsubEdgePull?.();
  unsubEdgePull = null;
  unsubCursor?.();
  unsubCursor = null;
});
</script>

<template>
  <div
    ref="rootRef"
    class="root"
    :class="[
      mode === 'floating' ? 'is-floating' : 'is-snapped',
      dockEdge ? `dock-${dockEdge}` : '',
      {
        'native-drag': cssDragEnabled,
        'is-expanded': isExpanded,
        'is-notch-fusion': notchFusionEnabled,
        'is-smooth': config.transition === 'smooth',
      },
    ]"
    :style="rootStyle"
    @pointerdown="!cssDragEnabled && onRootPointerDown($event)"
    @mouseenter="!useFixedHostX11 && onRootMouseEnter()"
    @mouseleave="onRootMouseLeave"
    @dblclick="onRootDblClick"
    @contextmenu.prevent="onRootContextMenu"
  >
    <svg
      v-if="notchFusionEnabled"
      class="notch-shape"
      :viewBox="`0 0 ${shapeWidth} ${shapeHeight}`"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path :d="notchPath" fill="var(--di-bg)" />
    </svg>
    <div
      class="content"
      :class="[
        magneticPulse ? `pulse-${magneticPulse}` : '',
        {
          'is-expanded': isExpanded,
          'has-compact-control': showCompactPlayBtn,
          'is-wayland': isWayland,
          'is-pulling': edgePull.progress > 0 || edgePull.stretch > 0,
        },
      ]"
      :style="contentMotionStyle"
      @mouseenter="useFixedHostX11 && onRootMouseEnter()"
      @mouseleave="useFixedHostX11 && onRootMouseLeave($event)"
    >
      <!-- 黑滴效应外翻凹弧耳翼：贴靠顶/左/右边缘时与屏幕边界液态融合 -->
      <template v-if="dockEdge === 'top'">
        <svg
          class="drop-ear drop-ear-top-left"
          viewBox="0 0 12 12"
          :style="topEarStyle"
          aria-hidden="true"
        >
          <path d="M 0 0 L 12 0 L 12 12 Q 12 0 0 0 Z" fill="var(--di-bg)" />
        </svg>
        <svg
          class="drop-ear drop-ear-top-right"
          viewBox="0 0 12 12"
          :style="topEarStyle"
          aria-hidden="true"
        >
          <path d="M 0 0 L 12 0 Q 0 0 0 12 Z" fill="var(--di-bg)" />
        </svg>
      </template>
      <template v-else-if="dockEdge === 'left'">
        <svg
          v-if="peelGapPx > 0"
          class="drop-neck drop-neck-left"
          :style="{ left: `${-peelGapPx}px`, width: `${peelGapPx + 2}px` }"
          :viewBox="`0 0 ${peelGapPx + 2} ${contentHeight + edgeEar * 2}`"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path :d="sidePeelNeckPath" fill="var(--di-bg)" />
        </svg>
        <template v-else>
          <svg class="drop-ear drop-ear-left-top" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M 0 0 L 0 12 L 12 12 Q 0 12 0 0 Z" fill="var(--di-bg)" />
          </svg>
          <svg class="drop-ear drop-ear-left-bottom" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M 0 0 L 12 0 Q 0 0 0 12 Z" fill="var(--di-bg)" />
          </svg>
        </template>
      </template>
      <template v-else-if="dockEdge === 'right'">
        <svg
          v-if="peelGapPx > 0"
          class="drop-neck drop-neck-right"
          :style="{ right: `${-peelGapPx}px`, width: `${peelGapPx + 2}px` }"
          :viewBox="`0 0 ${peelGapPx + 2} ${contentHeight + edgeEar * 2}`"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path :d="sidePeelNeckPath" fill="var(--di-bg)" />
        </svg>
        <template v-else>
          <svg class="drop-ear drop-ear-right-top" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M 12 0 L 12 12 L 0 12 Q 12 12 12 0 Z" fill="var(--di-bg)" />
          </svg>
          <svg class="drop-ear drop-ear-right-bottom" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M 12 0 L 0 0 Q 12 0 12 12 Z" fill="var(--di-bg)" />
          </svg>
        </template>
      </template>
      <IslandExpandedCard
        v-if="isExpanded"
        :track="track"
        :artists-text="artistsText"
        :playing="playing"
        :liked="liked"
        :position="position"
        :show-translation="config.showTranslation"
        :card-scale="cardScale"
        :display-line="displayLine"
        :display-fallback="displayFallback"
        :display-sub-text="displaySubText"
        :show-sub-line="showSubLine"
        :word-by-word="config.wordByWord && wordTimed"
        :font-weight="config.fontWeight"
        :is-wayland="isWayland"
        @focus-main="focusMainWindow"
        @toggle-play="togglePlay"
        @prev="playPrev"
        @next="playNext"
        @toggle-like="toggleLike"
        @seek="seekTo"
        @toggle-translation="toggleTranslation"
        @open-settings="openSettings"
        @close="closeIsland"
        @seeking-change="isSeekingCard = $event"
        @hover-enter="onRootMouseEnter"
      />
      <template v-else>
        <div
          class="compact-interactive"
          :class="{ 'no-drag': isWayland }"
          @mouseenter="onRootMouseEnter"
        >
          <div class="cover">
            <img
              :src="track?.cover || DEFAULT_COVER"
              alt="cover"
              draggable="false"
              decoding="async"
              @error="($event.target as HTMLImageElement).src = DEFAULT_COVER"
            />
          </div>
          <div
            class="lyric"
            :class="{ 'is-shrinking': shrinking }"
            :style="{
              width: `${lyricWidth}px`,
              maxWidth: useFixedHostX11 ? `${maxLyricSlotWidth}px` : undefined,
              opacity: lyricOpacity,
            }"
            @transitionend="onLyricTransitionEnd"
          >
            <div
              class="lyric-scale"
              :style="
                notchFusionEnabled
                  ? { width: `${lyricLayoutWidth}px`, transform: `scale(${lyricScale})` }
                  : useFixedHostX11
                    ? { width: '100%' }
                    : {}
              "
            >
              <Transition
                name="lyric-roll"
                :css="!useFixedHostX11 || config.transition === 'smooth'"
              >
                <!-- 新旧歌词各自居中和缩放，离场时保留上一句的排版 -->
                <div
                  :key="lyricContentKey"
                  class="lyric-content"
                  :style="
                    useFixedHostX11
                      ? {
                          width: 'max-content',
                          marginLeft: '50%',
                          translate: '-50% 0',
                          scale:
                            lyricWidth < rawLyricWidth
                              ? `${lyricWidth / rawLyricWidth} 1`
                              : undefined,
                        }
                      : undefined
                  "
                >
                  <div class="main-line">
                    <IslandLyricLine
                      v-if="fittedDisplayLine"
                      :line="fittedDisplayLine"
                      :font-size="fontSize"
                      :font-weight="config.fontWeight"
                      :word-by-word="config.wordByWord && wordTimed && !mainTextTruncated"
                    />
                    <div v-else class="fallback" :style="{ fontSize: `${fontSize}px` }">
                      {{ fittedMainText }}
                    </div>
                  </div>
                  <div
                    v-if="showSubLine"
                    class="sub-line"
                    :style="{ fontSize: `${subFontSize}px` }"
                  >
                    {{ fittedSubText }}
                  </div>
                </div>
              </Transition>
            </div>
          </div>
        </div>
        <div v-if="isWayland" class="wayland-drag-handle" aria-hidden="true">
          <IconLucideGripVertical />
        </div>
        <button
          v-if="showCompactPlayBtn"
          type="button"
          class="compact-play-btn no-drag"
          :title="playing ? '暂停' : '播放'"
          @click.stop="togglePlay"
          @dblclick.stop
        >
          <IconLucidePause v-if="playing" />
          <IconLucidePlay v-else class="play-icon" />
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.root {
  position: relative;
  align-self: flex-start;
  overflow: visible;
  box-sizing: border-box;
  cursor: move;
  user-select: none;
  color: var(--di-played);
  transition: opacity 0.2s ease-out;
}
.root.native-drag {
  -webkit-app-region: drag;
}
.no-drag {
  -webkit-app-region: no-drag;
}
.root.is-notch-fusion {
  width: 100%;
  height: var(--di-window-height);
  overflow: hidden;
}
.root:not(.is-notch-fusion) {
  display: flex;
  align-items: var(--di-align-y);
  justify-content: var(--di-align-x);
  width: 100%;
  height: 100%;
  padding: 0 var(--di-ear-x);
  background: transparent;
}
.root.is-snapped.is-notch-fusion {
  background: transparent;
  border-radius: 0;
}
.root:not(.is-notch-fusion) .content {
  flex: 0 0 auto;
  width: fit-content;
  height: var(--di-content-height);
  background: var(--di-bg);
  transition:
    border-radius 0.26s cubic-bezier(0.22, 0.61, 0.36, 1),
    transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}
.root:not(.is-notch-fusion) .content.is-pulling {
  transition:
    border-radius 0.1s ease-out,
    transform 0.08s ease-out;
}
.root:not(.is-notch-fusion) .content.is-expanded {
  width: var(--di-card-width);
}
.drop-ear {
  position: absolute;
  width: var(--di-edge-ear);
  height: var(--di-edge-ear);
  pointer-events: none;
  overflow: visible;
  animation: ear-bloom 0.32s cubic-bezier(0.34, 1.56, 0.64, 1) backwards;
}
.drop-ear-top-left {
  right: calc(100% - 0.5px);
  top: 0;
  transform-origin: right top;
}
.drop-ear-top-right {
  left: calc(100% - 0.5px);
  top: 0;
  transform-origin: left top;
}
.drop-ear-left-top {
  left: 0;
  bottom: calc(100% - 0.5px);
  transform-origin: left bottom;
}
.drop-ear-left-bottom {
  left: 0;
  top: calc(100% - 0.5px);
  transform-origin: left top;
}
.drop-ear-right-top {
  right: 0;
  bottom: calc(100% - 0.5px);
  transform-origin: right bottom;
}
.drop-ear-right-bottom {
  right: 0;
  top: calc(100% - 0.5px);
  transform-origin: right top;
}
.drop-neck {
  position: absolute;
  top: calc(-1 * var(--di-edge-ear));
  height: calc(100% + var(--di-edge-ear) * 2);
  pointer-events: none;
}
.content.pulse-snap-top {
  transform-origin: center top;
  animation: magnetic-settle-top 0.34s cubic-bezier(0.22, 1.25, 0.36, 1);
}
.content.pulse-snap-left {
  transform-origin: left center;
  animation: magnetic-settle-side 0.34s cubic-bezier(0.22, 1.25, 0.36, 1);
}
.content.pulse-snap-right {
  transform-origin: right center;
  animation: magnetic-settle-side 0.34s cubic-bezier(0.22, 1.25, 0.36, 1);
}
.content.pulse-detach {
  transform-origin: center center;
  animation: magnetic-detach 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
}
@keyframes ear-bloom {
  0% {
    transform: scale(0);
    opacity: 0.2;
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}
@keyframes magnetic-settle-top {
  0% {
    transform: scaleY(1.06) scaleX(0.97);
  }
  55% {
    transform: scaleY(0.975) scaleX(1.015);
  }
  100% {
    transform: scale(1);
  }
}
@keyframes magnetic-settle-side {
  0% {
    transform: scaleX(1.055) scaleY(0.97);
  }
  55% {
    transform: scaleX(0.98) scaleY(1.015);
  }
  100% {
    transform: scale(1);
  }
}
@keyframes magnetic-detach {
  0% {
    transform: scale(0.95, 1.04);
  }
  60% {
    transform: scale(1.02, 0.985);
  }
  100% {
    transform: scale(1);
  }
}
.notch-shape {
  position: absolute;
  top: 0;
  left: 50%;
  width: var(--di-shape-width);
  height: 100%;
  transform: translateX(-50%);
  pointer-events: none;
  transition: width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.root.is-smooth .notch-shape {
  transition-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1);
}
.content {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  min-width: 0;
  height: 100%;
  box-sizing: border-box;
}
.compact-interactive {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: var(--di-gap);
  min-width: 0;
  height: 100%;
  padding: 0 var(--di-padx);
  box-sizing: border-box;
}
.content.is-wayland .compact-interactive {
  padding-right: 0;
  cursor: default;
}
.content.is-expanded {
  gap: 0;
  padding: 0;
}
.content.has-compact-control .lyric-scale {
  opacity: 0.22;
}
.root.is-notch-fusion .content {
  width: 100%;
}
.root.is-snapped.is-notch-fusion .content {
  position: absolute;
  left: 50%;
  bottom: 0;
  width: var(--di-fusion-content-width);
  height: var(--di-content-height);
  transform: translateX(-50%);
  transition: width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.root.is-smooth.is-snapped.is-notch-fusion .content {
  transition-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1);
}
.cover {
  flex: 0 0 auto;
  width: var(--di-cover);
  height: var(--di-cover);
  border-radius: var(--di-cover-radius);
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
}
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  user-select: none;
  pointer-events: none;
}
/* 与 desktop-lyric 一致：pointer-events: none 让事件直达 .root.native-drag */
.wayland-drag-handle {
  flex: 0 0 auto;
  width: 28px;
  height: 100%;
  padding-right: calc(var(--di-padx) * 0.5);
  box-sizing: content-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--di-unplayed);
  pointer-events: none;
}
.wayland-drag-handle :deep(svg) {
  width: 15px;
  height: 15px;
}
.compact-play-btn {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 2;
  width: var(--di-compact-btn);
  height: var(--di-compact-btn);
  transform: translate(-50%, -50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin: 0;
  border: 1px solid color-mix(in srgb, var(--di-played) 24%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--di-bg) 72%, var(--di-played) 28%);
  color: var(--di-played);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    transform 0.15s ease;
}
.compact-play-btn:hover {
  background: color-mix(in srgb, var(--di-bg) 58%, var(--di-played) 42%);
}
.compact-play-btn:active {
  transform: translate(-50%, -50%) scale(0.92);
}
.compact-play-btn :deep(svg) {
  width: 56%;
  height: 56%;
}
.compact-play-btn .play-icon {
  transform: translateX(0.5px);
}
.lyric {
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  white-space: nowrap;
  transition:
    width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity 0.25s ease-out;
}
.lyric.is-shrinking {
  transition:
    width 0.25s ease-in,
    opacity 0.25s ease-in;
}
.root.is-smooth .lyric {
  transition:
    width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1),
    opacity 0.25s ease-out;
}
.lyric-scale {
  position: relative;
  flex: 0 0 auto;
  min-width: 0;
  transform-origin: center center;
  transition: opacity 0.18s ease;
}
.lyric-content {
  width: 100%;
  transform: translateY(0);
}
.root.is-smooth .lyric-roll-enter-active,
.root.is-smooth .lyric-roll-leave-active {
  will-change: transform, opacity;
  transition:
    transform 0.5s cubic-bezier(0.33, 1, 0.68, 1),
    opacity 0.25s ease-out;
}
.root.is-smooth .lyric-roll-leave-active {
  position: absolute;
  inset: 0;
}
.root.is-smooth .lyric-roll-enter-from {
  opacity: 0;
  transform: translateY(10px);
}
.root.is-smooth .lyric-roll-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
.main-line {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  width: 100%;
  overflow: hidden;
}
.fallback {
  max-width: 100%;
  overflow: hidden;
  color: var(--di-played);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sub-line {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  width: 100%;
  max-width: 100%;
  overflow: hidden;
  color: var(--di-played);
  /* 副行是辅助信息，独立于"未播放色"配置，用透明度做暗化 */
  opacity: 0.65;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
