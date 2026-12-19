import { createPinia, setActivePinia } from "pinia";
import { ref, nextTick } from "vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePluginsStore } from "@/stores/plugins";
import { usePluginAccountStore } from "@/stores/pluginAccount";
import { usePluginHome, type HomePlatform } from "./usePluginHome";

const plugins = {
  discoverHome: vi.fn(),
  accountProfile: vi.fn(),
  accountLogout: vi.fn(),
  libraryLiked: vi.fn(),
  writeQQPlaylist: vi.fn(),
};
const pluginId = "splayer-builtin-qqmusic";
const qq = {
  key: "plugin:" + pluginId + ":qqmusic",
  pluginId,
  source: "qqmusic",
  label: "QQ 音乐",
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.stubGlobal("api", { plugins });
});
afterEach(() => vi.unstubAllGlobals());

it("账号切换时按用户隔离首页缓存并立即清空上次结果", async () => {
  const account = ref("a");
  const home = usePluginHome(ref(qq), account);
  plugins.discoverHome
    .mockResolvedValueOnce([{ title: "A" }])
    .mockResolvedValueOnce([{ title: "B" }]);
  await home.load();
  expect(home.sections.value[0].title).toBe("A");
  await home.load(false, true);
  expect(home.sections.value).toEqual([]);
  expect(home.loading.value).toBe(true);
  account.value = "b";
  await home.load();
  expect(home.sections.value[0].title).toBe("B");
  account.value = "a";
  await home.load();
  expect(home.sections.value[0].title).toBe("A");
  expect(plugins.discoverHome).toHaveBeenCalledTimes(2);
});

it("切回默认平台后丢弃慢请求", async () => {
  const platform = ref<HomePlatform>(qq);
  const home = usePluginHome(platform, ref(""));
  const response = Promise.withResolvers<unknown>();
  plugins.discoverHome.mockReturnValueOnce(response.promise);
  const pending = home.load(true);
  platform.value = { key: "netease", label: "NCM" };
  await home.load();
  response.resolve([{ title: "迟到的分区" }]);
  await pending;
  expect(home.sections.value).toEqual([]);
  expect(home.loading.value).toBe(false);
});

/** 配置仅启用内置 QQ 音乐的插件列表 */
const setupQQ = () => {
  const store = usePluginsStore();
  store.loaded = true;
  store.list = [
    {
      manifest: {
        id: pluginId,
        builtinPlatform: "qqmusic",
        name: qq.label,
        version: "1",
        apiLevel: 6,
        grant: ["network", "ui"],
        hash: "",
        installedAt: 0,
        fileName: "",
      },
      enabled: true,
      permissions: { network: true, ui: true },
      status: {
        state: "ready",
        account: { source: "qqmusic", name: qq.label },
        sources: {
          qqmusic: { name: qq.label, actions: ["musicSearch", "musicUrl", "libraryLiked"] },
        },
      },
    },
  ];
  return usePluginAccountStore();
};

it("外部喜欢在刷新后出现，过期刷新不会恢复已取消的红心，写入失败不改变列表", async () => {
  plugins.accountProfile.mockResolvedValue({ userId: "2" });
  const account = setupQQ();
  await account.refreshProfile(pluginId);
  const track = {
    id: "plugin:qq:mid",
    source: "plugin",
    title: "歌曲",
    artists: [],
    duration: 1000,
    plugin: { pluginId, source: "qqmusic", musicInfo: { id: "mid", name: "歌曲", songId: "12" } },
  } as const;
  const page = { items: [track], total: 1, hasMore: false };
  const late = Promise.withResolvers<unknown>();
  plugins.libraryLiked
    .mockResolvedValueOnce({ items: [], total: 0, hasMore: false })
    .mockResolvedValueOnce(page)
    .mockReturnValueOnce(late.promise);
  await account.ensureLiked(pluginId);
  await account.ensureLiked(pluginId, true, true);
  expect(account.qqLikedIds.has(12)).toBe(true);
  const refresh = account.ensureLiked(pluginId, true);
  const current = account.likedTracks[pluginId][0];
  plugins.writeQQPlaylist.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("失败"));
  await account.toggleQQLike(current);
  expect(plugins.writeQQPlaylist).toHaveBeenCalledWith({
    userId: "2",
    songId: 12,
    songMid: "mid",
    liked: false,
  });
  late.resolve(page);
  await refresh;
  await expect(account.toggleQQLike(current)).rejects.toThrow();
  expect(account.likedTracks[pluginId]).toEqual([]);
});

it("喜欢列表加载失败后可以独立点红心，局部结果不阻止后续同步", async () => {
  plugins.accountProfile.mockResolvedValue({ userId: "2" });
  const account = setupQQ();
  await account.refreshProfile(pluginId);
  plugins.libraryLiked.mockRejectedValueOnce(new Error("无法获取歌单"));
  await expect(account.ensureLiked(pluginId)).rejects.toThrow();
  const track = {
    id: "mid",
    extId: "12",
    source: "qqmusic" as const,
    title: "歌曲",
    artists: [],
    duration: 1000,
  };
  plugins.writeQQPlaylist.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await account.toggleQQLike(track)).toBe(true);
  expect(plugins.libraryLiked).toHaveBeenCalledTimes(1);
  expect(plugins.writeQQPlaylist).toHaveBeenCalledWith({
    userId: "2",
    songId: 12,
    songMid: "mid",
    liked: true,
  });
  expect(account.qqLikedIds.has(12)).toBe(true);
  plugins.libraryLiked.mockResolvedValueOnce({
    items: [track, { ...track, id: "other", extId: "13" }],
    total: 2,
    hasMore: false,
  });
  await account.ensureLiked(pluginId);
  expect(account.qqLikedIds.has(13)).toBe(true);
  expect(await account.toggleQQLike(track)).toBeNull();
  expect(account.qqLikedIds.has(12)).toBe(false);
});

it("内置账号只显示一次，晚到的资料与喜欢列表不会恢复已退出账号", async () => {
  const original = Promise.withResolvers<unknown>();
  plugins.accountProfile
    .mockReturnValueOnce(original.promise)
    .mockResolvedValueOnce({ userId: "2", nickname: "新账号" });
  const account = setupQQ();
  expect(account.accounts).toHaveLength(1);
  expect(account.scriptAccounts).toHaveLength(0);
  expect(account.checkingProfiles.has(pluginId)).toBe(true);
  await account.refreshProfile(pluginId);
  expect(account.profiles[pluginId].userId).toBe("2");
  const page = Promise.withResolvers<unknown>();
  plugins.libraryLiked.mockReturnValueOnce(page.promise);
  const pending = account.ensureLiked(pluginId);
  await account.logout(pluginId);
  original.resolve({ userId: "1", nickname: "旧账号" });
  page.resolve({ items: [{ id: "old" }], hasMore: false });
  await pending;
  await nextTick();
  expect(account.profiles[pluginId]).toBeUndefined();
  expect(account.likedTracks[pluginId]).toBeUndefined();
  expect(account.checkingProfiles.size).toBe(0);
});
