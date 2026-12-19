import type { Track } from "@shared/types/player";
import { useLibraryStore } from "@/stores/library";
import { useUserStore } from "@/stores/user";
import { useSettingsStore } from "@/stores/settings";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";
import { useStreamingStore } from "@/stores/streaming";
import { QQ_PLUGIN_ID, qqSongId, usePluginAccountStore } from "@/stores/pluginAccount";

/**
 * 记一次收藏变更
 * @param track - 歌曲
 * @param liked - 是否已收藏
 */
const recordFavoriteChange = (track: Track, liked: boolean): void => {
  try {
    window.api.stats.recordFavorite({ track: toRaw(track), action: liked ? "add" : "remove" });
  } catch (err) {
    console.warn("[favorite] 记录收藏统计失败", err);
  }
};

/**
 * 提供按歌曲来源分发的收藏状态与操作
 * @returns 收藏状态查询与切换方法
 */
export const useFavorite = () => {
  const library = useLibraryStore();
  const user = useUserStore();
  const settings = useSettingsStore();
  const streaming = useStreamingStore();
  const accounts = usePluginAccountStore();
  const t = (key: string): string => i18n.global.t(key);

  /**
   * 同步喜欢到 Last.fm（未开启/未连接时由主进程静默兜底）
   * @param track - 歌曲
   * @param loved - 是否已喜欢
   */
  const syncLastfmLove = (track: Track, loved: boolean): void => {
    if (!settings.system.lastfm.enabled || !settings.system.lastfm.loveSync) return;
    const artist = track.artists?.[0]?.name ?? "";
    if (!artist || !track.title) return;
    void window.api.lastfm.love(artist, track.title, loved).catch(() => {});
  };

  /**
   * 当前 Track 是否已收藏
   * @param track - 歌曲
   * @returns 是否已收藏
   */
  const isLiked = (track: Track | null | undefined): boolean => {
    if (!track) return false;
    if (track.source === "local") return library.isLiked(track.id);
    if (track.source === "netease") return user.isLiked(track.id);
    if (track.source === "streaming") return streaming.isFavorite(track);
    const id = qqSongId(track);
    if (id) return accounts.qqLikedIds.has(id);
    return false;
  };

  /**
   * 是否支持收藏
   * @param track - 歌曲
   * @returns 是否支持收藏
   */
  const isSupported = (track: Track | null | undefined): boolean => {
    if (!track) return false;
    if (track.source === "local") return true;
    if (track.source === "netease") return user.isLoggedIn;
    if (qqSongId(track)) return !!accounts.profiles[QQ_PLUGIN_ID];
    if (track.source === "streaming")
      return Boolean(
        track.serverId &&
        track.originalId &&
        streaming.servers.some((server) => server.id === track.serverId),
      );
    return false;
  };

  /**
   * 切换收藏
   * @param track - 歌曲
   */
  const toggle = async (track: Track | null | undefined): Promise<void> => {
    if (!track) return;
    if (track.source === "streaming" || qqSongId(track)) {
      if (track.source !== "streaming" && !accounts.profiles[QQ_PLUGIN_ID]) {
        toast.warning(t("liked.toast.needLogin"));
        return;
      }
      let favorite: boolean | null;
      try {
        favorite =
          track.source === "streaming"
            ? await streaming.toggleFavorite(track)
            : await accounts.toggleQQLike(track);
      } catch (err) {
        console.warn("[favorite] 更新收藏失败", err);
        toast.error(t("liked.toast.failed"));
        return;
      }
      if (favorite === null) return;
      recordFavoriteChange(track, favorite);
      syncLastfmLove(track, favorite);
      toast.success(t(favorite ? "liked.toast.added" : "liked.toast.removed"));
      return;
    }
    if (track.source === "local") {
      const next = library.toggleLike(track.id);
      recordFavoriteChange(track, next);
      syncLastfmLove(track, next);
      toast.success(t(next ? "liked.toast.added" : "liked.toast.removed"));
      return;
    }
    if (track.source === "netease") {
      if (user.isLikePending(track.id)) return;
      if (!user.isLoggedIn) {
        toast.warning(t("liked.toast.needLogin"));
        return;
      }
      const wasLiked = user.isLiked(track.id);
      const ok = await user.toggleLike(track.id);
      if (!ok) {
        toast.error(t("liked.toast.failed"));
        return;
      }
      recordFavoriteChange(track, !wasLiked);
      syncLastfmLove(track, !wasLiked);
      toast.success(t(wasLiked ? "liked.toast.removed" : "liked.toast.added"));
      return;
    }
    toast.warning(t("liked.toast.unsupported"));
  };

  return { isLiked, isSupported, toggle, qqSongId };
};
