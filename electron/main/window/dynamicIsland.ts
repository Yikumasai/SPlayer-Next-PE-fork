import { BrowserWindow, screen } from "electron";
import { join } from "path";
import { is } from "@electron-toolkit/utils";
import { createWindow } from "./create";
import { isWayland } from "./wayland";
import { store } from "@main/store";
import { broadcast } from "@main/utils/broadcast";
import { isLinux, isMac } from "@main/utils/config";
import { setTrayDynamicIsland } from "@main/services/tray";
import { isAppQuitting } from "@main/utils/lifecycle";
import { DYNAMIC_ISLAND_BASE_HEIGHT } from "@shared/defaults/settings";
import type { DynamicIslandMode } from "@shared/types/settings";
import type { DynamicIslandEdgePull } from "@shared/types/window";

let dynamicIslandWindow: BrowserWindow | null = null;

/** 用户实测刘海物理宽度，按显示器 scaleFactor 换算成 Electron DIP */
const NOTCH_PHYSICAL_WIDTH = 358;
/** 用户实测刘海物理高度，按显示器 scaleFactor 换算成 Electron DIP */
const NOTCH_PHYSICAL_HEIGHT = 58;
/** 2x 屏下真实刘海主体逻辑宽度，包含右侧轻微覆盖余量 */
const RETINA_NOTCH_BODY_WIDTH = 181;
/** 两侧仅用于顶部横线圆弧对接的轻微外扩宽度 */
const NOTCH_SIDE_OVERHANG = 5;
/** 2x 屏下灵动岛窗口最小逻辑宽度 */
const RETINA_NOTCH_WIDTH = RETINA_NOTCH_BODY_WIDTH + NOTCH_SIDE_OVERHANG * 2;
/** 2x 屏下 PixPin 给出的真实刘海逻辑高度 */
const RETINA_NOTCH_HEIGHT = 29;
/** 软件黑色区域贴住屏幕顶边，避免和物理刘海之间出现缝隙 */
const NOTCH_TOP_OFFSET = 0;
/** 顶部额外填充：窗口上移到顶边后保持底部视觉位置不抖动 */
const NOTCH_TOP_FILL = 3;
/** Wayland 下用于放开上限约束的最大宽度，避免用目标尺寸收紧 maxSize 触发 KWin 居中重定位 */
const WAYLAND_MAX_WIDTH = 10000;
/** 高度安全边界：渲染端上报值受这里 clamp，避免极端值导致窗口异常 */
const MIN_HEIGHT = 14;
/** 高度上限：覆盖 200% 缩放悬停控制卡片（含歌词行）、左右贴边黑滴耳翼与 macOS 刘海融合余量 */
const MAX_HEIGHT = 320;
/** 宽度上限：允许从真实刘海向两侧扩展，但避免长歌词撑成横条 */
const MAX_WIDTH = 620;
/** 宽度相对屏幕上限 */
const MAX_WIDTH_RATIO = 0.55;
/** 吸附判定阈值：拖拽释放时距顶部/左侧/右侧边缘小于此值则磁吸贴合 */
const SNAP_THRESHOLD = 28;
/** 接近边缘开始触发磁吸视觉预反馈的距离 */
const MAGNET_RANGE = 48;
/** 从贴边状态向外拉离时的黑滴表面张力阈值，超过后脱离为自由浮动 */
const DETACH_THRESHOLD = 28;
/** 释放后滑入边缘的磁吸动画时长（ms） */
const MAGNET_ANIM_DURATION_MS = 180;
/** 磁吸动画帧间隔（ms） */
const MAGNET_ANIM_FRAME_MS = 16;
/** 初始宽度（渲染端上报实际宽度前的占位） */
const INITIAL_WIDTH = 200;
/** 光标位置轮询间隔（ms） */
const CURSOR_POLL_MS = 32;
/** 等歌词槽完成 500ms 宽度过渡后再收紧 X11 的可见区域 */
const REGION_SETTLE_MS = 520;
/** 与渲染端的宽度回弹预留比例一致 */
const REGION_OVERSHOOT = 0.15;

const IDLE_EDGE_PULL: DynamicIslandEdgePull = {
  edge: null,
  progress: 0,
  stretch: 0,
  offsetX: 0,
  offsetY: 0,
};

/**
 * 权威尺寸缓存
 * 所有 setBounds 写宽高都用它，绝不从 getBounds 读尺寸回写
 * 避免 Windows 高 DPI 下 DIP↔物理像素有损回环造成尺寸漂移
 */
const cachedSize = { width: INITIAL_WIDTH, height: 40 };
/** 不含过渡留白的实际可见尺寸，用于贴边计算和鼠标命中 */
let cachedVisibleWidth: number | null = null;
let cachedVisibleHeight: number | null = null;
let activeShapeWidth: number | null = null;
let activeShapeHeight: number | null = null;
let hasCustomShape = false;
/** 浮动模式下用户拖放的水平中心点与顶部锚点，靠边展开再收起后可精确回到原位 */
let floatingAnchorCenterX: number | null = null;
let floatingAnchorTopY: number | null = null;
/** 左右贴边模式下的垂直中心锚点，增减黑滴耳翼与展开收起卡片时保持零垂直跳动 */
let sideAnchorCenterY: number | null = null;
/** 当前生效的停靠模式 */
let currentDockMode: DynamicIslandMode = "snapped";
/** 宿主触及屏幕边缘后，主体在透明留白内继续移动的距离 */
let activeOffsetX = 0;
let activeOffsetY = 0;
/** 一次拖动只记录一次起始偏移，避免逐帧累加 */
let isDraggingSession = false;
let dragBaseOffsetX = 0;
let dragBaseOffsetY = 0;
/** X11 过渡期间保留新旧主体都能绘制的区域 */
let islandRegion: Electron.Rectangle | null = null;
let islandRegionTimer: NodeJS.Timeout | null = null;
let lastAppliedBounds: Electron.Rectangle | null = null;

