import type { PluginHomeSection } from "@shared/types/plugin";
import { isPlayablePluginSource } from "@shared/utils/pluginSource";
import { usePluginsStore } from "@/stores/plugins";
import { useStatusStore } from "@/stores/status";

/** 首页平台：内置 NCM 或插件独立来源 */
export interface HomePlatform {
  key: string;
  label: string;
  pluginId?: string;
  source?: string;
}

/** 内置 NCM 首页的平台 key */
const NCM_HOME = "netease";
/** 插件首页缓存有效期 */
const CACHE_TTL = 30 * 60 * 1000;
/** 插件首页最多缓存的平台数 */
const MAX_CACHE = 4;

/** 模块级缓存，重新进入首页或来回切换平台时复用 */
const cache = new Map<string, { at: number; sections: PluginHomeSection[] }>();

/**
 * 首页可切换的平台
 *
 * 声明了 discoverHome 的可播放插件来源会出现在 NCM 之后，
 * 已选插件尚未加载或已被禁用时回退到 NCM
 * @returns 平台列表、当前平台与切换方法
 */
export const useHomePlatform = () => {
  const { t } = useI18n();
  const plugins = usePluginsStore();
  const status = useStatusStore();

  /** 可切换的平台列表 */
  const platforms = computed<HomePlatform[]>(() => [
    { key: NCM_HOME, label: t("home.platform.netease") },
    ...plugins.list.flatMap((info) => {
      if (!info.enabled || info.status.state !== "ready") return [];
      return Object.entries(info.status.sources)
        .filter(([, cap]) => isPlayablePluginSource(cap) && cap.actions.includes("discoverHome"))
        .map(([source, cap]) => ({
          key: `plugin:${info.manifest.id}:${source}`,
          label: cap.name,
          pluginId: info.manifest.id,
          source,
        }));
    }),
  ]);

  /** 当前平台 */
  const active = computed<HomePlatform>(
    () => platforms.value.find((item) => item.key === status.homePlatform) ?? platforms.value[0],
  );

  /**
   * 切换首页平台
   * @param key - 平台 key
   */
  const select = (key: string): void => {
    status.homePlatform = key;
  };

  if (!plugins.loaded) void plugins.load();

  return { platforms, active, select };
};

/**
 * 插件平台首页内容
 * @param platform - 当前首页平台
 * @param accountKey - 当前账号标识，空字符串表示游客
 * @returns 首页分区、加载状态与拉取方法
 */
export const usePluginHome = (platform: Ref<HomePlatform>, accountKey: Ref<string>) => {
  const sections = shallowRef<PluginHomeSection[]>([]);
  const loading = ref(false);
  const error = ref("");
  /** 切换平台后丢弃在途请求的结果 */
  let token = 0;

  /**
   * 拉取当前插件平台的首页
   * @param force - 是否忽略缓存
   * @param checking - 等待账号资料时清空旧分区，防止以游客身份缓存账号推荐
   */
  const load = async (force = false, checking = false): Promise<void> => {
    const { pluginId, source } = platform.value;
    const key = JSON.stringify([platform.value.key, accountKey.value]);
    const current = ++token;
    error.value = "";
    if (!pluginId || !source || checking) {
      sections.value = [];
      loading.value = checking;
      return;
    }
    const hit = cache.get(key);
    if (!force && hit && Date.now() - hit.at < CACHE_TTL) {
      sections.value = hit.sections;
      loading.value = false;
      return;
    }
    sections.value = [];
    loading.value = true;
    try {
      const list = await window.api.plugins.discoverHome({ pluginId, source });
      if (current !== token) return;
      cache.delete(key);
      cache.set(key, { at: Date.now(), sections: list });
      while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
      sections.value = list;
    } catch (err) {
      if (current !== token) return;
      error.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (current === token) loading.value = false;
    }
  };

  return { sections, loading, error, load };
};
