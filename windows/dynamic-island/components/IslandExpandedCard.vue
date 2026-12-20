<script setup lang="ts">
import type { LyricLine } from "lyric-kit";
import type { Track } from "@shared/types/player";
import DEFAULT_COVER from "@/assets/images/song.jpg";
import IslandLyricLine from "./IslandLyricLine.vue";
import { getNowPlayingPositionMs } from "@windows/shared/composables/useNowPlayingSync";

const props = defineProps<{
  track: Track | null;
  artistsText: string;
  playing: boolean;
  liked: boolean;
  position: number;
  showTranslation: boolean;
  cardScale: number;
  displayLine: LyricLine | null;
  displayFallback: string;
  displaySubText: string;
  showSubLine: boolean;
  wordByWord: boolean;
  fontWeight: number;
  isWayland: boolean;
}>();

const emit = defineEmits<{
  (e: "focus-main"): void;
  (e: "toggle-play"): void;
  (e: "prev"): void;
  (e: "next"): void;
  (e: "toggle-like"): void;
  (e: "seek", positionMs: number): void;
  (e: "toggle-translation"): void;
  (e: "open-settings"): void;
  (e: "close"): void;
  (e: "seeking-change", seeking: boolean): void;
}>();

const progressBarRef = ref<HTMLElement | null>(null);
const isSeeking = ref(false);
const seekPreviewMs = ref(0);
const livePositionMs = ref(Math.max(0, props.position));
let progressRafId: number | null = null;

/** 当前歌曲总时长（毫秒） */
const durationMs = computed(() => Math.max(0, props.track?.duration ?? 0));

/** 是否允许拖动进度条 */
const canSeek = computed(() => props.track !== null && durationMs.value > 0);

/** 卡片内歌词主行字号 */
const lyricFontSize = computed(() => Math.round(13 * props.cardScale));

/** 卡片内歌词副行字号 */
const subLyricFontSize = computed(() => Math.round(11 * props.cardScale));

/** 当前展示的进度时间（毫秒） */
const displayPositionMs = computed(() => {
  const raw = isSeeking.value ? seekPreviewMs.value : livePositionMs.value;
  if (durationMs.value <= 0) return 0;
  return Math.max(0, Math.min(durationMs.value, raw));
});

/** 进度百分比（0 ~ 100） */
const progressPercent = computed(() =>
  durationMs.value > 0
    ? Math.min(100, Math.max(0, (displayPositionMs.value / durationMs.value) * 100))
    : 0,
);

/**
 * 格式化毫秒为 mm:ss 文本
 * @param ms - 时间（毫秒）
 * @returns 格式化后的时间字符串
 */
const formatTime = (ms: number): string => {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
};

/** 停止进度条动画循环 */
const stopProgressLoop = (): void => {
  if (progressRafId !== null) {
    cancelAnimationFrame(progressRafId);
    progressRafId = null;
  }
};

/** 同步一次实时进度 */
const syncProgressOnce = (): void => {
  if (isSeeking.value) return;
  const current = getNowPlayingPositionMs();
  livePositionMs.value = current > 0 || props.position === 0 ? current : props.position;
};

/** 仅在展开且播放中运行 RAF，暂停或卸载立即停止 */
const tickProgress = (): void => {
  syncProgressOnce();
  if (props.playing && !isSeeking.value) {
    progressRafId = requestAnimationFrame(tickProgress);
  } else {
    progressRafId = null;
  }
};

/** 按播放状态启停进度条 RAF */
const updateProgressLoop = (): void => {
  stopProgressLoop();
  syncProgressOnce();
  if (props.playing && !isSeeking.value) {
    progressRafId = requestAnimationFrame(tickProgress);
  }
};

watch(
  () => [props.playing, props.track?.id],
  () => {
    livePositionMs.value = Math.max(0, props.position);
    updateProgressLoop();
  },
);

watch(
  () => props.position,
  (next) => {
    if (!isSeeking.value && !props.playing) {
      livePositionMs.value = Math.max(0, next);
    }
  },
);

/**
 * 根据指针横坐标计算对应的目标毫秒位置
 * @param clientX - 指针客户端横坐标
 * @returns 限制在有效区间内的目标时间（毫秒）
 */
const resolveSeekMs = (clientX: number): number => {
  const el = progressBarRef.value;
  if (!el || durationMs.value <= 0) return 0;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  return Math.round(ratio * durationMs.value);
};

