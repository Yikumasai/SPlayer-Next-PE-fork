<script setup lang="ts">
import { lyricFontFamily } from "@/utils/lyric/bundledFont";
import type { DynamicIslandSettings } from "@shared/types/settings";
import type { LyricLine } from "lyric-kit";

import { DYNAMIC_ISLAND_BASE_HEIGHT } from "@shared/defaults/settings";
import DEFAULT_COVER from "@/assets/images/song.jpg";
import IslandLyricLine from "./components/IslandLyricLine.vue";
import IslandExpandedCard from "./components/IslandExpandedCard.vue";
import { pickAdvanceOnEndIndex } from "lyric-kit";
import { useNowPlayingSync } from "@windows/shared/composables/useNowPlayingSync";
import { useDragWindow } from "./composables/useDragWindow";
import { isMac } from "@/utils/config";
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
const HOVER_EXPAND_DELAY_MS = 160;
const HOVER_COLLAPSE_DELAY_MS = 180;

const { isWayland } = window.api.system;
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
const { isDragging, onRootPointerDown } = useDragWindow();

/* 关闭悬停展开卡片时，悬停在灵动岛中央展示快捷播放/暂停按钮 */
const showCompactPlayBtn = computed(
  () => !config.expandOnHover && hovering.value && !isDragging.value && !isExpanded.value,
);

/* 窗口模式 */
const mode = ref<"snapped" | "floating">("snapped");
const viewportWidth = ref(Math.max(MIN_SHAPE_WIDTH, window.innerWidth || MIN_SHAPE_WIDTH));
const viewportHeight = ref(Math.max(NOTCH_HEIGHT, window.innerHeight || NOTCH_HEIGHT));
const animatedShapeWidth = ref(viewportWidth.value);
let smoothShapeWidth = viewportWidth.value;
const notchFusionEnabled = computed(() => isMac && config.notchFusion && mode.value === "snapped");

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
  () => contentHeight.value + (notchFusionEnabled.value ? NOTCH_HEIGHT + NOTCH_TOP_FILL : 0),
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

const getRendererWindowLimit = (): number =>
  Math.max(
    MIN_SHAPE_WIDTH,
    Math.min(MAX_WINDOW_WIDTH, Math.floor(window.screen.width * MAX_WINDOW_WIDTH_RATIO)),
  );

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

const getLyricSlotWidth = (lyricPx: number): number =>
  notchFusionEnabled.value
    ? Math.min(Math.max(1, Math.round(lyricPx)), maxLyricSlotWidth.value)
    : Math.max(1, Math.round(lyricPx));