interface MagnetAnimation {
  timer: NodeJS.Timeout;
  startTime: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

let magnetAnim: MagnetAnimation | null = null;

/**
 * 规范化持久化的停靠模式，兼容旧版配置
 * @param mode - 读取到的原始模式值
 * @returns 合法的灵动岛停靠模式
 */
const normalizeDockMode = (mode: unknown): DynamicIslandMode => {
  if (mode === "floating" || mode === "snapped-left" || mode === "snapped-right") {
    return mode;
  }
  return "snapped";
};

/**
 * 停止正在执行的磁吸滑入动画
 */
const stopMagnetAnim = (): void => {
  if (!magnetAnim) return;
  clearInterval(magnetAnim.timer);
  magnetAnim = null;
};

/**
 * 判断两个窗口矩形是否完全相同
 * @param a - 上一次的矩形
 * @param b - 目标矩形
 * @returns 位置和尺寸是否均未改变
 */
const sameRect = (a: Electron.Rectangle, b: Electron.Rectangle): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * 使用缓存尺寸移动窗口，避免重复写入相同边界触发 X11 重绘
 * @param win - 灵动岛窗口
 * @param x - 窗口左上角横坐标
 * @param y - 窗口左上角纵坐标
 */
const applyWindowBounds = (win: BrowserWindow, x: number, y: number): void => {
  const next = { x, y, ...cachedSize };
  if (lastAppliedBounds && sameRect(lastAppliedBounds, next)) return;
  lastAppliedBounds = next;
  win.setBounds(next);
};

/**
 * 计算全部显示器工作区的水平总边界
 * @param fallbackDisplay - 无法枚举全部显示器时的兜底显示器
 * @returns 最左与最右边界坐标
 */
const getHorizontalWorkBounds = (
  fallbackDisplay: Electron.Display,
): { minX: number; maxRight: number } => {
  const displays = typeof screen.getAllDisplays === "function" ? screen.getAllDisplays() : [];
  const list = displays.length > 0 ? displays : [fallbackDisplay];
  let minX = Infinity;
  let maxRight = -Infinity;
  for (const d of list) {
    const wa = d.workArea;
    if (wa.x < minX) minX = wa.x;
    if (wa.x + wa.width > maxRight) maxRight = wa.x + wa.width;
  }
  return { minX, maxRight };
};

/**
 * 将窗口左上角 x 约束在全部显示器工作区的水平总范围内
 * 单屏时左右对称不越界，多屏时允许跨屏拖动并在最外侧边缘停止
 * @param x - 目标左上角横坐标
 * @param width - 窗口宽度
 * @param fallbackDisplay - 无法枚举全部显示器时的兜底显示器
 * @returns 约束后的横坐标
 */
const clampHorizontalX = (x: number, width: number, fallbackDisplay: Electron.Display): number => {
  const { minX, maxRight } = getHorizontalWorkBounds(fallbackDisplay);
  const maxX = Math.max(minX, maxRight - width);
  return Math.max(minX, Math.min(maxX, x));
};

/**
 * 将窗口左上角 y 约束在当前显示器工作区的垂直范围内
 * @param y - 目标左上角纵坐标
 * @param height - 窗口高度
 * @param display - 当前窗口所在显示器
 * @returns 约束后的纵坐标
 */
const clampVerticalY = (y: number, height: number, display: Electron.Display): number => {
  const wa = display.workArea;
  const snapY = isNotchFusionEnabled() ? display.bounds.y + NOTCH_TOP_OFFSET : wa.y;
  const maxY = Math.max(snapY, wa.y + wa.height - height);
  return Math.max(snapY, Math.min(maxY, y));
};

/**
 * 将裁切区域或可见主体尺寸限制在宿主窗口内
 * @returns 实际可见宽高
 */
const getEffectiveVisibleSize = (): Electron.Size => ({
  width: Math.min(
    cachedSize.width,
    Math.max(1, activeShapeWidth ?? cachedVisibleWidth ?? cachedSize.width),
  ),
  height: Math.min(
    cachedSize.height,
    Math.max(1, activeShapeHeight ?? cachedVisibleHeight ?? cachedSize.height),
  ),
});

/**
 * 计算居中排版时可见主体相对窗口左右边缘的单侧透明留白
 * @returns 单侧透明留白（px）
 */
const getCenteredSidePad = (): number => {
  const { width: effectiveVisible } = getEffectiveVisibleSize();
  return Math.max(0, Math.round((cachedSize.width - effectiveVisible) / 2));
};

/**
 * 计算指定有效区域宽度在当前停靠模式下的窗口内左边距
 * @param shapeWidth - 有效区域宽度
 * @param hostWidth - 宿主窗口宽度
 * @returns 有效区域相对窗口左侧的偏移（px）
 */
const getShapeLeftOffset = (shapeWidth: number, hostWidth: number): number => {
  if (currentDockMode === "snapped-left") return 0;
  if (currentDockMode === "snapped-right") return Math.max(0, hostWidth - shapeWidth);
  return Math.round((hostWidth - shapeWidth) / 2);
};

/**
 * 计算左右贴边时主体垂直居中所需的顶部留白
 * @param shapeHeight - 可见区域高度
 * @param hostHeight - 宿主高度
 * @returns 主体在窗口内的纵向起点
 */
const getShapeTopOffset = (shapeHeight: number, hostHeight: number): number =>
  currentDockMode === "snapped-left" || currentDockMode === "snapped-right"
    ? Math.round((hostHeight - shapeHeight) / 2)
    : 0;

/**
 * 按主体当前尺寸限制偏移，防止贴边展开卡片时越过宿主边界
 * @param width - 可见主体宽度
 * @param height - 可见主体高度
 * @returns 在当前停靠模式下可用的水平和垂直偏移
 */
const getClampedContentOffsets = (
  width: number,
  height: number,
): Pick<DynamicIslandEdgePull, "offsetX" | "offsetY"> => {
  let offsetX = 0;
  let offsetY = 0;
  if (currentDockMode === "floating") {
    const maxSide = Math.max(0, Math.round((cachedSize.width - width) / 2));
    offsetX = Math.max(-maxSide, Math.min(maxSide, activeOffsetX));
    offsetY = Math.max(0, Math.min(cachedSize.height - height, activeOffsetY));
  } else if (currentDockMode === "snapped-left" || currentDockMode === "snapped-right") {
    const maxVertical = Math.max(0, Math.round((cachedSize.height - height) / 2));
    offsetY = Math.max(-maxVertical, Math.min(maxVertical, activeOffsetY));
  }
  return { offsetX, offsetY };
};

/** 当前是否启用刘海融合，仅 macOS 生效 */
const isNotchFusionEnabled = (): boolean => isMac && store.get("dynamicIsland").notchFusion;

/** 将任意数字 clamp 到合法高度区间 */
const clampHeight = (h: number): number =>
  Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(h)));

/**
 * 计算当前显示器上的刘海逻辑尺寸
 * @param display - 当前窗口所在显示器
 * @returns 刘海宽高与顶部偏移
 */
const getNotchMetrics = (
  display: Electron.Display,
): { width: number; height: number; topOffset: number } => {
  const scaleFactor = Math.max(1, display.scaleFactor || 1);
  if (Math.abs(scaleFactor - 2) < 0.25) {
    return {
      width: RETINA_NOTCH_WIDTH,
      height: RETINA_NOTCH_HEIGHT,
      topOffset: NOTCH_TOP_OFFSET,
    };
  }
  return {
    width: Math.round(NOTCH_PHYSICAL_WIDTH / scaleFactor) + NOTCH_SIDE_OVERHANG * 2,
    height: Math.round(NOTCH_PHYSICAL_HEIGHT / scaleFactor),
    topOffset: NOTCH_TOP_OFFSET,
  };
};

/**
 * 计算宽度安全边界，按当前屏宽限制最大展开尺寸
 * @param display - 当前窗口所在显示器
 * @returns 合法宽度区间
 */
const getWidthLimits = (display: Electron.Display): { min: number; max: number } => {
  if (!isNotchFusionEnabled()) {
    return { min: 1, max: display.workArea.width };
  }
  const notch = getNotchMetrics(display);
  const max = Math.max(
    notch.width,
    Math.min(MAX_WIDTH, Math.floor(display.bounds.width * MAX_WIDTH_RATIO)),
  );
  return { min: notch.width, max };
};

