import { flushPromises, mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createI18n } from "vue-i18n";
import type { Track } from "@shared/types/player";
import { usePluginsStore } from "@/stores/plugins";
import { usePluginAccountStore } from "@/stores/pluginAccount";
import PlaylistPickerDialog from "./PlaylistPickerDialog.vue";

const pluginId = "test.bodian";
const source = "bodian";
const name = "波点音乐";
const plugins = {
  accountProfile: vi.fn(),
  accountLogout: vi.fn(),
  libraryPlaylists: vi.fn(),
  libraryAddTracks: vi.fn(),
};
const addLocal = vi.fn();

vi.mock("@/stores/playlist", () => ({
  usePlaylistStore: () => ({
    localPlaylists: [{ id: "local", title: "本地歌单" }],
    addTracks: addLocal,
  }),
}));
vi.mock("@/stores/user", () => ({ useUserStore: () => ({ createdPlaylists: [] }) }));
vi.mock("@/composables/useToast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("./PlaylistCreateDialog.vue", () => ({ default: { template: "<div />" } }));

beforeEach(() => {
  vi.stubGlobal("api", { plugins });
  plugins.accountProfile.mockResolvedValue({ userId: "88", nickname: "用户" });
  plugins.libraryPlaylists.mockResolvedValue([
    { id: "5-1", name: "自建", writable: true },
    { id: "5-2", name: "我喜欢", writable: false },
    { id: "4-3", name: "他人的歌单" },
  ]);
});
afterEach(() => vi.unstubAllGlobals());

/**
 * 构造来源内的歌曲 ID 与宿主 ID 不同的曲目
 * @param id - 波点歌曲 ID
 */
const song = (id: string): Track => ({
  source: "plugin",
  id: `plugin:${pluginId}:${source}:${id}`,
  title: "歌曲",
  artists: [],
  duration: 1000,
  plugin: { pluginId, source, musicInfo: { id, name: "歌曲" } },
});

/**
 * 模拟安装并登录支持添加歌曲的插件后打开歌单选择器
 * @param tracks - 待添加的歌曲
 */
const openPicker = async (tracks: Track[]) => {
  const pinia = createPinia();
  const store = usePluginsStore(pinia);
  store.loaded = true;
  store.list = [
    {
      manifest: {
        id: pluginId,
        name,
        version: "1",
        apiLevel: 7,
        grant: ["ui", "network"],
        hash: "",
        installedAt: 0,
        fileName: "",
      },
      enabled: true,
      permissions: { ui: true, network: true },
      status: {
        state: "ready",
        account: { source, name },
        sources: {
          [source]: {
            name,
            actions: [
              "musicSearch",
              "musicUrl",
              "libraryPlaylist",
              "libraryPlaylists",
              "libraryAddTracks",
            ],
          },
        },
      },
    },
  ];
  const wrapper = mount(PlaylistPickerDialog, {
    props: { open: true, mode: "local", tracks },
    global: {
      plugins: [pinia, createI18n({ legacy: false, missingWarn: false, fallbackWarn: false })],
      stubs: {
        SDialog: { template: "<div><slot /></div>" },
        SButton: true,
        STabs: { props: ["tabs"], template: "<span>{{ tabs[1].label }}</span>" },
        SImg: { template: "<img />" },
      },
    },
  });
  await flushPromises();
  return wrapper;
};

it("在线歌单只列出可写项，写入去重后的源内 ID", async () => {
  const wrapper = await openPicker([song("3"), song("5"), song("3")]);
  expect(wrapper.text()).toContain(name);
  expect(wrapper.findAll("img")).toHaveLength(1);
  plugins.libraryAddTracks.mockResolvedValueOnce(true);
  await wrapper.get('img[alt="自建"]').trigger("click");
  await flushPromises();
  expect(plugins.libraryAddTracks).toHaveBeenCalledWith({
    pluginId,
    source,
    userId: "88",
    playlistId: "5-1",
    songIds: ["3", "5"],
  });
  expect(wrapper.emitted("update:open")).toEqual([[false]]);
  wrapper.unmount();
});

it("混合来源仅允许添加到本地歌单", async () => {
  const tracks = [song("3"), { ...song("4"), source: "local" as const }];
  const wrapper = await openPicker(tracks);
  expect(plugins.libraryPlaylists).not.toHaveBeenCalled();
  await wrapper.get('img[alt="本地歌单"]').trigger("click");
  expect(addLocal).toHaveBeenCalledWith("local", tracks);
  expect(plugins.libraryAddTracks).not.toHaveBeenCalled();
  wrapper.unmount();
});

it("写入期间退出账号时停止后续批次，不关闭新的歌单选择器", async () => {
  const wrapper = await openPicker(Array.from({ length: 101 }, (_, i) => song(String(i + 1))));
  const pending = Promise.withResolvers<boolean>();
  plugins.libraryAddTracks.mockReturnValueOnce(pending.promise);
  await wrapper.get('img[alt="自建"]').trigger("click");
  await usePluginAccountStore().logout(pluginId);
  pending.resolve(true);
  await flushPromises();
  expect(plugins.libraryAddTracks).toHaveBeenCalledOnce();
  expect(plugins.libraryAddTracks.mock.calls[0][0].songIds).toHaveLength(100);
  expect(wrapper.emitted("update:open")).toBeUndefined();
  wrapper.unmount();
});