/* 计算窗口宽度 */
const computeWindowWidth = (lyricPx: number): number => {
  if (isExpanded.value) {
    return Math.max(
      notchFusionEnabled.value ? MIN_SHAPE_WIDTH : 1,
      cardWidth.value + shapeExtraWidth.value,
    );
  }
  const overshoot =
    config.transition === "bounce"
      ? BOUNCE_OVERSHOOT
      : config.transition === "smooth" && !notchFusionEnabled.value
        ? SMOOTH_OVERSHOOT
        : 0;
  const overshootExtra = Math.ceil(lyricPx * overshoot);
  return Math.max(
    notchFusionEnabled.value ? MIN_SHAPE_WIDTH : 1,
    fixedContentWidth.value + lyricPx + overshootExtra + shapeExtraWidth.value,
  );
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

/* 调整窗口宽度（可选同步高度） */
const resizeWindow = (lyricPx: number, syncHeight = false): void => {
  const targetWidth = computeWindowWidth(lyricPx);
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
    const currentWidth = Math.max(1, viewportWidth.value);
    if (targetWidth >= currentWidth) {
      if (nextHeight !== undefined) lastSyncedHeight = nextHeight;
      window.api.dynamicIsland.resize(targetWidth, nextHeight);
    }
    if (targetWidth >= smoothShapeWidth) {
      smoothShapeWidth = targetWidth;
      window.api.dynamicIsland.setShape(targetWidth);
    } else {
      pendingWindowShrinkTimer = window.setTimeout(() => {
        pendingWindowShrinkTimer = null;
        if (config.transition === "smooth" && !notchFusionEnabled.value) {
          smoothShapeWidth = targetWidth;
          window.api.dynamicIsland.setShape(targetWidth);
        }
      }, 520);
    }
    return;
  }
  smoothShapeWidth = viewportWidth.value;
  window.api.dynamicIsland.setShape(null);
  if (!notchFusionEnabled.value) {
    if (pendingWindowShrinkTimer !== null) {
      window.clearTimeout(pendingWindowShrinkTimer);
      pendingWindowShrinkTimer = null;
    }
    if (nextHeight !== undefined) lastSyncedHeight = nextHeight;
    window.api.dynamicIsland.resize(targetWidth, nextHeight);
    return;
  }

  const currentWidth = Math.max(MIN_SHAPE_WIDTH, viewportWidth.value);
  if (targetWidth >= currentWidth) {
    if (pendingWindowShrinkTimer !== null) {
      window.clearTimeout(pendingWindowShrinkTimer);
      pendingWindowShrinkTimer = null;
    }
    if (nextHeight !== undefined) lastSyncedHeight = nextHeight;
    window.api.dynamicIsland.resize(targetWidth, nextHeight);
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

/* 平滑模式直接换行并朝新宽度过渡，歌词层独立向上翻页 */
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

/* 悬停展开与收起定时器 */
let hoverExpandTimer: number | null = null;
let hoverCollapseTimer: number | null = null;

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
};

/** 按当前悬停、拖拽与进度拖动状态调度控制卡片的展开或收起 */
const syncExpandState = (): void => {
  if (!config.expandOnHover) {
    clearHoverTimers();
    isExpanded.value = false;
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
      return;
    }
    if (!isExpanded.value && hoverExpandTimer === null) {
      hoverExpandTimer = window.setTimeout(() => {
        hoverExpandTimer = null;
        if (hovering.value && config.expandOnHover && !isDragging.value) {
          isExpanded.value = true;
        }
      }, HOVER_EXPAND_DELAY_MS);
    }
    return;
  }

  if (hoverExpandTimer !== null) {
    window.clearTimeout(hoverExpandTimer);
    hoverExpandTimer = null;
  }
  if (isExpanded.value && !isSeekingCard.value && hoverCollapseTimer === null) {
    hoverCollapseTimer = window.setTimeout(() => {
      hoverCollapseTimer = null;
      if (!hovering.value && !isSeekingCard.value) {
        isExpanded.value = false;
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
    resizeWindow(rawLyricWidth.value, true);
    return;
  }
  syncDisplayLyric();
  applyMeasuredWidth(measureTarget(), true);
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
  if (config.transition === "smooth") {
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

const syncViewportSize = (): void => {
  viewportWidth.value = Math.max(MIN_SHAPE_WIDTH, window.innerWidth || MIN_SHAPE_WIDTH);
  viewportHeight.value = Math.max(NOTCH_HEIGHT, window.innerHeight || NOTCH_HEIGHT);
  if (!notchFusionEnabled.value) {
    animatedShapeWidth.value = viewportWidth.value;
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

/**
 * 鼠标移入灵动岛时更新悬停状态
 * 原生 Wayland 与非 CSS 拖拽模式下立即生效
 */
const onRootMouseEnter = (): void => {
  if (isWayland || !cssDragEnabled.value) {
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
 * 鼠标移出灵动岛时更新悬停状态
 * 原生 Wayland 卡片态仅在光标真正离开外缘时收起，非 Wayland 由全局光标轮询兜底
 * @param event - 鼠标移出事件
 */
const onRootMouseLeave = (event: MouseEvent): void => {
  if (isWayland) {
    if (isExpanded.value && isPointInsideCard(event)) return;
    hovering.value = false;
    return;
  }
  if (!cssDragEnabled.value && !isSeekingCard.value) {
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
    lyricWidth.value = getLyricSlotWidth(rawLyricWidth.value);
  },
  { flush: "post" },
);

/* 取消订阅 */
let unsubConfig: (() => void) | null = null;
let unsubMode: (() => void) | null = null;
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
  } catch (error) {
    console.error("[dynamic-island] load state failed", error);
  }
  unsubConfig = window.api.dynamicIsland.onConfigChange((next) =>
    Object.assign(config, next as DynamicIslandSettings),
  );
  unsubMode = window.api.dynamicIsland.onModeChange((next) => {
    mode.value = next;
  });
  // 原生 Wayland 不提供全局光标坐标，改用 DOM 悬停事件
  if (!isWayland) {
    unsubCursor = window.api.dynamicIsland.onCursorInside((inside) => {
      hovering.value = inside;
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
  unsubConfig?.();
  unsubConfig = null;
  unsubMode?.();
  unsubMode = null;
  unsubCursor?.();
  unsubCursor = null;
});
</script>

<template>
  <div
    ref="rootRef"
    class="root"
    :class="[
      mode === 'snapped' ? 'is-snapped' : 'is-floating',
      {
        'native-drag': cssDragEnabled,
        'is-expanded': isExpanded,
        'is-notch-fusion': notchFusionEnabled,
        'is-smooth': config.transition === 'smooth',
      },
    ]"
    :style="rootStyle"
    @pointerdown="!cssDragEnabled && onRootPointerDown($event)"
    @mouseenter="onRootMouseEnter"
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
      :class="{
        'is-expanded': isExpanded,
        'has-compact-control': showCompactPlayBtn,
        'is-wayland': isWayland,
      }"
    >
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
            :style="{ width: `${lyricWidth}px`, opacity: lyricOpacity }"
            @transitionend="onLyricTransitionEnd"
          >
            <div
              class="lyric-scale"
              :style="
                notchFusionEnabled
                  ? { width: `${lyricLayoutWidth}px`, transform: `scale(${lyricScale})` }
                  : {}
              "
            >
              <Transition name="lyric-roll">
                <div :key="lyricContentKey" class="lyric-content">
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
  overflow: hidden;
  box-sizing: border-box;
  cursor: move;
  user-select: none;
  color: var(--di-played);
  transition:
    border-radius 0.3s cubic-bezier(0.22, 0.61, 0.36, 1),
    opacity 0.2s ease-out;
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
}
.root:not(.is-notch-fusion) {
  width: fit-content;
  height: var(--di-content-height);
  background: var(--di-bg);
}
.root.is-snapped {
  border-radius: 0 0 var(--di-snap-radius) var(--di-snap-radius);
}
.root.is-snapped.is-expanded:not(.is-notch-fusion) {
  border-radius: 0 0 var(--di-card-radius) var(--di-card-radius);
}
.root.is-snapped.is-notch-fusion {
  background: transparent;
  border-radius: 0;
}
.root.is-floating {
  background: var(--di-bg);
  border-radius: 999px;
}
.root.is-floating.is-expanded {
  border-radius: var(--di-card-radius);
}
.root.is-smooth:not(.is-notch-fusion) {
  display: flex;
  justify-content: center;
  width: 100%;
  background: transparent;
}
.root.is-smooth:not(.is-notch-fusion) .content {
  flex: 0 0 auto;
  width: fit-content;
  background: var(--di-bg);
}
.root.is-smooth:not(.is-notch-fusion) .content.is-expanded {
  width: var(--di-card-width);
}
.root.is-smooth.is-snapped:not(.is-notch-fusion) .content {
  border-radius: 0 0 var(--di-snap-radius) var(--di-snap-radius);
}
.root.is-smooth.is-snapped.is-expanded:not(.is-notch-fusion) .content {
  border-radius: 0 0 var(--di-card-radius) var(--di-card-radius);
}
.root.is-smooth.is-floating:not(.is-notch-fusion) .content {
  border-radius: 999px;
}
.root.is-smooth.is-floating.is-expanded:not(.is-notch-fusion) .content {
  border-radius: var(--di-card-radius);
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
.root:not(.is-notch-fusion) .content {
  width: fit-content;
}
.root:not(.is-notch-fusion) .content.is-expanded {
  width: var(--di-card-width);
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