/** 将任意数字 clamp 到合法宽度区间 */
const clampWidth = (width: number, display: Electron.Display): number => {
  const limits = getWidthLimits(display);
  return Math.min(limits.max, Math.max(limits.min, Math.round(width)));
};

/**
 * 计算当前窗口所在屏幕
 * 当前屏：优先取窗口实例所在屏；未创建时退回 saved 锚点所在屏；都没有则主显示器
 * @returns 当前显示器
 */
const getCurrentDisplay = (): Electron.Display => {
  const saved = store.get("windowStates.dynamicIsland");
  if (dynamicIslandWindow && !dynamicIslandWindow.isDestroyed()) {
    const bounds = dynamicIslandWindow.getBounds();
    return screen.getDisplayNearestPoint({
      x: bounds.x + Math.round(bounds.width / 2),
      y: bounds.y + Math.round(bounds.height / 2),
    });
  }
  if (saved.x !== null && saved.y !== null) {
    return screen.getDisplayNearestPoint({
      x: saved.x,
      y: saved.y + Math.round(cachedSize.height / 2),
    });
  }
  return screen.getPrimaryDisplay();
};

/**
 * 计算顶部吸附位置：默认贴工作区顶部；刘海融合时贴屏幕顶边并强制居中
 * @param display - 当前窗口所在显示器
 * @returns 吸附后的左上角坐标
 */
const computeSnappedPos = (
  display: Electron.Display = getCurrentDisplay(),
): { x: number; y: number } => {
  if (!isNotchFusionEnabled()) {
    const config = store.get("dynamicIsland");
    const saved = store.get("windowStates.dynamicIsland");
    const wa = display.workArea;
    if (config.snapCentered || saved.x === null) {
      return {
        x: wa.x + Math.round((wa.width - cachedSize.width) / 2),
        y: wa.y,
      };
    }
    const savedX = saved.x;
    const leftFromCenter = savedX - Math.round(cachedSize.width / 2);
    return {
      x: Math.max(wa.x, Math.min(wa.x + wa.width - cachedSize.width, leftFromCenter)),
      y: wa.y,
    };
  }

  const bounds = display.bounds;
  const centerX = bounds.x + Math.round(bounds.width / 2);
  const leftFromCenter = centerX - Math.round(cachedSize.width / 2);
  const x = Math.max(
    bounds.x,
    Math.min(bounds.x + bounds.width - cachedSize.width, leftFromCenter),
  );
  return { x, y: bounds.y + NOTCH_TOP_OFFSET };
};

/**
 * 计算左右贴边时的目标窗口位置
 * @param mode - 左侧或右侧贴边模式
 * @param width - 目标窗口宽度
 * @param height - 目标窗口高度
 * @param display - 当前窗口所在显示器
 * @param fallbackY - 无垂直锚点时的兜底纵坐标
 * @returns 贴边后的左上角坐标
 */
const computeSideSnappedPos = (
  mode: "snapped-left" | "snapped-right",
  width: number,
  height: number,
  display: Electron.Display,
  fallbackY: number,
): { x: number; y: number } => {
  const { minX, maxRight } = getHorizontalWorkBounds(display);
  const x = mode === "snapped-left" ? minX : Math.max(minX, maxRight - width);
  const centerY = sideAnchorCenterY ?? fallbackY + Math.round(height / 2);
  const y = clampVerticalY(centerY - Math.round(height / 2), height, display);
  return { x, y };
};

/**
 * 平滑磁吸滑动到目标位置，带 ease-out 阻尼曲线
 * 若目标与当前位置几乎一致则直接落位
 * @param win - 灵动岛窗口实例
 * @param toX - 目标左上角横坐标
 * @param toY - 目标左上角纵坐标
 */