/** 进度条按下开始拖拽跳转 */
const onProgressPointerDown = (event: PointerEvent): void => {
  if (event.button !== 0 || !canSeek.value) return;
  const el = progressBarRef.value;
  if (!el) return;
  isSeeking.value = true;
  stopProgressLoop();
  emit("seeking-change", true);
  seekPreviewMs.value = resolveSeekMs(event.clientX);
  try {
    el.setPointerCapture(event.pointerId);
  } catch {
    /* 捕获失败时仍允许常规点击跳转 */
  }
  event.stopPropagation();
};

/** 进度条拖拽移动更新预览位置 */
const onProgressPointerMove = (event: PointerEvent): void => {
  if (!isSeeking.value) return;
  seekPreviewMs.value = resolveSeekMs(event.clientX);
};

/** 进度条松开提交跳转 */
const finishSeek = (event: PointerEvent, commit: boolean): void => {
  if (!isSeeking.value) return;
  const el = progressBarRef.value;
  if (el) {
    try {
      el.releasePointerCapture(event.pointerId);
    } catch {
      /* 捕获已释放 */
    }
  }
  const targetMs = resolveSeekMs(event.clientX);
  isSeeking.value = false;
  emit("seeking-change", false);
  if (commit && canSeek.value) {
    livePositionMs.value = targetMs;
    emit("seek", targetMs);
  }
  updateProgressLoop();
};

const cardStyle = computed(() => ({
  "--di-card-scale": String(props.cardScale),
}));

onMounted(() => {
  livePositionMs.value = Math.max(0, props.position);
  updateProgressLoop();
});

onBeforeUnmount(() => {
  stopProgressLoop();
  if (isSeeking.value) {
    isSeeking.value = false;
    emit("seeking-change", false);
  }
});
</script>

<template>
  <div class="expanded-card" :class="{ 'is-wayland': isWayland }" :style="cardStyle">
    <div v-if="isWayland" class="card-drag-bar no-dblclick" title="拖动灵动岛" @dblclick.stop>
      <span class="card-drag-pill" />
    </div>
    <div class="card-top">
      <button
        type="button"
        class="card-cover no-drag"
        title="打开主窗口"
        @click.stop="emit('focus-main')"
        @dblclick.stop
      >
        <img
          :src="track?.cover || DEFAULT_COVER"
          alt="cover"
          draggable="false"
          decoding="async"
          @error="($event.target as HTMLImageElement).src = DEFAULT_COVER"
        />
      </button>
      <div class="card-meta" :class="{ 'no-drag': isWayland }">
        <div class="card-title">{{ track?.title ?? "SPlayer Next Pro" }}</div>
        <div class="card-artist">{{ track ? artistsText : "未在播放" }}</div>
      </div>
      <div class="card-utils">
        <div
          v-if="isWayland"
          class="util-btn drag-handle no-dblclick"
          title="拖动灵动岛"
          @dblclick.stop
        >
          <IconLucideGripVertical />
        </div>
        <button
          type="button"
          class="icon-btn util-btn no-drag"
          title="灵动岛设置"
          @click.stop="emit('open-settings')"
          @dblclick.stop
        >
          <IconLucideSettings />
        </button>
        <button
          type="button"
          class="icon-btn util-btn no-drag"
          title="关闭灵动岛"
          @click.stop="emit('close')"
          @dblclick.stop
        >
          <IconLucideX />
        </button>
      </div>
    </div>

    <div class="card-lyric" :class="{ 'no-drag': isWayland }">
      <div class="card-lyric-main">
        <IslandLyricLine
          v-if="displayLine"
          :line="displayLine"
          :font-size="lyricFontSize"
          :font-weight="fontWeight"
          :word-by-word="wordByWord"
        />
        <div v-else class="card-lyric-fallback" :style="{ fontSize: `${lyricFontSize}px` }">
          {{ displayFallback }}
        </div>
      </div>
      <div v-if="showSubLine" class="card-lyric-sub" :style="{ fontSize: `${subLyricFontSize}px` }">
        {{ displaySubText }}
      </div>
    </div>

    <div class="card-progress no-drag" @dblclick.stop>
      <span class="time-text">{{ formatTime(displayPositionMs) }}</span>
      <div
        ref="progressBarRef"
        class="progress-hit no-drag"
        :class="{ 'is-disabled': !canSeek, 'is-seeking': isSeeking }"
        role="slider"
        :aria-valuemin="0"
        :aria-valuemax="durationMs"
        :aria-valuenow="displayPositionMs"
        @pointerdown="onProgressPointerDown"
        @pointermove="onProgressPointerMove"
        @pointerup="finishSeek($event, true)"
        @pointercancel="finishSeek($event, false)"
      >
        <div class="progress-track">
          <div class="progress-fill" :style="{ width: `${progressPercent}%` }" />
          <div v-if="canSeek" class="progress-thumb" :style="{ left: `${progressPercent}%` }" />
        </div>
      </div>
      <span class="time-text">{{ formatTime(durationMs) }}</span>
    </div>

    <div class="card-controls no-drag">
      <button
        type="button"
        class="icon-btn side-btn no-drag"
        :class="{ 'is-liked': liked }"
        :disabled="!track"
        :title="liked ? '取消喜欢' : '喜欢'"
        @click.stop="emit('toggle-like')"
        @dblclick.stop
      >
        <IconLucideHeart />
      </button>
      <div class="transport-group">
        <button
          type="button"
          class="icon-btn nav-btn no-drag"
          title="上一曲"
          @click.stop="emit('prev')"
          @dblclick.stop
        >
          <IconLucideSkipBack />
        </button>
        <button
          type="button"
          class="icon-btn play-btn no-drag"
          :title="playing ? '暂停' : '播放'"
          @click.stop="emit('toggle-play')"
          @dblclick.stop
        >
          <IconLucidePause v-if="playing" />
          <IconLucidePlay v-else class="play-icon" />
        </button>
        <button
          type="button"
          class="icon-btn nav-btn no-drag"
          title="下一曲"
          @click.stop="emit('next')"
          @dblclick.stop
        >
          <IconLucideSkipForward />
        </button>
      </div>
      <button
        type="button"
        class="icon-btn side-btn no-drag"
        :class="{ 'is-active': showTranslation }"
        :title="showTranslation ? '隐藏翻译' : '显示翻译'"
        @click.stop="emit('toggle-translation')"
        @dblclick.stop
      >
        <IconLucideCaptions />
      </button>
    </div>
  </div>
