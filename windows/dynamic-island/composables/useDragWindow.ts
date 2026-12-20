import type { Ref } from "vue";

/**
 * 按帧同步灵动岛拖动位置，仅在实际移动后保存停靠状态
 * @returns 拖动状态与根节点指针按下处理函数
 */
export const useDragWindow = (): {
  isDragging: Ref<boolean>;
  onRootPointerDown: (event: PointerEvent) => void;
} => {
  const isDragging = ref(false);
  let pointerActive = false;
  let moved = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let dragPointerId = -1;
  let dragTarget: HTMLElement | null = null;
  let moveRafId: number | null = null;
  let pendingX = 0;
  let pendingY = 0;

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
    moved = true;
    if (!isDragging.value) isDragging.value = true;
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

  return { isDragging, onRootPointerDown };
};