const animateWindowTo = (win: BrowserWindow, toX: number, toY: number): void => {
  stopMagnetAnim();
  const start = win.getBounds();
  if (Math.abs(toX - start.x) <= 1 && Math.abs(toY - start.y) <= 1) {
    applyWindowBounds(win, toX, toY);
    return;
  }
  const anim: MagnetAnimation = {
    startTime: Date.now(),
    fromX: start.x,
    fromY: start.y,
    toX,
    toY,
    timer: setInterval(() => {
      if (!dynamicIslandWindow || dynamicIslandWindow.isDestroyed()) {
        stopMagnetAnim();
        return;
      }
      const elapsed = Date.now() - anim.startTime;
      const t = Math.min(1, elapsed / MAGNET_ANIM_DURATION_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      const nextX = Math.round(anim.fromX + (anim.toX - anim.fromX) * eased);
      const nextY = Math.round(anim.fromY + (anim.toY - anim.fromY) * eased);
      applyWindowBounds(dynamicIslandWindow, nextX, nextY);
      if (t >= 1) stopMagnetAnim();
    }, MAGNET_ANIM_FRAME_MS),
  };
  magnetAnim = anim;
};

/**
 * 应用窗口置顶
 * @param alwaysOnTop - 是否置顶
 */
export const applyDynamicIslandAlwaysOnTop = (alwaysOnTop: boolean): void => {
  const win = getDynamicIslandWindow();
  if (!win) return;
  win.setAlwaysOnTop(alwaysOnTop, "screen-saver");
};

/** 原生拖动区域可能收不到 DOM 悬停事件，此时由主进程补充光标状态 */
let cursorPollTimer: NodeJS.Timeout | null = null;
let lastCursorInside = false;

/**
 * 按停靠模式和屏幕边缘补偿判断光标是否命中主体
 * @returns 光标是否处于实际可见区域内
 */
const isCursorInsideBounds = (): boolean => {
  if (!dynamicIslandWindow || dynamicIslandWindow.isDestroyed()) return false;
  if (typeof screen.getCursorScreenPoint !== "function") return false;
  const cursor = screen.getCursorScreenPoint();
  const bounds = dynamicIslandWindow.getBounds();
  const { width, height } = getEffectiveVisibleSize();
  const { offsetX, offsetY } = getClampedContentOffsets(width, height);
  const left = bounds.x + getShapeLeftOffset(width, bounds.width) + offsetX;
  const top = bounds.y + getShapeTopOffset(height, bounds.height) + offsetY;
  return cursor.x >= left && cursor.x < left + width && cursor.y >= top && cursor.y < top + height;
};

/** X11 只裁切透明留白，让胶囊与卡片始终可以直接接收鼠标事件 */
const syncIslandRegion = (): void => {
  if (!isLinux || isWayland) return;
  const win = getDynamicIslandWindow();
  if (!win) return;
  const { width, height } = getEffectiveVisibleSize();
  const { offsetX, offsetY } = getClampedContentOffsets(width, height);
  const left = getShapeLeftOffset(width, cachedSize.width) + offsetX;
  const top = getShapeTopOffset(height, cachedSize.height) + offsetY;
  // 为居中布局的半像素取整留出一像素，拖动期间放开整个窗口
  const x = Math.max(0, left - 1);
  const y = Math.max(0, top - 1);
  const next = isDraggingSession
    ? { x: 0, y: 0, ...cachedSize }
    : {
        x,
        y,
        width: Math.min(cachedSize.width, left + width + 1) - x,
        height: Math.min(cachedSize.height, top + height + 1) - y,
      };
  const prev = islandRegion;
  if (islandRegionTimer !== null) {
    clearTimeout(islandRegionTimer);
    islandRegionTimer = null;
  }
  if (prev && sameRect(prev, next)) return;
  if (!prev || isDraggingSession) {
    win.setShape([next]);
    islandRegion = next;
    return;
  }

  // 先覆盖新旧区域与回弹余量，歌词槽过渡完成后再收紧
  const extra = Math.ceil(Math.max(0, next.width - prev.width) * REGION_OVERSHOOT);
  const unionX = Math.max(0, Math.min(prev.x, next.x - extra));
  const unionY = Math.min(prev.y, next.y);
  const union = {
    x: unionX,
    y: unionY,
    width:
      Math.min(cachedSize.width, Math.max(prev.x + prev.width, next.x + next.width + extra)) -
      unionX,
    height:
      Math.min(cachedSize.height, Math.max(prev.y + prev.height, next.y + next.height)) - unionY,
  };
  if (!sameRect(prev, union)) win.setShape([union]);
  islandRegion = union;
  if (sameRect(union, next)) return;
  islandRegionTimer = setTimeout(() => {
    islandRegionTimer = null;
    if (win !== dynamicIslandWindow || win.isDestroyed()) return;
    win.setShape([next]);
    islandRegion = next;
  }, REGION_SETTLE_MS);
};

/** 仅在支持全局光标坐标时轮询光标是否位于灵动岛内 */
const startCursorPolling = (): void => {
  if (isWayland || cursorPollTimer) return;
  lastCursorInside = isCursorInsideBounds();
  dynamicIslandWindow?.webContents.send("dynamicIsland:cursorInside", lastCursorInside);
  cursorPollTimer = setInterval(() => {
    if (!dynamicIslandWindow || dynamicIslandWindow.isDestroyed()) {
      stopCursorPolling();
      return;
    }
    const inside = isCursorInsideBounds();
    if (inside !== lastCursorInside) {
      lastCursorInside = inside;
      dynamicIslandWindow.webContents.send("dynamicIsland:cursorInside", inside);
    }
  }, CURSOR_POLL_MS);
};

/** 停止全局光标轮询并清除上一轮悬停状态 */
const stopCursorPolling = (): void => {
  if (cursorPollTimer) {
    clearInterval(cursorPollTimer);
    cursorPollTimer = null;
  }
  if (lastCursorInside) {
    lastCursorInside = false;
    getDynamicIslandWindow()?.webContents.send("dynamicIsland:cursorInside", false);
  }
};

/**
 * X11 仅在原生拖动区域接管鼠标时轮询全局光标
 * @param enabled - 是否启用 CSS 原生拖动
 */
export const applyDynamicIslandCSSDrag = (enabled: boolean): void => {
  if (!isLinux || isWayland || !getDynamicIslandWindow()) return;
  if (enabled) startCursorPolling();
  else stopCursorPolling();
};

/**
 * 切换吸附居中时同步当前屏幕的窗口位置
 * @param snapCentered - 是否居中吸附
 */
export const applyDynamicIslandSnapCentered = (snapCentered: boolean): void => {
  const win = getDynamicIslandWindow();
  if (!win || isWayland) return;
  const saved = store.get("windowStates.dynamicIsland");
  if (saved.mode !== "snapped") return;

  if (isNotchFusionEnabled()) {
    store.set("windowStates.dynamicIsland", {
      ...saved,
      mode: "snapped",
      x: null,
      y: null,
    });
    const pos = computeSnappedPos();
    applyWindowBounds(win, pos.x, pos.y);
    return;
  }

  if (snapCentered) {
    store.set("windowStates.dynamicIsland", {
      ...saved,
      mode: "snapped",
      x: null,
      y: null,
    });
  } else if (saved.x === null) {
    const bounds = win.getBounds();
    const display = screen.getDisplayNearestPoint({
      x: bounds.x + Math.round(bounds.width / 2),
      y: bounds.y + Math.round(bounds.height / 2),
    });
    // 存中心点 x，与拖拽吸附保持同一语义
    store.set("windowStates.dynamicIsland", {
      ...saved,
      mode: "snapped",
      x: bounds.x + Math.round(bounds.width / 2),
      y: display.workArea.y,
    });
  }
  const pos = computeSnappedPos();
  applyWindowBounds(win, pos.x, pos.y);
};

/**
 * 切换刘海融合后立即重算吸附位置
 * @param enabled - 是否启用刘海融合
 */
export const applyDynamicIslandNotchFusion = (enabled: boolean): void => {
  const win = getDynamicIslandWindow();
  if (!win) return;
  const saved = store.get("windowStates.dynamicIsland");
  if (enabled) {
    currentDockMode = "snapped";
    sideAnchorCenterY = null;
    activeOffsetX = 0;
    activeOffsetY = 0;
    store.set("windowStates.dynamicIsland", {
      ...saved,
      mode: "snapped",
      x: null,
      y: null,
    });
    broadcastMode("snapped");
  } else if (saved.mode !== "snapped") {
    return;
  }
  const pos = computeSnappedPos();
  applyWindowBounds(win, pos.x, pos.y);
};

/**
 * 在原生 Wayland 下同步窗口尺寸
 * 保持宽松的 min/max 上限并直接 setSize，避免收紧 maxSize 触发 KWin 以旧窗口中心点重定位
 * @param win - 灵动岛窗口实例
 * @param width - 目标宽度
 * @param height - 目标高度
 */
const applyWaylandSize = (win: BrowserWindow, width: number, height: number): void => {
  win.setMinimumSize(1, 1);
  win.setMaximumSize(WAYLAND_MAX_WIDTH, MAX_HEIGHT);
  win.setSize(width, height);
};

/**
 * 将新宽高应用到非 Wayland 窗口，若存在进行中的磁吸滑入则无缝更新动画目标
 * @param win - 灵动岛窗口实例
 * @param targetX - 目标左上角横坐标
 * @param targetY - 目标左上角纵坐标
 */
const commitWindowBounds = (win: BrowserWindow, targetX: number, targetY: number): void => {
  if (magnetAnim) {
    magnetAnim.toX = targetX;
    magnetAnim.toY = targetY;
    const elapsed = Date.now() - magnetAnim.startTime;
    const t = Math.min(1, elapsed / MAGNET_ANIM_DURATION_MS);
    const eased = 1 - Math.pow(1 - t, 3);
    applyWindowBounds(
      win,
      Math.round(magnetAnim.fromX + (magnetAnim.toX - magnetAnim.fromX) * eased),
      Math.round(magnetAnim.fromY + (magnetAnim.toY - magnetAnim.fromY) * eased),
    );
    return;
  }
  applyWindowBounds(win, targetX, targetY);
};

/**
 * 更新窗口高度，原生 Wayland 保留桌面环境管理的位置
 * @param height - 渲染端计算的最终高度
 */
export const applyDynamicIslandHeight = (height: number): void => {
  const win = getDynamicIslandWindow();
  if (!win) return;
  const h = clampHeight(height);
  const oldHeight = cachedSize.height;
  cachedSize.height = h;
  cachedVisibleHeight = h;
  if (isWayland) {
    applyWaylandSize(win, cachedSize.width, h);
  } else if (currentDockMode === "snapped") {
    const pos = computeSnappedPos();
    commitWindowBounds(win, pos.x, pos.y);
  } else if (currentDockMode === "snapped-left" || currentDockMode === "snapped-right") {
    const bounds = win.getBounds();
    const display = screen.getDisplayNearestPoint({
      x: bounds.x + Math.round(cachedSize.width / 2),
      y: bounds.y + Math.round(oldHeight / 2),
    });
    const pos = computeSideSnappedPos(currentDockMode, cachedSize.width, h, display, bounds.y);
    commitWindowBounds(win, pos.x, pos.y);
  } else {
    const bounds = win.getBounds();
    const display = screen.getDisplayNearestPoint({
      x: bounds.x + Math.round(cachedSize.width / 2),
      y: bounds.y + Math.round(h / 2),
    });
    const anchorY = floatingAnchorTopY ?? bounds.y;
    const nextY = clampVerticalY(anchorY, h, display);
    commitWindowBounds(win, bounds.x, nextY);
  }
  updateDynamicIslandShape();
  syncIslandRegion();
};

/**
 * 同步宿主窗口和可见主体尺寸，换句时仅更新主体区域
 * @param width - 渲染端计算的目标宽度
 * @param height - 可选的目标高度，传入时与宽度合并为一次窗口缩放
 * @param visibleWidth - 可选的窗口内实际可见主体宽度（不含透明过渡留白）
 * @param visibleHeight - 可选的窗口内实际可见主体高度（不含透明过渡留白）
 */
export const applyDynamicIslandWidth = (
  width: number,
  height?: number,
  visibleWidth?: number,
  visibleHeight?: number,
): void => {
  const win = getDynamicIslandWindow();
  if (!win) return;
  const bounds = win.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: bounds.x + Math.round(bounds.width / 2),
    y: bounds.y + Math.round(bounds.height / 2),
  });
  const newWidth = clampWidth(width, display);
  const oldWidth = cachedSize.width;
  const oldHeight = cachedSize.height;
  const newHeight = typeof height === "number" ? clampHeight(height) : oldHeight;
  const updateHost =
    isWayland || newWidth !== oldWidth || newHeight !== oldHeight || lastAppliedBounds === null;
  cachedSize.width = newWidth;
  cachedSize.height = newHeight;
  if (typeof visibleWidth === "number" && Number.isFinite(visibleWidth) && visibleWidth > 0) {
    cachedVisibleWidth = Math.min(newWidth, Math.max(1, Math.round(visibleWidth)));
  } else {
    cachedVisibleWidth = newWidth;
  }
  if (typeof visibleHeight === "number" && Number.isFinite(visibleHeight) && visibleHeight > 0) {
    cachedVisibleHeight = Math.min(newHeight, Math.max(1, Math.round(visibleHeight)));
  } else {
    cachedVisibleHeight = newHeight;
  }

  if (updateHost) {
    if (isWayland) {
      applyWaylandSize(win, newWidth, cachedSize.height);
    } else if (currentDockMode === "snapped") {
      const pos = computeSnappedPos(display);
      commitWindowBounds(win, pos.x, pos.y);
    } else if (currentDockMode === "snapped-left" || currentDockMode === "snapped-right") {
      const pos = computeSideSnappedPos(
        currentDockMode,
        newWidth,
        cachedSize.height,
        display,
        bounds.y + Math.round((oldHeight - cachedSize.height) / 2),
      );
      commitWindowBounds(win, pos.x, pos.y);
    } else {
      // 以用户拖放的中心点与顶边为锚，靠边展开时贴边不越界，收起后回到原位
      const centerX = floatingAnchorCenterX ?? bounds.x + Math.round(oldWidth / 2);
      const newX = clampHorizontalX(centerX - Math.round(newWidth / 2), newWidth, display);
      const anchorY = floatingAnchorTopY ?? bounds.y;
      const newY = clampVerticalY(anchorY, cachedSize.height, display);
      commitWindowBounds(win, newX, newY);
    }
  }
  if (!isWayland && !isDraggingSession) {
    const visible = getEffectiveVisibleSize();
    broadcastEdgePull({
      ...IDLE_EDGE_PULL,
      ...getClampedContentOffsets(visible.width, visible.height),
    });
  }
  if (updateHost) updateDynamicIslandShape();
  syncIslandRegion();
};

