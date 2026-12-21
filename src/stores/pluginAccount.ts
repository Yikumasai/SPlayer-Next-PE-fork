import type { Track } from "@shared/types/player";
import type { PlatformProfile } from "@shared/types/platform";
import type { PluginPlaylistInfo } from "@shared/types/plugin";
import { usePluginsStore } from "@/stores/plugins";

/** 插件声明的平台账号 */
export interface PluginAccountEntry {
  pluginId: string;
  /** 随应用交付的平台可额外使用微信扫码或手动登录 */
  builtinPlatform?: "qqmusic" | "kugou";
  /** 平台展示名 */
  name: string;
  /** 账号曲库对应的独立来源 key */
  source: string;
  userIdLabel: string;
  supportsLiked: boolean;
  supportsPlaylists: boolean;
  supportsSetLiked: boolean;
  supportsAddTracks: boolean;
}

/** 喜欢列表单页数量与最多页数，限制单个账号常驻内存的曲目量 */
const LIKED_PAGE_SIZE = 100;
const LIKED_MAX_PAGES = 30;
export const QQ_PLUGIN_ID = "splayer-builtin-qqmusic";

/**
 * 统一内置插件和旧队列的 QQ 音乐数字歌曲 ID，排除其他脚本的同名来源
 * @param track - 当前曲目
 * @returns 可用于曲库操作的歌曲编号，非 QQ 音乐时为 0
 */
export const qqSongId = (track?: Track | null): number => {
  const id = Number(
    track?.source === "qqmusic"
      ? (track.extId ?? track.id)
      : track?.source === "plugin" &&
          track.plugin?.pluginId === QQ_PLUGIN_ID &&
          track.plugin.source === "qqmusic"
        ? track.plugin.musicInfo.songId
        : 0,
  );
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
};

/**
 * 生成插件歌单的合集 ID
 * @param pluginId - 插件标识
 * @param source - 插件内的来源 key
 * @param playlistId - 来源内的歌单 ID
 * @returns 可放进合集路由的 ID
 */
export const encodePluginCollectionId = (
  pluginId: string,
  source: string,
  playlistId: string,
): string => [pluginId, source, playlistId].map(encodeURIComponent).join(":");

/**
 * 解析插件歌单的合集 ID
 * @param id - 合集 ID
 * @returns 插件、来源与歌单 ID，格式不符时为 null
 */
export const decodePluginCollectionId = (
  id: string,
): { pluginId: string; source: string; playlistId: string } | null => {
  const parts = id.split(":");
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  const [pluginId, source, playlistId] = parts.map(decodeURIComponent);
  return { pluginId, source, playlistId };
};

