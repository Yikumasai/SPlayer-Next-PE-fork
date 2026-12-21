// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PluginErrorCodes } from "@shared/defaults/plugin-api";
import { pluginLibraryAddTracks, pluginLibraryPlaylists, pluginLibrarySetLiked } from "./account";

const { callAction, getRuntime, getGrantedPermissions } = vi.hoisted(() => ({
  callAction: vi.fn(),
  getRuntime: vi.fn(),
  getGrantedPermissions: vi.fn(),
}));
vi.mock("./registry", () => ({ pluginRegistry: { getRuntime, getGrantedPermissions } }));
vi.mock("./router", () => ({ callAction }));
vi.mock("./builtin/qqmusic", () => ({}));

const pluginId = "demo.library";
const account = { source: "demo", userId: "user-1" };
const like = { ...account, songId: "track-1", liked: false };
const add = { ...account, playlistId: "list-1", songIds: ["track-1", "track-2"] };

describe("插件账号曲库写入", () => {
  beforeEach(() => {
    const actions = [
      "musicSearch",
      "musicUrl",
      "libraryPlaylists",
      "librarySetLiked",
      "libraryAddTracks",
    ];
    getRuntime.mockReturnValue({
      enabled: true,
      account: { source: "demo" },
      status: { state: "ready", sources: { demo: { actions }, other: { actions } } },
    });
    getGrantedPermissions.mockReturnValue(["ui", "network"]);
  });

  it("保留可写标记，按当前用户和源内 ID 传递写入意图，区分修改与重复操作", async () => {
    const list = [
      { id: add.playlistId, name: "自建", writable: true },
      { id: "2", name: "收藏" },
    ];
    callAction
      .mockResolvedValueOnce({ list })
      .mockResolvedValueOnce({ changed: true })
      .mockResolvedValueOnce({ changed: false });
    expect(await pluginLibraryPlaylists({ pluginId, source: account.source })).toEqual(list);
    expect(await pluginLibrarySetLiked({ pluginId, ...like })).toBe(true);
    expect(callAction).toHaveBeenCalledWith(
      expect.anything(),
      "librarySetLiked",
      like,
      expect.any(Number),
    );
    expect(await pluginLibraryAddTracks({ pluginId, ...add })).toBe(false);
    expect(callAction).toHaveBeenCalledWith(
      expect.anything(),
      "libraryAddTracks",
      add,
      expect.any(Number),
    );
  });

  it("拒绝跨来源写入、未声明写入能力的插件和未授权账号", async () => {
    const unsupported = { code: PluginErrorCodes.ACTION_UNSUPPORTED };
    await expect(
      pluginLibrarySetLiked({ pluginId, ...like, source: "other" }),
    ).rejects.toMatchObject(unsupported);
    getRuntime().status.sources.demo.actions = ["musicSearch", "musicUrl", "libraryLiked"];
    await expect(pluginLibrarySetLiked({ pluginId, ...like })).rejects.toMatchObject(unsupported);
    getGrantedPermissions.mockReturnValue(["network"]);
    await expect(pluginLibraryAddTracks({ pluginId, ...add })).rejects.toMatchObject({
      code: PluginErrorCodes.PERMISSION_DENIED,
    });
    expect(callAction).not.toHaveBeenCalled();
  });

  it("不转发无效入参，也不把异常返回值视为成功", async () => {
    await expect(pluginLibrarySetLiked({ pluginId, ...like, userId: "" })).rejects.toThrow();
    await expect(
      pluginLibraryAddTracks({ pluginId, ...add, songIds: Array(101).fill("1") }),
    ).rejects.toThrow();
    expect(callAction).not.toHaveBeenCalled();
    callAction.mockResolvedValueOnce({ changed: "false" });
    await expect(pluginLibrarySetLiked({ pluginId, ...like })).rejects.toThrow();
  });
});