/** 根据渲染端指定的裁切尺寸更新系统窗口形状 */
const updateDynamicIslandShape = (): void => {
  const win = getDynamicIslandWindow();
  if (!win || isMac) return;
  if (activeShapeWidth === null && activeShapeHeight === null) {
    if (!hasCustomShape) return;
    hasCustomShape = false;
    // Linux X11 + KWin 下传空数组 setShape([]) 可能把透明窗口裁成不可见，改用完整矩形恢复
    if (isLinux) {
      win.setShape([{ x: 0, y: 0, width: cachedSize.width, height: cachedSize.height }]);
    } else {
      win.setShape([]);
    }
    return;
  }
  hasCustomShape = true;
  const shapeWidth =
    activeShapeWidth === null
      ? cachedSize.width
      : Math.min(cachedSize.width, Math.max(1, Math.round(activeShapeWidth)));
  const shapeHeight =
    activeShapeHeight === null
      ? cachedSize.height
      : Math.min(cachedSize.height, Math.max(1, Math.round(activeShapeHeight)));
  win.setShape([
    {
      x: getShapeLeftOffset(shapeWidth, cachedSize.width),
      y: 0,
      width: shapeWidth,
      height: shapeHeight,
    },
  ]);
};

/**
 * 裁切透明宿主的有效区域，避免保留宽高的透明区域阻挡鼠标
 * @param width - 有效宽度，null 表示使用完整窗口宽度
 * @param height - 贴顶的有效高度，null 或省略表示使用完整窗口高度
 */
export const applyDynamicIslandShape = (
  width: number | null,
  height: number | null = null,
): void => {
  activeShapeWidth = width;
  activeShapeHeight = height;
  updateDynamicIslandShape();
  syncIslandRegion();
};

/** 当前广播过的吸附模式，用于跨阈值时去抖 */
let lastBroadcastMode: DynamicIslandMode | null = null;

/**
 * 广播当前停靠模式；重复状态不重发
 * @param mode - 目标停靠模式
 */
const broadcastMode = (mode: DynamicIslandMode): void => {
  if (mode === lastBroadcastMode) return;
  lastBroadcastMode = mode;
  const win = getDynamicIslandWindow();
  win?.webContents.send("dynamicIsland:modeChange", mode);
};

/** 最近一次广播的边缘磁吸反馈，用于去重减少 IPC */
let lastBroadcastEdgePull: DynamicIslandEdgePull = { ...IDLE_EDGE_PULL };

