import type { Track } from "@shared/types/player";
import { useUserStore } from "@/stores/user";
import { useDataStore } from "@/stores/data";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";

/** hero 源类型，picks 为插件首页的歌曲分区 */
type HeroKind = "daily" | "liked" | "local" | "picks";

/** 插件平台首页提供给 hero 的数据 */
export interface HeroPluginContext {
  /** 平台展示名 */
  name: string;
  /** 插件账号喜欢的歌曲 */
  liked: Track[];
  /** 插件首页第一个歌曲分区 */
  picks: { title: string; tracks: Track[] } | null;
}

/** hero 渲染内容 */
export interface HeroContent {
  kind: HeroKind;
  /** 角标文案 */
  tag: string;
  /** 主标题 */
  title: string;
  /** 副标题 */
  subtitle: string;
  /** 封面 */
  cover?: string;
}

/** 选中的来源：曲目 + 代表曲目下标 */
interface HeroSource {
  kind: HeroKind;
  /** 代表曲目下标：决定封面、daily 标题歌名、立即播放的起点 */
  featuredIndex: number;
  tracks: Track[];
  /** picks 的分区标题 */
  label?: string;
  /** picks 所属平台名 */
  platform?: string;
}

/** 本地曲库随机取曲数 */
const LOCAL_RANDOM_LIMIT = 50;

/** hero 队列预览展示曲目数 */
const HERO_PREVIEW_COUNT = 4;

/** 随机下标 */
const randomIndex = (length: number): number => Math.floor(Math.random() * length);

/** 曲目组装成来源，空则返回 null */
const toSource = (kind: HeroKind, tracks: Track[]): HeroSource | null =>
  tracks.length > 0 ? { kind, featuredIndex: randomIndex(tracks.length), tracks } : null;

/**
 * 首页 hero「每日推荐」
 *
 * 来源：每日推荐曲目 / 我喜欢的音乐 / 本地曲库随机
 * 每次进首页随机选一种展示，该来源无内容则顺延下一种。
 * 每日推荐数据由 data store 按天缓存（IndexedDB），此处不再额外缓存。
 * 插件平台首页改用插件首页分区与插件账号喜欢的歌曲，本地曲库照常参与
 * @param plugin - 当前插件平台的数据，NCM 首页为 null
 */
export const useDailyRecommend = (plugin: () => HeroPluginContext | null = () => null) => {
  const { t } = useI18n();
  const user = useUserStore();
  const data = useDataStore();

  const slide = shallowRef<HeroSource | null>(null);
  const loading = ref(true);

  /** 当前展示内容 */
  const hero = computed<HeroContent | null>(() => {
    const current = slide.value;
    if (!current) return null;
    const featured = current.tracks[current.featuredIndex];
    return {
      kind: current.kind,
      tag: current.label ?? t(`home.hero.${current.kind}.tag`),
      title: t(`home.hero.${current.kind}.title`, { song: featured?.title ?? "" }),
      subtitle: t(`home.hero.${current.kind}.subtitle`, {
        count: current.tracks.length,
        name: current.platform ?? "",
      }),
      cover: featured?.cover,
    };
  });

  /** hero 队列预览曲目：从代表曲目（封面/标题所示那首）起，截取展示数 */
  const previewTracks = computed<Track[]>(() => {
    const current = slide.value;
    if (!current) return [];
    return Array.from(
      { length: Math.min(HERO_PREVIEW_COUNT, current.tracks.length) },
      (_, index) => current.tracks[(current.featuredIndex + index) % current.tracks.length],
    );
  });

  /** 构建单个来源，失败返回 null */
  const tryBuild = async (kind: HeroKind): Promise<HeroSource | null> => {
    try {
      const ctx = plugin();
      if (kind === "picks") {
        const built = ctx?.picks ? toSource("picks", ctx.picks.tracks) : null;
        return built && { ...built, label: ctx!.picks!.title, platform: ctx!.name };
      }
      if (kind === "daily") return toSource("daily", await data.ensureDailyRecommend());
      if (kind === "liked")
        return toSource("liked", [...(ctx ? ctx.liked : user.likedPlaylistTracks)]);
      const res = await window.api.library.getRandomTracks(LOCAL_RANDOM_LIMIT);
      return toSource("local", res.success ? (res.data ?? []) : []);
    } catch (error) {
      console.warn(`[home] hero source ${kind} failed:`, error);
      return null;
    }
  };

  let generation = 0;
  /** 切换账号或平台时立即清除旧的推荐和待播放队列 */
  const reset = (): void => {
    generation++;
    slide.value = null;
    loading.value = true;
  };
  /** 随机选择有内容的来源，丢弃切换平台前的异步结果 */
  const load = async (): Promise<void> => {
    const current = ++generation;
    loading.value = true;
    const ctx = plugin();
    const kinds: HeroKind[] = ["local"];
    if (ctx) {
      if (ctx.liked.length > 0) kinds.push("liked");
      if (ctx.picks) kinds.push("picks");
    } else {
      if (user.isLoggedIn) kinds.push("daily");
      if (user.likedPlaylistTracks.length > 0) kinds.push("liked");
    }
    const start = randomIndex(kinds.length);
    let next: HeroSource | null = null;
    for (let offset = 0; offset < kinds.length && !next; offset++) {
      next = await tryBuild(kinds[(start + offset) % kinds.length]);
      if (generation !== current) return;
    }
    slide.value = next;
    loading.value = false;
  };

  /** 立即播放：从代表曲目起播整组 */
  const playAll = async (): Promise<void> => {
    const current = slide.value;
    if (!current || current.tracks.length === 0) {
      toast.warning(t("home.hero.empty"));
      return;
    }
    await player.playFrom(current.tracks, { startIndex: current.featuredIndex });
  };

  /** 添加到队列：整组插入当前曲目之后 */
  const addToQueue = (): void => {
    const current = slide.value;
    if (!current || current.tracks.length === 0) {
      toast.warning(t("home.hero.empty"));
      return;
    }
    const added = player.insertManyToQueue(current.tracks);
    if (added > 0) toast.success(t("home.hero.added", { count: added }));
  };

  return { hero, loading, previewTracks, playAll, addToQueue, load, reset };
};
