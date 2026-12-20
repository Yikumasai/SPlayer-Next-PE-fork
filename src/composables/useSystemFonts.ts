import type { SystemFontFamily } from "@shared/types/systemFonts";

/** 系统字体列表 */
const families = shallowRef<SystemFontFamily[]>([]);
/** 是否正在加载字体列表 */
const loading = ref(false);
/** 进行中的拉取任务 */
let pending: Promise<void> | null = null;

/**
 * 共享系统字体列表和加载状态
 * @returns 字体族、加载状态及懒加载入口
 */
export const useSystemFonts = () => {
  /**
   * 仅首次拉取并按家族名排序，后续复用缓存
   * @returns 当前字体列表的加载任务
   */
  const ensureLoaded = (): Promise<void> => {
    if (families.value.length > 0) return Promise.resolve();
    if (pending) return pending;
    loading.value = true;
    pending = window.api.system
      .listFonts()
      .then((list) => {
        families.value = list.sort((a, b) => a.family.localeCompare(b.family, "zh-CN"));
      })
      .catch((err) => {
        console.error("[fonts] listFonts failed", err);
      })
      .finally(() => {
        loading.value = false;
        pending = null;
      });
    return pending;
  };

  return { families, loading, ensureLoaded };
};