/**
 * 广播拖拽时的边缘磁吸与黑滴拉丝反馈
 * @param pull - 最新的磁吸反馈状态
 */
const broadcastEdgePull = (pull: DynamicIslandEdgePull): void => {
  if (
    pull.edge === lastBroadcastEdgePull.edge &&
    pull.progress === lastBroadcastEdgePull.progress &&
    pull.stretch === lastBroadcastEdgePull.stretch &&
    pull.offsetX === lastBroadcastEdgePull.offsetX &&
    pull.offsetY === lastBroadcastEdgePull.offsetY
  ) {
    return;
  }
  lastBroadcastEdgePull = { ...pull };
  const win = getDynamicIslandWindow();
  win?.webContents.send("dynamicIsland:edgePull", pull);
};

/**
 * 在顶、左、右三条边中挑选距当前位置最近且在指定阈值内的边缘
 * @param distTop - 距顶边距离
 * @param distLeft - 距最左工作区边缘距离
 * @param distRight - 距最右工作区边缘距离
 * @param limit - 有效距离阈值
 * @returns 命中的边缘及距离，未命中返回 null
 */
const pickClosestEdge = (
  distTop: number,
  distLeft: number,
  distRight: number,
  limit: number,
): { edge: "top" | "left" | "right"; dist: number } | null => {
  const candidates: { edge: "top" | "left" | "right"; dist: number }[] = [
    { edge: "top", dist: distTop },
  ];
  if (!isNotchFusionEnabled()) {
    candidates.push({ edge: "left", dist: distLeft }, { edge: "right", dist: distRight });
  }
  let best: { edge: "top" | "left" | "right"; dist: number } | null = null;
  for (const c of candidates) {
    if (c.dist <= limit && (best === null || c.dist < best.dist)) {
      best = c;
    }
  }
  return best;
};

/**
 * 移动窗口到指定位置
 * 尺寸始终用权威 cachedSize 写回；贴边状态下拖拽提供黑滴表面张力拉扯，自由拖拽时实时反馈三边磁吸与可视主体贴边补偿
 * @param x - 目标窗口左上角横坐标
 * @param y - 目标窗口左上角纵坐标
 */
export const moveDynamicIslandWindow = (x: number, y: number): void => {
  const win = getDynamicIslandWindow();
  if (!win) return;
  stopMagnetAnim();
  const visible = getEffectiveVisibleSize();
  if (!isDraggingSession) {
    isDraggingSession = true;
    const offsets = getClampedContentOffsets(visible.width, visible.height);
    dragBaseOffsetX = offsets.offsetX;
    dragBaseOffsetY = offsets.offsetY;
    syncIslandRegion();
  }
  let rawX = Math.round(x) + dragBaseOffsetX;
  let rawY = Math.round(y) + dragBaseOffsetY;
  // 用窗口中心点找最近显示器，避免跨屏时选错目标屏
  const display = screen.getDisplayNearestPoint({
    x: rawX + Math.round(cachedSize.width / 2),
    y: rawY + Math.round(cachedSize.height / 2),
  });
  const wa = display.workArea;
  const snapY = isNotchFusionEnabled() ? display.bounds.y + NOTCH_TOP_OFFSET : wa.y;
  const { minX, maxRight } = getHorizontalWorkBounds(display);
  const maxX = Math.max(minX, maxRight - cachedSize.width);

  const maxY = Math.max(snapY, wa.y + wa.height - cachedSize.height);
  // 沿屏幕边缘拖动时保留磁吸，向外拉过阈值才转为浮动
  if (currentDockMode === "snapped-left" || currentDockMode === "snapped-right") {
    const isLeft = currentDockMode === "snapped-left";
    const pullDist = isLeft ? rawX - minX : maxX - rawX;
    if (pullDist <= DETACH_THRESHOLD) {
      const ty = clampVerticalY(rawY, cachedSize.height, display);
      const maxVertPad = Math.max(0, Math.round((cachedSize.height - visible.height) / 2));
      const offsetY = Math.max(-maxVertPad, Math.min(maxVertPad, rawY - ty));
      activeOffsetX = 0;
      activeOffsetY = offsetY;
      sideAnchorCenterY = ty + Math.round(cachedSize.height / 2);
      const stretch = Math.round(Math.max(0, Math.min(1, pullDist / DETACH_THRESHOLD)) * 20) / 20;
      applyWindowBounds(win, isLeft ? minX : maxX, ty);
      broadcastEdgePull({
        edge: isLeft ? "left" : "right",
        progress: 1,
        stretch,
        offsetX: 0,
        offsetY,
      });
      return;
    }
    // 侧边贴靠切到浮动时主体会从靠边垂直居中变为水平居中贴顶，需同步补偿窗口坐标避免主体跳离光标
    const oldLeft = getShapeLeftOffset(visible.width, cachedSize.width);
    const oldTop = getShapeTopOffset(visible.height, cachedSize.height);
    currentDockMode = "floating";
    sideAnchorCenterY = null;
    const newLeft = getShapeLeftOffset(visible.width, cachedSize.width);
    const newTop = getShapeTopOffset(visible.height, cachedSize.height);
    dragBaseOffsetX += oldLeft - newLeft;
    dragBaseOffsetY += oldTop - newTop;
    rawX = Math.round(x) + dragBaseOffsetX;
    rawY = Math.round(y) + dragBaseOffsetY;
    broadcastMode("floating");
  } else if (currentDockMode === "snapped") {
    const pullDist = rawY - snapY;
    if (pullDist <= DETACH_THRESHOLD) {
      const tx = clampHorizontalX(rawX, cachedSize.width, display);
      activeOffsetX = 0;
      activeOffsetY = 0;
      const stretch = Math.round(Math.max(0, Math.min(1, pullDist / DETACH_THRESHOLD)) * 20) / 20;
      applyWindowBounds(win, tx, snapY);
      broadcastEdgePull({ edge: "top", progress: 1, stretch, offsetX: 0, offsetY: 0 });
      return;
    }
    currentDockMode = "floating";
    broadcastMode("floating");
  }

  const tx = clampHorizontalX(rawX, cachedSize.width, display);
  const ty = clampVerticalY(rawY, cachedSize.height, display);
  const sidePad = getCenteredSidePad();
  let offsetX = 0;
  if (rawX < minX) {
    offsetX = -Math.min(sidePad, minX - rawX);
  } else if (rawX > maxX) {
    offsetX = Math.min(sidePad, rawX - maxX);
  }
  const bottomPad = Math.max(0, cachedSize.height - visible.height);
  const offsetY = rawY > maxY ? Math.min(bottomPad, rawY - maxY) : 0;
  activeOffsetX = offsetX;
  activeOffsetY = offsetY;

  const visibleLeft = tx + sidePad + offsetX;
  const visibleRight = tx + cachedSize.width - sidePad + offsetX;
  const distLeft = Math.max(0, visibleLeft - minX);
  const distRight = Math.max(0, maxRight - visibleRight);
  const distTop = Math.max(0, ty + offsetY - snapY);
  const closest = pickClosestEdge(distTop, distLeft, distRight, MAGNET_RANGE);
  const progress = closest
    ? Math.round(Math.max(0, Math.min(1, 1 - closest.dist / MAGNET_RANGE)) * 20) / 20
    : 0;

  floatingAnchorCenterX = tx + Math.round(cachedSize.width / 2);
  floatingAnchorTopY = ty;
  applyWindowBounds(win, tx, ty);
  broadcastEdgePull({
    edge: closest?.edge ?? null,
    progress,
    stretch: 0,
    offsetX,
    offsetY,
  });
};