/** 插件平台账号及其喜欢、歌单数据 */
export const usePluginAccountStore = defineStore("pluginAccount", () => {
  const plugins = usePluginsStore();

  const profiles = ref<Record<string, PlatformProfile>>({});
  /** 每个账号仅保留当前请求的标识，请求结束或停用时删除 */
  const checkingProfiles = shallowReactive(new Map<string, symbol>());
  const likedTracks = shallowRef<Record<string, Track[]>>({});
  const likedLoading = ref<Record<string, boolean>>({});
  const playlists = shallowRef<Record<string, PluginPlaylistInfo[]>>({});
  /** 账号切换或退出后丢弃在途请求的结果 */
  const generations = new Map<string, number>();
  const qqLikedIds = computed(() => new Set((likedTracks.value[QQ_PLUGIN_ID] ?? []).map(qqSongId)));
  /** 每个账号独立跟踪在途写入和列表版本，退出时一并清理 */
  const writes = new Map<string, { pending: Set<string>; revision: number; partial: boolean }>();

  /** 已就绪且授权了界面扩展的插件账号 */
  const accounts = computed<PluginAccountEntry[]>(() =>
    plugins.list.flatMap((info) => {
      if (!info.enabled || info.permissions?.ui !== true || info.status.state !== "ready") {
        return [];
      }
      const account = info.status.account;
      if (!account) return [];
      const actions = info.status.sources[account.source]?.actions ?? [];
      return [
        {
          pluginId: info.manifest.id,
          builtinPlatform: info.manifest.builtinPlatform,
          name: account.name,
          source: account.source,
          userIdLabel: account.userIdLabel ?? "ID",
          supportsLiked: actions.includes("libraryLiked"),
          supportsPlaylists:
            actions.includes("libraryPlaylists") && actions.includes("libraryPlaylist"),
          supportsSetLiked: actions.includes("libraryLiked") && actions.includes("librarySetLiked"),
          supportsAddTracks:
            actions.includes("libraryPlaylists") && actions.includes("libraryAddTracks"),
        },
      ];
    }),
  );

  /** 第三方脚本共用通用扫码面板，内置平台保留各自的登录选项 */
  const scriptAccounts = computed(() => accounts.value.filter((item) => !item.builtinPlatform));

  /**
   * 按插件和独立来源匹配曲库，避免同名音源共用写入权限
   * @param track - 当前曲目
   * @returns 对应的脚本账号
   */
  const scriptAccount = (track?: Track | null): PluginAccountEntry | undefined => {
    const plugin = track?.source === "plugin" ? track.plugin : undefined;
    if (!plugin?.musicInfo.id) return;
    return scriptAccounts.value.find(
      (item) => item.pluginId === plugin.pluginId && item.source === plugin.source,
    );
  };

  /**
   * 获取支持加入歌单的插件账号
   * @param track - 待收藏曲目
   * @returns 已声明歌单写入能力的账号
   */
  const playlistAccount = (track?: Track | null): PluginAccountEntry | undefined => {
    const account = scriptAccount(track);
    return account?.supportsAddTracks ? account : undefined;
  };

  /**
   * 获取负责曲目红心的账号
   * @param track - 当前曲目
   * @returns 已声明喜欢读写能力的插件 ID
   */
  const likePluginId = (track?: Track | null): string | undefined => {
    if (qqSongId(track)) return QQ_PLUGIN_ID;
    const account = scriptAccount(track);
    return account?.supportsSetLiked ? account.pluginId : undefined;
  };

  /** 脚本歌曲的宿主 ID 已包含插件、来源和原始歌曲 ID */
  const scriptLikedIds = computed(() => {
    const ids = new Set<string>();
    for (const account of scriptAccounts.value) {
      if (!account.supportsSetLiked) continue;
      for (const track of likedTracks.value[account.pluginId] ?? []) ids.add(track.id);
    }
    return ids;
  });

  /** 已登录的插件账号 */
  const loggedInAccounts = computed(() =>
    accounts.value.filter((account) => profiles.value[account.pluginId]),
  );

  /**
   * 丢弃某个插件账号的缓存数据
   * @param pluginId - 插件标识
   */
  const clear = (pluginId: string): void => {
    writes.delete(pluginId);
    checkingProfiles.delete(pluginId);
    generations.set(pluginId, (generations.get(pluginId) ?? 0) + 1);
    const { [pluginId]: _profile, ...restProfiles } = profiles.value;
    profiles.value = restProfiles;
    const { [pluginId]: _liked, ...restLiked } = likedTracks.value;
    likedTracks.value = restLiked;
    const { [pluginId]: _playlists, ...restPlaylists } = playlists.value;
    playlists.value = restPlaylists;
    delete likedLoading.value[pluginId];
  };

  /**
   * 向插件读取账号资料并同步登录状态
   * @param pluginId - 插件标识
   * @returns 账号资料，未登录为 null
   */
  const refreshProfile = async (pluginId: string): Promise<PlatformProfile | null> => {
    const request = Symbol();
    checkingProfiles.set(pluginId, request);
    try {
      const latest = await window.api.plugins.accountProfile(pluginId);
      if (checkingProfiles.get(pluginId) !== request) return null;
      if (!latest) {
        if (profiles.value[pluginId]) clear(pluginId);
        return null;
      }
      if (profiles.value[pluginId] && profiles.value[pluginId].userId !== latest.userId) {
        clear(pluginId);
      }
      const profile: PlatformProfile = {
        userId: latest.userId,
        nickname: latest.nickname || latest.userId,
        avatarUrl: latest.avatarUrl ?? "",
        isVip: latest.isVip === true,
      };
      profiles.value = { ...profiles.value, [pluginId]: profile };
      return profile;
    } finally {
      if (checkingProfiles.get(pluginId) === request) checkingProfiles.delete(pluginId);
    }
  };

  /**
   * 退出插件账号并清空其数据
   * @param pluginId - 插件标识
   */
  const logout = async (pluginId: string): Promise<void> => {
    await window.api.plugins.accountLogout(pluginId);
    clear(pluginId);
  };

  /**
   * 加载插件账号喜欢的歌曲
   * @param pluginId - 插件标识
   * @param force - 是否忽略已有数据重新拉取
   * @param probe - 轮询时若首屏和总数未变化则跳过后续页
   */
  const ensureLiked = async (pluginId: string, force = false, probe = false): Promise<void> => {
    const account = accounts.value.find((item) => item.pluginId === pluginId);
    if (!account?.supportsLiked || likedLoading.value[pluginId]) return;
    const partial = writes.get(pluginId)?.partial;
    if (!force && !partial && likedTracks.value[pluginId]) return;
    const generation = generations.get(pluginId) ?? 0;
    const revision = writes.get(pluginId)?.revision ?? 0;
    const previous = likedTracks.value[pluginId];
    likedLoading.value[pluginId] = true;
    try {
      const tracks: Track[] = [];
      const seen = new Set<string>();
      for (let page = 1; page <= LIKED_MAX_PAGES; page++) {
        const result = await window.api.plugins.libraryLiked({
          pluginId,
          source: account.source,
          page,
          limit: LIKED_PAGE_SIZE,
        });
        if ((generations.get(pluginId) ?? 0) !== generation) return;
        if (revision !== (writes.get(pluginId)?.revision ?? 0)) return;
        if (
          probe &&
          !partial &&
          page === 1 &&
          previous &&
          result.total === previous.length &&
          result.items.every((track, index) => track.id === previous[index]?.id)
        )
          return;
        for (const track of result.items) {
          if (seen.has(track.id)) continue;
          seen.add(track.id);
          tracks.push(track);
        }
        if (!result.hasMore || result.items.length === 0) break;
      }
      const state = writes.get(pluginId);
      if (state) state.partial = false;
      likedTracks.value = { ...likedTracks.value, [pluginId]: tracks };
    } finally {
      if ((generations.get(pluginId) ?? 0) === generation) delete likedLoading.value[pluginId];
    }
  };

  /**
   * 服务端确认后更新红心，防止较早发起的刷新覆盖本次修改
   * @param track - 内置 QQ 音乐或支持红心写入的脚本曲目
   * @returns 新的红心状态，重复操作或账号变化时返回 null
   */
  const toggleLike = async (track: Track): Promise<boolean | null> => {
    const pluginId = likePluginId(track);
    if (!pluginId) return null;
    const userId = profiles.value[pluginId]?.userId;
    if (!userId) return null;
    const qqId = qqSongId(track);
    const key = qqId ? String(qqId) : track.id;
    const state = writes.get(pluginId) ?? {
      pending: new Set<string>(),
      revision: 0,
      partial: false,
    };
    if (state.pending.has(key)) return null;
    writes.set(pluginId, state);
    state.pending.add(key);
    try {
      let changed: boolean;
      let liked: boolean;
      if (qqId) {
        liked = !qqLikedIds.value.has(qqId);
        const mid = track.source === "plugin" ? track.plugin?.musicInfo.id : track.id;
        const songMid = mid && mid !== key ? mid : undefined;
        changed = await window.api.plugins.writeQQPlaylist({
          userId,
          songId: qqId,
          songMid,
          liked,
        });
      } else {
        if (!track.plugin) return null;
        if (!likedTracks.value[pluginId]) await ensureLiked(pluginId);
        if (writes.get(pluginId) !== state || !likedTracks.value[pluginId]) return null;
        liked = !scriptLikedIds.value.has(track.id);
        changed = await window.api.plugins.librarySetLiked({
          pluginId,
          source: track.plugin.source,
          userId,
          songId: track.plugin.musicInfo.id,
          liked,
        });
      }
      if (writes.get(pluginId) !== state) return null;
      state.revision++;
      const previous = likedTracks.value[pluginId];
      if (!previous) state.partial = true;
      const rest = (previous ?? []).filter((item) =>
        qqId ? qqSongId(item) !== qqId : item.id !== track.id,
      );
      likedTracks.value = {
        ...likedTracks.value,
        [pluginId]: liked
          ? [toRaw(track), ...rest].slice(0, LIKED_PAGE_SIZE * LIKED_MAX_PAGES)
          : rest,
      };
      return changed ? liked : null;
    } finally {
      state.pending.delete(key);
    }
  };

  /**
   * 加载插件账号的歌单
   * @param pluginId - 插件标识
   * @param force - 是否忽略已有数据重新拉取
   */
  const ensurePlaylists = async (pluginId: string, force = false): Promise<void> => {
    const account = accounts.value.find((item) => item.pluginId === pluginId);
    if (!account?.supportsPlaylists && !account?.supportsAddTracks) return;
    if (!force && playlists.value[pluginId]) return;
    const generation = generations.get(pluginId) ?? 0;
    const list = await window.api.plugins.libraryPlaylists({ pluginId, source: account.source });
    if ((generations.get(pluginId) ?? 0) !== generation) return;
    playlists.value = { ...playlists.value, [pluginId]: list };
  };

  watch(
    accounts,
    (next, previous) => {
      const active = new Set(next.map((account) => account.pluginId));
      for (const account of previous ?? []) {
        if (!active.has(account.pluginId)) clear(account.pluginId);
      }
      const known = new Set((previous ?? []).map((account) => account.pluginId));
      for (const account of next) {
        if (known.has(account.pluginId)) continue;
        refreshProfile(account.pluginId).catch((err) => {
          console.warn("[pluginAccount] 读取账号资料失败", account.pluginId, err);
        });
      }
    },
    { immediate: true },
  );

  if (!plugins.loaded) void plugins.load();

  return {
    accounts,
    scriptAccounts,
    checkingProfiles,
    loggedInAccounts,
    profiles,
    likedTracks,
    likedLoading,
    qqLikedIds,
    scriptLikedIds,
    likePluginId,
    playlistAccount,
    toggleLike,
    playlists,
    refreshProfile,
    logout,
    ensureLiked,
    ensurePlaylists,
  };
});
