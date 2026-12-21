import { createPinia, setActivePinia } from "pinia";
import { isProxy, reactive } from "vue";
import { afterEach, expect, it, vi } from "vitest";
import type { Track } from "@shared/types/player";
import { usePluginsStore } from "@/stores/plugins";
import { QQ_PLUGIN_ID, usePluginAccountStore } from "@/stores/pluginAccount";
import { toast } from "./useToast";
import { useFavorite } from "./useFavorite";

vi.mock("@/i18n", () => ({ default: { global: { t: (key: string) => key } } }));
vi.mock("@/stores/library", () => ({ useLibraryStore: () => ({}) }));
vi.mock("@/stores/user", () => ({ useUserStore: () => ({}) }));
vi.mock("@/stores/streaming", () => ({ useStreamingStore: () => ({}) }));
vi.mock("@/stores/settings", () => ({
  useSettingsStore: () => ({ system: { lastfm: { enabled: false } } }),
}));
vi.mock("./useToast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => vi.unstubAllGlobals());

it("插件红心同步到多个入口，重复点击、旧列表和已退出账号的响应不覆盖新状态", async () => {
  setActivePinia(createPinia());
  const pluginId = "test.bodian";
  const source = "bodian";
  const track: Track = {
    source: "plugin",
    id: `plugin:${pluginId}:${source}:77`,
    title: "歌曲",
    artists: [],
    duration: 1000,
    plugin: { pluginId, source, musicInfo: { id: "77", name: "歌曲" } },
  };
  const plugins = {
    accountProfile: vi.fn().mockResolvedValue({ userId: "42" }),
    accountLogout: vi.fn(),
    libraryLiked: vi.fn().mockResolvedValue({ items: [track], hasMore: false }),
    librarySetLiked: vi.fn(),
  };
  const recordFavorite = vi.fn();
  vi.stubGlobal("api", { plugins, stats: { recordFavorite } });
  const store = usePluginsStore();
  store.loaded = true;
  store.list = [
    {
      manifest: {
        id: pluginId,
        name: "波点音乐",
        version: "1.3.0",
        apiLevel: 5,
        grant: ["network", "ui"],
        hash: "",
        installedAt: 0,
        fileName: "bodian.js",
      },
      enabled: true,
      permissions: { network: true, ui: true },
      status: {
        state: "ready",
        account: { source, name: "波点音乐" },
        sources: {
          [source]: {
            name: "波点音乐",
            actions: ["musicSearch", "musicUrl", "libraryLiked", "librarySetLiked"],
          },
        },
      },
    },
  ];
  const account = usePluginAccountStore();
  const bar = useFavorite();
  const lyrics = useFavorite();
  expect(bar.canShowLike(track)).toBe(true);
  expect(bar.isSupported(track)).toBe(false);
  expect(lyrics.canAddToPlaylist(track)).toBe(false);
  expect(bar.canShowLike({ ...track, plugin: { ...track.plugin!, source: "other" } })).toBe(false);
  await account.refreshProfile(pluginId);
  await account.ensureLiked(pluginId);
  expect(bar.isSupported(track)).toBe(true);
  expect(lyrics.isLiked(track)).toBe(true);

  const stale = Promise.withResolvers<unknown>();
  plugins.libraryLiked.mockReturnValueOnce(stale.promise);
  const refresh = account.ensureLiked(pluginId, true);
  const remove = Promise.withResolvers<boolean>();
  plugins.librarySetLiked.mockReturnValueOnce(remove.promise);
  const click = bar.toggle(track);
  await lyrics.toggle(track);
  expect(plugins.librarySetLiked).toHaveBeenCalledExactlyOnceWith({
    pluginId,
    source,
    userId: "42",
    songId: "77",
    liked: false,
  });
  expect(bar.isLiked(track)).toBe(true);
  remove.resolve(true);
  await click;
  stale.resolve({ items: [track], hasMore: false });
  await refresh;
  expect(lyrics.isLiked(track)).toBe(false);
  expect(account.likedTracks[pluginId]).toEqual([]);

  plugins.librarySetLiked.mockResolvedValueOnce(true);
  await lyrics.toggle(track);
  expect(bar.isLiked(track)).toBe(true);
  expect(account.likedTracks[pluginId]).toEqual([track]);
  const late = Promise.withResolvers<boolean>();
  plugins.librarySetLiked.mockReturnValueOnce(late.promise);
  const pending = lyrics.toggle(track);
  await account.logout(pluginId);
  late.resolve(true);
  await pending;
  expect(account.likedTracks[pluginId]).toBeUndefined();
  expect(bar.isLiked(track)).toBe(false);
  expect(recordFavorite).toHaveBeenCalledTimes(2);
});

it("QQ 音乐扫码后可在列表加载时点红心，统计异常不误报收藏失败", async () => {
  setActivePinia(createPinia());
  usePluginsStore().loaded = true;
  const writeQQPlaylist = vi
    .fn()
    .mockResolvedValueOnce(true)
    .mockRejectedValueOnce(new Error("拒绝写入"));
  const recordFavorite = vi.fn<(event: { track: Track; action: string }) => void>(() => {
    throw new Error("统计不可用");
  });
  vi.stubGlobal("api", { plugins: { writeQQPlaylist }, stats: { recordFavorite } });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const account = usePluginAccountStore();
  account.profiles[QQ_PLUGIN_ID] = { userId: "123", nickname: "用户", avatarUrl: "", isVip: false };
  account.likedLoading[QQ_PLUGIN_ID] = true;
  const favorite = useFavorite();
  const track = reactive<Track>({
    source: "plugin",
    id: "plugin:qq:mid",
    title: "歌曲",
    artists: [],
    duration: 1000,
    plugin: {
      pluginId: QQ_PLUGIN_ID,
      source: "qqmusic",
      musicInfo: { id: "mid", name: "歌曲", songId: "12" },
    },
  });

  expect(favorite.isSupported(track)).toBe(true);
  await favorite.toggle(track);
  expect(favorite.isLiked(track)).toBe(true);
  expect(recordFavorite).toHaveBeenCalledWith({ track: expect.any(Object), action: "add" });
  expect(isProxy(recordFavorite.mock.calls[0][0].track)).toBe(false);
  expect(toast.success).toHaveBeenCalledWith("liked.toast.added");
  expect(toast.error).not.toHaveBeenCalled();

  await favorite.toggle(track);
  expect(favorite.isLiked(track)).toBe(true);
  expect(toast.error).toHaveBeenCalledWith("liked.toast.failed");
  expect(recordFavorite).toHaveBeenCalledTimes(1);
});