/**
 * 读取当前显示后端支持的灵动岛模式
 * @returns 原生 Wayland 固定浮动，其他后端使用当前生效模式
 */
export const getDynamicIslandMode = (): DynamicIslandMode =>
  isWayland ? "floating" : normalizeDockMode(currentDockMode);

/**
 * 拖动结束后记录吸附模式和位置，跳过无法读取坐标的 Wayland 会话
 */
export const saveDynamicIslandState = (): void => {
  const win = getDynamicIslandWindow();
  if (!win || isWayland) return;
  isDraggingSession = false;
  dragBaseOffsetX = 0;
  dragBaseOffsetY = 0;
  const b = win.getBounds();
  // 用窗口中心点找最近显示器，避免 x 超出屏幕时 getDisplayMatching 选错屏
  const display = screen.getDisplayNearestPoint({
    x: b.x + Math.round(b.width / 2),
    y: b.y + Math.round(b.height / 2),
  });
  const wa = display.workArea;
  const snapY = isNotchFusionEnabled() ? display.bounds.y + NOTCH_TOP_OFFSET : wa.y;
  const { minX, maxRight } = getHorizontalWorkBounds(display);

  const sidePad = currentDockMode === "floating" ? getCenteredSidePad() : 0;
  const { width: visibleWidth, height: visibleHeight } = getEffectiveVisibleSize();
  const visibleLeft =
    currentDockMode === "snapped-left"
      ? minX
      : currentDockMode === "snapped-right"
        ? maxRight - visibleWidth
        : b.x + sidePad + activeOffsetX;
  const visibleRight = visibleLeft + visibleWidth;
  const visibleTop = b.y + getShapeTopOffset(visibleHeight, cachedSize.height) + activeOffsetY;
  const distLeft = Math.max(0, visibleLeft - minX);
  const distRight = Math.max(0, maxRight - visibleRight);
  const distTop = Math.max(0, visibleTop - snapY);

  let targetMode: DynamicIslandMode = currentDockMode;
  if (targetMode === "floating") {
    const snapped = pickClosestEdge(distTop, distLeft, distRight, SNAP_THRESHOLD);
    if (snapped?.edge === "top") targetMode = "snapped";
    else if (snapped?.edge === "left") targetMode = "snapped-left";
    else if (snapped?.edge === "right") targetMode = "snapped-right";
  }

  if (targetMode === "snapped") {
    const config = store.get("dynamicIsland");
    currentDockMode = "snapped";
    floatingAnchorCenterX = null;
    floatingAnchorTopY = null;
    sideAnchorCenterY = null;
    activeOffsetX = 0;
    activeOffsetY = 0;
    broadcastEdgePull(IDLE_EDGE_PULL);
    if (isNotchFusionEnabled() || config.snapCentered) {
      store.set("windowStates.dynamicIsland", {
        ...store.get("windowStates.dynamicIsland"),
        mode: "snapped",
        x: null,
        y: null,
      });
      const pos = computeSnappedPos(display);
      animateWindowTo(win, pos.x, pos.y);
    } else {
      // 保留拖到的水平位置；存中心点而非左上角，让后续宽度变化围绕中心点对称伸缩
      const clampedLeftX = Math.max(wa.x, Math.min(wa.x + wa.width - cachedSize.width, b.x));
      const centerX = clampedLeftX + Math.round(cachedSize.width / 2);
      store.set("windowStates.dynamicIsland", {
        ...store.get("windowStates.dynamicIsland"),
        mode: "snapped",
        x: centerX,
        y: wa.y,
      });
      animateWindowTo(win, clampedLeftX, wa.y);
    }
    broadcastMode("snapped");
  } else if (targetMode === "snapped-left" || targetMode === "snapped-right") {
    // 浮动时主体贴顶，左右贴边后改为居中，保持实际可见的中心点不动
    const centerY =
      b.y +
      activeOffsetY +
      Math.round((currentDockMode === "floating" ? visibleHeight : cachedSize.height) / 2);
    currentDockMode = targetMode;
    floatingAnchorCenterX = null;
    floatingAnchorTopY = null;
    activeOffsetX = 0;
    const desiredTopY = centerY - Math.round(cachedSize.height / 2);
    const clampedY = clampVerticalY(desiredTopY, cachedSize.height, display);
    const maxVertPad = Math.max(0, Math.round((cachedSize.height - visibleHeight) / 2));
    activeOffsetY = Math.max(-maxVertPad, Math.min(maxVertPad, desiredTopY - clampedY));
    sideAnchorCenterY = clampedY + Math.round(cachedSize.height / 2);
    const pos = computeSideSnappedPos(
      targetMode,
      cachedSize.width,
      cachedSize.height,
      display,
      clampedY,
    );
    store.set("windowStates.dynamicIsland", {
      ...store.get("windowStates.dynamicIsland"),
      mode: targetMode,
      x: targetMode === "snapped-left" ? minX : maxRight,
      y: sideAnchorCenterY + activeOffsetY,
    });
    broadcastEdgePull({ ...IDLE_EDGE_PULL, offsetY: activeOffsetY });
    animateWindowTo(win, pos.x, pos.y);
    broadcastMode(targetMode);
  } else {
    currentDockMode = "floating";
    sideAnchorCenterY = null;
    const clampedX = clampHorizontalX(b.x, cachedSize.width, display);
    const clampedY = clampVerticalY(b.y, cachedSize.height, display);
    if (clampedX !== b.x || clampedY !== b.y) {
      applyWindowBounds(win, clampedX, clampedY);
    }
    const clampedOffsets = getClampedContentOffsets(visibleWidth, visibleHeight);
    activeOffsetX = clampedOffsets.offsetX;
    activeOffsetY = clampedOffsets.offsetY;
    floatingAnchorCenterX = clampedX + Math.round(cachedSize.width / 2);
    floatingAnchorTopY = clampedY;
    store.set("windowStates.dynamicIsland", {
      ...store.get("windowStates.dynamicIsland"),
      mode: "floating",
      x: clampedX,
      y: clampedY,
    });
    broadcastEdgePull({ ...IDLE_EDGE_PULL, ...clampedOffsets });
    broadcastMode("floating");
  }
  updateDynamicIslandShape();
  syncIslandRegion();
};

/**
 * 创建或显示灵动岛窗口
 * @returns 当前灵动岛窗口
 */
