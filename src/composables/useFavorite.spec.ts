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
