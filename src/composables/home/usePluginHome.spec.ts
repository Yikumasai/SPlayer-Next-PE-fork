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

it("内置账号只显示一次，晚到的资料与喜欢列表不会恢复已退出账号", async () => {
  const store = usePluginsStore();
  store.loaded = true;
  const original = Promise.withResolvers<unknown>();
  plugins.accountProfile
    .mockReturnValueOnce(original.promise)
    .mockResolvedValueOnce({ userId: "2", nickname: "新账号" });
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
  const account = usePluginAccountStore();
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