export const createDynamicIslandWindow = (): BrowserWindow => {
  if (dynamicIslandWindow && !dynamicIslandWindow.isDestroyed()) {
    dynamicIslandWindow.show();
    dynamicIslandWindow.focus();
    return dynamicIslandWindow;
  }
  const config = store.get("dynamicIsland");
  const saved = store.get("windowStates.dynamicIsland");
  const fusionEnabled = isNotchFusionEnabled();
  const savedMode = fusionEnabled ? "snapped" : normalizeDockMode(saved.mode);
  currentDockMode = isWayland ? "floating" : savedMode;
  activeOffsetX = 0;
  activeOffsetY = 0;
  isDraggingSession = false;
  lastAppliedBounds = null;

  const initialDisplay = fusionEnabled ? screen.getPrimaryDisplay() : getCurrentDisplay();
  const floatingPos =
    !fusionEnabled && savedMode === "floating" && saved.x !== null && saved.y !== null
      ? { x: saved.x, y: saved.y }
      : null;
  const initialNotch = getNotchMetrics(initialDisplay);
  cachedSize.width = clampWidth(INITIAL_WIDTH, initialDisplay);
  cachedVisibleWidth = cachedSize.width;
  cachedSize.height = clampHeight(
    (floatingPos ? 0 : fusionEnabled ? initialNotch.height + NOTCH_TOP_FILL : 0) +
      DYNAMIC_ISLAND_BASE_HEIGHT * config.scale,
  );
  cachedVisibleHeight = cachedSize.height;

  let initialPos: { x: number; y: number } | undefined;
  if (isWayland) {
    // 由合成器决定初始位置，不改写 X11 保存的吸附状态
    initialPos = undefined;
  } else if (floatingPos) {
    // 保存的 floating 位置可能已不在任何屏幕内（拔副屏、改分辨率等），按所在屏 workArea 纠正
    const display = screen.getDisplayNearestPoint({
      x: floatingPos.x + Math.round(cachedSize.width / 2),
      y: floatingPos.y + Math.round(cachedSize.height / 2),
    });
    initialPos = {
      x: clampHorizontalX(floatingPos.x, cachedSize.width, display),
      y: clampVerticalY(floatingPos.y, cachedSize.height, display),
    };
    floatingAnchorCenterX = initialPos.x + Math.round(cachedSize.width / 2);
    floatingAnchorTopY = initialPos.y;
    sideAnchorCenterY = null;
  } else if (savedMode === "snapped-left" || savedMode === "snapped-right") {
    floatingAnchorCenterX = null;
    floatingAnchorTopY = null;
    const display =
      saved.x !== null && saved.y !== null
        ? screen.getDisplayNearestPoint({ x: saved.x, y: saved.y })
        : initialDisplay;
    const defaultCenterY = display.workArea.y + Math.round(display.workArea.height / 2);
    sideAnchorCenterY = saved.y ?? defaultCenterY;
    initialPos = computeSideSnappedPos(
      savedMode,
      cachedSize.width,
      cachedSize.height,
      display,
      sideAnchorCenterY - Math.round(cachedSize.height / 2),
    );
  } else {
    floatingAnchorCenterX = null;
    floatingAnchorTopY = null;
    sideAnchorCenterY = null;
    if (fusionEnabled) {
      store.set("windowStates.dynamicIsland", {
        ...saved,
        mode: "snapped",
        x: null,
        y: null,
      });
    } else if (config.snapCentered && saved.mode !== "snapped") {
      store.set("windowStates.dynamicIsland", {
        ...saved,
        mode: "snapped",
        x: null,
        y: null,
      });
    }
    initialPos = computeSnappedPos(initialDisplay);
  }

  dynamicIslandWindow = createWindow({
    width: cachedSize.width,
    height: cachedSize.height,
    minWidth: 1,
    minHeight: 1,
    maxWidth: isLinux ? WAYLAND_MAX_WIDTH : undefined,
    maxHeight: isLinux ? MAX_HEIGHT : undefined,
    ...initialPos,
    title: "Dynamic Island",
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: isLinux,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    roundedCorners: false,
    alwaysOnTop: config.alwaysOnTop,
    skipTaskbar: true,
    backgroundColor: "#00000000",
    webPreferences: {
      disableDialogs: true,
      zoomFactor: 1.0,
    },
  });

  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    dynamicIslandWindow.loadURL(
      `${process.env["ELECTRON_RENDERER_URL"]}/windows/dynamic-island/index.html`,
    );
  } else {
    dynamicIslandWindow.loadFile(join(__dirname, "../renderer/windows/dynamic-island/index.html"));
  }

  dynamicIslandWindow.webContents.on("did-finish-load", () => {
    if (!dynamicIslandWindow) return;
    dynamicIslandWindow.webContents.setZoomFactor(1.0);
    // 重播 mode，修复 HMR 刷新后 mode 丢失
    lastBroadcastMode = null;
    lastBroadcastEdgePull = { ...IDLE_EDGE_PULL };
    broadcastMode(getDynamicIslandMode());
  });

  dynamicIslandWindow.once("ready-to-show", () => {
    if (!dynamicIslandWindow) return;
    dynamicIslandWindow.show();
    dynamicIslandWindow.setAlwaysOnTop(config.alwaysOnTop, "screen-saver");
    if (!isLinux || store.get("dynamicIsland").useCSSDrag) startCursorPolling();
  });

  setTrayDynamicIsland(true);
  broadcast("dynamicIsland:visibilityChange", true);
  store.set("windowStates.dynamicIsland.visible", true);

  dynamicIslandWindow.on("closed", () => {
    stopMagnetAnim();
    stopCursorPolling();
    if (islandRegionTimer !== null) clearTimeout(islandRegionTimer);
    islandRegionTimer = null;
    islandRegion = null;
    activeShapeWidth = null;
    activeShapeHeight = null;
    cachedVisibleWidth = null;
    cachedVisibleHeight = null;
    hasCustomShape = false;
    floatingAnchorCenterX = null;
    floatingAnchorTopY = null;
    sideAnchorCenterY = null;
    activeOffsetX = 0;
    activeOffsetY = 0;
    isDraggingSession = false;
    dragBaseOffsetX = 0;
    dragBaseOffsetY = 0;
    lastAppliedBounds = null;
    dynamicIslandWindow = null;
    lastBroadcastMode = null;
    lastBroadcastEdgePull = { ...IDLE_EDGE_PULL };
    setTrayDynamicIsland(false);
    broadcast("dynamicIsland:visibilityChange", false);
    if (!isAppQuitting()) {
      store.set("windowStates.dynamicIsland.visible", false);
    }
  });

  return dynamicIslandWindow;
};

/** 关闭灵动岛窗口 */
export const closeDynamicIslandWindow = (): void => {
  if (dynamicIslandWindow && !dynamicIslandWindow.isDestroyed()) {
    dynamicIslandWindow.close();
  }
};

/** 切换灵动岛窗口 */
export const toggleDynamicIslandWindow = (): boolean => {
  if (dynamicIslandWindow && !dynamicIslandWindow.isDestroyed()) {
    closeDynamicIslandWindow();
    return false;
  }
  createDynamicIslandWindow();
  return true;
};

/** 获取灵动岛窗口实例 */
export const getDynamicIslandWindow = (): BrowserWindow | null => {
  if (dynamicIslandWindow && !dynamicIslandWindow.isDestroyed()) return dynamicIslandWindow;
  return null;
};