</template>

<style scoped>
.expanded-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  width: 100%;
  height: 100%;
  padding: calc(11px * var(--di-card-scale)) calc(14px * var(--di-card-scale));
  gap: calc(6px * var(--di-card-scale));
  box-sizing: border-box;
  user-select: none;
}

.expanded-card.is-wayland {
  padding-top: calc(4px * var(--di-card-scale));
}

.card-drag-bar {
  flex: 0 0 auto;
  height: calc(12px * var(--di-card-scale));
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: move;
  -webkit-app-region: drag;
}

.card-drag-pill {
  width: calc(34px * var(--di-card-scale));
  height: calc(3px * var(--di-card-scale));
  border-radius: 999px;
  background: color-mix(in srgb, var(--di-played) 32%, transparent);
  pointer-events: none;
  transition: background-color 0.15s ease;
}

.card-drag-bar:hover .card-drag-pill {
  background: color-mix(in srgb, var(--di-played) 65%, transparent);
}

.no-drag {
  -webkit-app-region: no-drag;
}

.drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  cursor: move;
  -webkit-app-region: drag;
}

.drag-handle :deep(svg) {
  pointer-events: none;
}

.drag-handle:hover {
  background: color-mix(in srgb, var(--di-played) 16%, transparent);
}

.card-top {
  display: flex;
  align-items: center;
  gap: calc(10px * var(--di-card-scale));
  min-width: 0;
}

.card-cover {
  flex: 0 0 auto;
  width: calc(40px * var(--di-card-scale));
  height: calc(40px * var(--di-card-scale));
  padding: 0;
  border: 0;
  border-radius: calc(9px * var(--di-card-scale));
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
  cursor: pointer;
  transition: transform 0.18s ease;
}

.card-cover:hover {
  transform: scale(1.04);
}

.card-cover:active {
  transform: scale(0.97);
}

.card-cover img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}

.card-meta {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: calc(2px * var(--di-card-scale));
}

