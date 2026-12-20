import type { Ref } from "vue";

/** 拖动起点重锚定后的窗口内偏移 */
export interface DragAnchorOffset {
  offsetX: number;
  offsetY: number;
}

/** 灵动岛拖动配置项 */
export interface UseDragWindowOptions {
  /** 首次产生实际位移时触发，可收起展开卡片并返回重锚定后的窗口内抓取点 */
  onDragStart?: (offsetX: number, offsetY: number) => DragAnchorOffset | void;
}

/** 避免点击或双击时的微小抖动误触发拖动 */
const DRAG_THRESHOLD_PX = 3;

/**
 * 按帧同步灵动岛拖动位置，仅在实际移动后保存停靠状态
 * @param options - 可选的拖动生命周期回调
 * @returns 拖动状态、根节点指针按下处理函数与拖动中偏移微调方法
 */
export const useDragWindow = (
  options?: UseDragWindowOptions,
): {
  isDragging: Ref<boolean>;
  onRootPointerDown: (event: PointerEvent) => void;
  shiftDragOffset: (dx: number, dy: number) => void;
} => {
  const isDragging = ref(false);
  let pointerActive = false;
  let moved = false;
  let startScreenX = 0;
  let startScreenY = 0;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let dragPointerId = -1;
  let dragTarget: HTMLElement | null = null;
  let moveRafId: number | null = null;
  let pendingX = 0;
  let pendingY = 0;

  /**
   * 拖动中补偿窗口内可见主体的布局偏移（如侧边脱离后移除耳翼）
   * @param dx - 水平偏移增量（px）
   * @param dy - 垂直偏移增量（px）
   */
  const shiftDragOffset = (dx: number, dy: number): void => {
    if (!pointerActive) return;
    dragOffsetX += dx;
    dragOffsetY += dy;
  };

  /** 刷新移动 */
  const flushMove = (): void => {
    moveRafId = null;
    window.api.dynamicIsland.move(pendingX, pendingY);
  };

  /**
   * 根据按下时的窗口内偏移计算目标位置
   * @param event - 当前指针移动事件
   */
  const onPointerMove = (event: PointerEvent): void => {
    if (!pointerActive || event.pointerId !== dragPointerId) return;
    if (!moved) {
      if (
        Math.abs(event.screenX - startScreenX) < DRAG_THRESHOLD_PX &&
        Math.abs(event.screenY - startScreenY) < DRAG_THRESHOLD_PX
      ) {
        return;
      }
      moved = true;
      isDragging.value = true;
      const adjusted = options?.onDragStart?.(dragOffsetX, dragOffsetY);
      if (adjusted) {
        dragOffsetX = adjusted.offsetX;
        dragOffsetY = adjusted.offsetY;
      }
    }
    pendingX = Math.round(event.screenX - dragOffsetX);
    pendingY = Math.round(event.screenY - dragOffsetY);
    if (moveRafId === null) {
      moveRafId = requestAnimationFrame(flushMove);
    }
  };

  /** 释放根节点的指针捕获并清理本次拖动 */
  const cleanupDrag = (): void => {
    pointerActive = false;
    isDragging.value = false;
    if (moveRafId !== null) {
      cancelAnimationFrame(moveRafId);
      moveRafId = null;
    }
    if (dragTarget && dragPointerId !== -1) {
      try {
        dragTarget.releasePointerCapture(dragPointerId);
      } catch {
        /* 捕获已失效 */
      }
    }
    dragTarget?.removeEventListener("pointermove", onPointerMove);
    dragTarget?.removeEventListener("pointerup", onPointerUp);
    dragTarget?.removeEventListener("pointercancel", onPointerUp);
    dragTarget?.removeEventListener("lostpointercapture", onPointerUp);
    dragTarget = null;
    dragPointerId = -1;
  };

  /**
   * 抬起或丢失捕获时先提交最后一帧位移，再保存停靠位置
   * @param event - 本次拖动的结束事件
   */
  const onPointerUp = (event: PointerEvent): void => {
    if (!pointerActive || event.pointerId !== dragPointerId) return;
    if (moveRafId !== null) {
      cancelAnimationFrame(moveRafId);
      flushMove();
    }
    const didMove = moved;
    moved = false;
    cleanupDrag();
    if (didMove) {
      window.api.dynamicIsland.saveState();
    }
  };

  /**
   * 在常驻根节点捕获指针，避免换句或展开卡片时子节点被替换导致拖动中断
   * @param event - 根节点收到的指针按下事件
   */
  const onRootPointerDown = (event: PointerEvent): void => {
    if (pointerActive || event.button !== 0) return;
    if ((event.target as Element).closest(".no-drag")) return;
    const target = event.currentTarget as HTMLElement;
    pointerActive = true;
    moved = false;
    startScreenX = event.screenX;
    startScreenY = event.screenY;
    dragOffsetX = event.clientX;
    dragOffsetY = event.clientY;
    dragPointerId = event.pointerId;
    dragTarget = target;
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      /* target 不支持捕获 */
    }
    target.addEventListener("pointermove", onPointerMove);
    target.addEventListener("pointerup", onPointerUp);
    target.addEventListener("pointercancel", onPointerUp);
    target.addEventListener("lostpointercapture", onPointerUp);
  };

  onBeforeUnmount(() => {
    cleanupDrag();
  });

  return { isDragging, onRootPointerDown, shiftDragOffset };
};
