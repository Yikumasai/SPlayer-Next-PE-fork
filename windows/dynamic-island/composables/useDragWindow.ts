import type { Ref } from "vue";

/**
 * 灵动岛窗口拖拽
 * - 用 clientX/Y 作为鼠标在窗口内的偏移，pointermove 时 targetX = screenX - offsetX
 *   不依赖任何渲染端窗口位置缓存，避开 Windows 高 DPI 下 DIP↔物理像素回环造成的尺寸漂移
 * - setPointerCapture 保证拖拽期间鼠标移出窗口也能持续派发事件
 * - 仅在真正移动指针后才触发窗口移动与状态持久化，避免干扰双击唤起主窗口
 * - rAF 节流降低 IPC 频率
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

  /** 指针移动事件 */
  const onPointerMove = (event: PointerEvent): void => {
    if (!pointerActive) return;
    moved = true;
    if (!isDragging.value) isDragging.value = true;
    pendingX = Math.round(event.screenX - dragOffsetX);
    pendingY = Math.round(event.screenY - dragOffsetY);
    if (moveRafId === null) {
      moveRafId = requestAnimationFrame(flushMove);
    }
  };

  /** 清理拖拽监听与计时器 */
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
    dragTarget = null;
    dragPointerId = -1;
  };

  /** 指针抬起事件 */
  const onPointerUp = (): void => {
    if (!pointerActive) return;
    const didMove = moved;
    moved = false;
    cleanupDrag();
    if (didMove) {
      window.api.dynamicIsland.saveState();
    }
  };

  /** 根节点指针按下事件 */
  const onRootPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest(".no-drag")) return;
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
  };

  onBeforeUnmount(() => {
    cleanupDrag();
  });

  return { isDragging, onRootPointerDown };
};