.card-title {
  font-size: calc(13px * var(--di-card-scale));
  font-weight: 600;
  line-height: 1.3;
  color: var(--di-played);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.card-artist {
  font-size: calc(11px * var(--di-card-scale));
  line-height: 1.25;
  color: var(--di-unplayed);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.card-utils {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: calc(2px * var(--di-card-scale));
  align-self: flex-start;
}

.card-lyric {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  padding: calc(4px * var(--di-card-scale)) calc(8px * var(--di-card-scale));
  border-radius: calc(8px * var(--di-card-scale));
  background: color-mix(in srgb, var(--di-played) 8%, transparent);
}

.card-lyric-main {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
  overflow: hidden;
}

.card-lyric-fallback {
  max-width: 100%;
  overflow: hidden;
  color: var(--di-played);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-lyric-sub {
  max-width: 100%;
  min-height: 1.2em;
  margin-top: calc(1px * var(--di-card-scale));
  overflow: hidden;
  color: var(--di-played);
  opacity: 0.65;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-progress {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--di-card-scale));
}

.time-text {
  flex: 0 0 auto;
  min-width: calc(32px * var(--di-card-scale));
  font-size: calc(10px * var(--di-card-scale));
  font-variant-numeric: tabular-nums;
  color: var(--di-unplayed);
  text-align: center;
}

.progress-hit {
  flex: 1 1 auto;
  height: calc(16px * var(--di-card-scale));
  display: flex;
  align-items: center;
  cursor: pointer;
}

.progress-hit.is-disabled {
  cursor: default;
  opacity: 0.45;
}

.progress-track {
  position: relative;
  width: 100%;
  height: calc(4px * var(--di-card-scale));
  border-radius: 999px;
  background: color-mix(in srgb, var(--di-played) 18%, transparent);
  transition: height 0.15s ease;
}

.progress-hit:not(.is-disabled):hover .progress-track,
.progress-hit.is-seeking .progress-track {
  height: calc(5px * var(--di-card-scale));
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--di-played);
}

.progress-thumb {
  position: absolute;
  top: 50%;
  width: calc(10px * var(--di-card-scale));
  height: calc(10px * var(--di-card-scale));
  border-radius: 50%;
  background: var(--di-played);
  transform: translate(-50%, -50%) scale(0);
  transition: transform 0.15s ease;
  pointer-events: none;
}

.progress-hit:not(.is-disabled):hover .progress-thumb,
.progress-hit.is-seeking .progress-thumb {
  transform: translate(-50%, -50%) scale(1);
}

.card-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.transport-group {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--di-card-scale));
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--di-played);
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    opacity 0.15s ease,
    transform 0.15s ease,
    color 0.15s ease;
}

.icon-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.icon-btn:not(:disabled):hover {
  background: color-mix(in srgb, var(--di-played) 16%, transparent);
}

.icon-btn:not(:disabled):active {
  transform: scale(0.92);
}

.util-btn {
  width: calc(24px * var(--di-card-scale));
  height: calc(24px * var(--di-card-scale));
  color: var(--di-unplayed);
}

.util-btn:hover {
  color: var(--di-played);
}

.util-btn :deep(svg) {
  width: calc(13px * var(--di-card-scale));
  height: calc(13px * var(--di-card-scale));
}

.side-btn {
  width: calc(28px * var(--di-card-scale));
  height: calc(28px * var(--di-card-scale));
  color: var(--di-unplayed);
}

.side-btn:not(:disabled):hover,
.side-btn.is-active {
  color: var(--di-played);
}

.side-btn.is-active {
  background: color-mix(in srgb, var(--di-played) 16%, transparent);
}

.side-btn.is-liked {
  color: #f55e55;
}

.side-btn.is-liked :deep(svg) {
  fill: currentColor;
}

.side-btn :deep(svg) {
  width: calc(15px * var(--di-card-scale));
  height: calc(15px * var(--di-card-scale));
}

.nav-btn {
  width: calc(30px * var(--di-card-scale));
  height: calc(30px * var(--di-card-scale));
}

.nav-btn :deep(svg) {
  width: calc(16px * var(--di-card-scale));
  height: calc(16px * var(--di-card-scale));
}

.play-btn {
  width: calc(34px * var(--di-card-scale));
  height: calc(34px * var(--di-card-scale));
  background: color-mix(in srgb, var(--di-played) 20%, transparent);
}

.play-btn:not(:disabled):hover {
  background: color-mix(in srgb, var(--di-played) 30%, transparent);
}

.play-btn :deep(svg) {
  width: calc(17px * var(--di-card-scale));
  height: calc(17px * var(--di-card-scale));
}

.play-icon {
  transform: translateX(1px);
}
</style>
