// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginErrorCodes } from "@shared/defaults/plugin-api";

const mocks = vi.hoisted(() => ({
  settings: new Map<string, unknown>(),
  qm: vi.fn(),
  kg: vi.fn(),
  callQQ: vi.fn(),
  callKG: vi.fn(),
  uin: vi.fn(),
  cookies: vi.fn(),
  session: vi.fn(),
  clearQQ: vi.fn(),
  merge: vi.fn(),
}));

vi.mock("electron", () => ({ app: { getVersion: () => "test" } }));
vi.mock("node:fs", () => ({ default: { existsSync: () => true, readFileSync: () => "" } }));
vi.mock("@main/store", () => ({
  store: {
    get: (key: string) => mocks.settings.get(key) ?? {},
    set: (key: string, value: unknown) => mocks.settings.set(key, value),
  },
}));
vi.mock("@main/utils/paths", () => ({ pluginsDir: "plugins" }));
vi.mock("@main/utils/logger", () => ({ coreLog: { info: vi.fn() }, pluginLog: { warn: vi.fn() } }));
vi.mock("@main/services/pluginAudio", () => ({}));
vi.mock("./host-process", () => ({
  pluginHost: { setOnHostLost: vi.fn(), setOnHostStable: vi.fn(), isReady: () => false },
}));
vi.mock("./host", () => ({}));
vi.mock("./storage", () => ({}));
vi.mock("./net", () => ({}));
vi.mock("@main/apis/qqmusic", () => ({
  callQQMusic: mocks.callQQ,
  clearQQMusicCookies: mocks.clearQQ,
  clearQQMusicCache: vi.fn(),
}));
vi.mock("@main/apis/qqmusic/core/request", () => ({
  qmRequest: mocks.qm,
  getQQMusicUin: mocks.uin,
  getQQMusicCookies: mocks.cookies,
  mergeQQMusicCookies: mocks.merge,
}));
vi.mock("@main/apis/kugou", () => ({ callKugou: mocks.callKG, getKugouSession: mocks.session }));
vi.mock("@main/apis/kugou/core/request", () => ({ kgGatewayRequest: mocks.kg }));
vi.mock("@main/apis/kugou/core/crypto", () => ({
  getDeviceMid: () => "device",
  signParamsKey: () => "signed",
}));

import { pluginRegistry } from "./registry";
import { resolveUrl, callMusicLyric } from "./router";
import { searchPluginTracks } from "./search";
import {
  pluginAccountProfile,
  pluginAccountQr,
  pluginAccountQrCheck,
  pluginAccountLogout,
  pluginDiscoverHome,
  pluginLibraryLiked,
  pluginLibraryPlaylist,
  pluginLibraryPlaylists,
  pluginWriteQQPlaylist,
} from "./account";

const qq = { pluginId: "splayer-builtin-qqmusic", source: "qqmusic" };
const kg = { pluginId: "splayer-builtin-kugou", source: "kugou" };
const qqSong = {
  id: 12,
  mid: "track",
  title: "测试",
  file: { media_mid: "media" },
  interval: 123,
  singer: [{ name: "歌手" }],
};

beforeAll(() => pluginRegistry.init());
beforeEach(() => {
  mocks.uin.mockReturnValue("123");
  mocks.cookies.mockReturnValue({ euin: "encoded" });
  mocks.session.mockReturnValue({ userid: "456", token: "private" });
});

describe("内置平台插件调度", () => {
  it("默认可用，外部脚本不能替换或卸载内置平台", async () => {
    expect(pluginRegistry.listInfo().map((item) => item.manifest.builtinPlatform)).toEqual([
      "qqmusic",
      "kugou",
    ]);
    await expect(
      pluginRegistry.installFromSource("/**\n * @name Test\n * @id splayer-builtin-qqmusic\n */\n"),
    ).rejects.toThrow("不能覆盖");
    await expect(pluginRegistry.uninstall(kg.pluginId)).rejects.toThrow("停用");
  });

  it("复用已有会话并通过插件账号动作扫码和退出", async () => {
    mocks.callQQ
      .mockResolvedValueOnce({ key: "key", content: "qr" })
      .mockResolvedValueOnce({ status: 4 })
      .mockResolvedValueOnce({
        loggedIn: true,
        profile: { userId: "123", nickname: "用户", token: "private" },
      });
    expect(await pluginAccountQr(qq.pluginId)).toEqual({ key: "key", content: "qr" });
    expect((await pluginAccountQrCheck(qq.pluginId, "key")).state).toBe("success");
    expect(await pluginAccountProfile(qq.pluginId)).toEqual({ userId: "123", nickname: "用户" });
    await pluginAccountLogout(qq.pluginId);
    expect(mocks.clearQQ).toHaveBeenCalledOnce();
  });

  it("微信扫码的生成和轮询使用相同的登录方式", async () => {
    mocks.callQQ
      .mockResolvedValueOnce({ key: "uuid", content: "qr" })
      .mockResolvedValueOnce({ status: 2 });
    const qr = await pluginAccountQr(qq.pluginId, "wx");
    expect(mocks.callQQ).toHaveBeenCalledWith("login_qr_key", { type: "wx" });
    expect((await pluginAccountQrCheck(qq.pluginId, qr.key)).state).toBe("scanned");
    expect(mocks.callQQ).toHaveBeenCalledWith("login_qr_check", { type: "wx", key: "uuid" });
  });
  it("停用取消在途请求，权限关闭后隐藏能力，恢复后可重新搜索", async () => {
    const pending = Promise.withResolvers<unknown>();
    mocks.callKG.mockReturnValueOnce(pending.promise);
    const search = searchPluginTracks({ ...kg, keyword: "歌曲" });
    await pluginRegistry.setEnabled(kg.pluginId, false);
    await expect(search).rejects.toMatchObject({ code: PluginErrorCodes.NOT_READY });
    pending.resolve({ songs: [], total: 0 });
    await pluginRegistry.setEnabled(kg.pluginId, true);
    await pluginRegistry.setPermission(kg.pluginId, "network", false);
    await expect(pluginDiscoverHome(kg)).rejects.toMatchObject({
      code: PluginErrorCodes.ACTION_UNSUPPORTED,
    });
    expect(mocks.kg).not.toHaveBeenCalled();
    await pluginRegistry.setPermission(kg.pluginId, "network", true);
    mocks.callKG.mockResolvedValueOnce({
      songs: [{ hash: "hash", name: "歌曲", albumAudioId: 123, albumId: 99 }],
      total: 1,
    });
    const result = await searchPluginTracks({ ...kg, keyword: "歌曲" });
    expect(result.items[0].plugin?.musicInfo).toMatchObject({
      id: "hash",
      audioId: 123,
      albumId: 99,
    });
  });
});

describe("QQ 音乐", () => {
  it("游客加载公开歌单和榜单，不请求私人推荐", async () => {
    mocks.uin.mockReturnValue("0");
    mocks.qm.mockResolvedValue({ songInfoList: [qqSong] });
    mocks.callQQ.mockResolvedValue({ playlists: [{ id: "2", name: "精选" }] });
    const sections = await pluginDiscoverHome(qq);
    expect(sections.map((s) => s.title)).toEqual(["推荐歌单", "新歌榜"]);
    expect(mocks.qm).toHaveBeenCalledOnce();
  });

  it("推荐过滤导航卡，单个分区故障不影响按 MID 取址与按数字 ID 取词", async () => {
    const card = { type: 500, subtype: 0, jumptype: 10014, id: "9", title: "精选" };
    mocks.qm.mockImplementation(async (_, method) => {
      if (method === "uniform_get_Dissinfo") return { songlist: [{ songInfo: qqSong }] };
      if (method === "get_recommend_feed")
        return {
          v_shelf: [{ v_niche: [{ v_card: [card, card, { ...card, id: "3", subtype: 1 }] }] }],
        };
      throw new Error("榜单离线");
    });
    const sections = await pluginDiscoverHome(qq);
    expect(sections[1].playlists.map((p) => p.id)).toEqual(["9"]);
    const track = sections[0].tracks[0];
    expect(track.duration).toBe(123000);
    const musicInfo = track.plugin!.musicInfo;
    mocks.callQQ.mockResolvedValueOnce({ data: [{ url: "https://audio.invalid", level: "hq" }] });
    expect(
      await resolveUrl({ ...qq, musicInfo: { ...musicInfo, songmid: musicInfo.id } }),
    ).toMatchObject({ quality: "hq" });
    expect(mocks.callQQ).toHaveBeenCalledWith("song_url", {
      mid: "track",
      mediaMid: "media",
      level: "hq",
    });
    mocks.callQQ.mockResolvedValueOnce({ lrc: "歌词", qrc: "逐字" });
    expect(
      await callMusicLyric(pluginRegistry.getRuntime(qq.pluginId)!, {
        source: qq.source,
        musicInfo,
      }),
    ).toMatchObject({ awlyric: "逐字" });
    expect(mocks.callQQ).toHaveBeenCalledWith(
      "lyric",
      expect.objectContaining({ id: "12", duration: 123 }),
    );
  });

  it("个性化歌曲按推荐顺序显示，批量查询排除非歌曲和重复项", async () => {
    mocks.qm.mockImplementation(async (_, method, params) => {
      if (method === "CgiGetTrackInfo") {
        expect(params.ids).toEqual([13, 12]);
        return { tracks: [qqSong, { ...qqSong, id: 13, mid: "second" }] };
      }
      if (method === "get_recommend_feed")
        return {
          v_shelf: [
            {
              id: 207,
              title_template: "根据{String}推荐",
              title_content: "偏好",
              miscellany: { songList: "13,12,50,12" },
              v_niche: [{ v_card: [{ id: "50", type: 500 }] }],
            },
          ],
        };
      throw new Error("其他分区不可用");
    });
    const [section] = await pluginDiscoverHome(qq);
    expect(section.title).toBe("根据偏好推荐");
    expect(section.tracks.map((track) => track.plugin?.musicInfo.id)).toEqual(["second", "track"]);
  });

  it("游客能打开公开歌单，无需提供个人账号标识", async () => {
    mocks.uin.mockReturnValue("0");
    mocks.qm.mockResolvedValueOnce({
      songlist: [qqSong],
      dirinfo: { title: "歌单" },
      total_song_num: 1,
    });
    const result = await pluginLibraryPlaylist({ ...qq, id: "9", page: 1, limit: 20 });
    expect(result.info?.name).toBe("歌单");
    expect(result.items[0].plugin?.musicInfo.id).toBe("track");
    expect(mocks.qm).toHaveBeenCalledWith(
      expect.any(String),
      "uniform_get_Dissinfo",
      expect.objectContaining({ disstid: 9, enc_host_uin: "" }),
    );
  });

  describe("扫码登录后的 QQ 音乐红心", () => {
    const args = { userId: "123", songId: 12, songMid: "track", liked: true };
    const request = vi.fn();
    /**
     * 构造账号接口的业务响应
     * @param data - 单曲状态或写入回执
     * @returns 模拟网关响应
     */
    const reply = (data: unknown) => Response.json({ code: 0, req_0: { code: "0", data } });

    beforeEach(() => {
      mocks.cookies.mockReturnValue({ qm_keyst: "Q_Hkey", tmeLoginType: "2" });
      vi.stubGlobal("fetch", request.mockReset());
    });
    afterEach(() => vi.unstubAllGlobals());

    it.each([true, false])("按 MID 核对状态，单次写入目录 201，目标状态为 %s", async (liked) => {
      request
        .mockResolvedValueOnce(reply({ m_fan: { track: !liked } }))
        .mockResolvedValueOnce(reply({ retCode: liked ? "0" : 0 }))
        .mockResolvedValueOnce(reply({ m_fan: { track: liked } }));
      expect(await pluginWriteQQPlaylist({ ...args, liked })).toBe(true);
      const read = {
        module: "music.musicasset.SongFavRead",
        method: "IsSongFanByMid",
        param: { v_songMid: ["track"] },
      };
      expect(
        request.mock.calls.map(([, init]) => {
          expect(init.headers.Cookie).toContain("qm_keyst=Q_Hkey");
          const body = JSON.parse(init.body);
          expect(body.comm).toMatchObject({ qq: "123", authst: "Q_Hkey", tmeLoginType: 2 });
          return body.req_0;
        }),
      ).toEqual([
        read,
        {
          module: "music.musicasset.PlaylistDetailWrite",
          method: liked ? "AddSonglist" : "DelSonglist",
          param: { dirId: 201, v_songInfo: [{ songId: 12, songType: 0 }] },
        },
        read,
      ]);
      expect(mocks.qm).not.toHaveBeenCalled();
    });

    it("状态一致时无需写入，切换账号后停止操作", async () => {
      await expect(pluginWriteQQPlaylist({ ...args, songId: 0 })).rejects.toThrow();
      await expect(pluginWriteQQPlaylist({ ...args, userId: "456" })).rejects.toThrow("账号已变更");
      expect(request).not.toHaveBeenCalled();
      request.mockResolvedValueOnce(reply({ m_fan: { track: true } }));
      expect(await pluginWriteQQPlaylist(args)).toBe(false);
      request.mockImplementationOnce(async () => {
        mocks.uin.mockReturnValue("456");
        return reply({ m_fan: { track: false } });
      });
      await expect(pluginWriteQQPlaylist(args)).rejects.toThrow("账号已变更");
      expect(request).toHaveBeenCalledTimes(2);
    });

    it("写入期间其他客户端已收藏时核对最终状态，不重复记录", async () => {
      request
        .mockResolvedValueOnce(reply({ m_fan: { track: false } }))
        .mockResolvedValueOnce(reply({ retCode: 80092 }))
        .mockResolvedValueOnce(reply({ m_fan: { track: true } }));
      expect(await pluginWriteQQPlaylist(args)).toBe(false);
      expect(request).toHaveBeenCalledTimes(3);
    });

    it("写入被拒绝或状态未改变时不重试、不报成功", async () => {
      request
        .mockResolvedValueOnce(reply({ m_fan: { track: false } }))
        .mockResolvedValueOnce(reply({ retCode: 1000 }))
        .mockResolvedValueOnce(reply({ m_fan: { track: false } }))
        .mockResolvedValueOnce(reply({ retCode: 0 }))
        .mockResolvedValueOnce(reply({ m_fan: { track: false } }));
      await expect(pluginWriteQQPlaylist(args)).rejects.toThrow("1000");
      await expect(pluginWriteQQPlaylist(args)).rejects.toThrow("未确认");
      expect(request).toHaveBeenCalledTimes(5);
    });

    it("仅有数字编号的旧队列仍可操作，不能把非零子状态当成成功", async () => {
      const legacy = { userId: "123", songId: 12, liked: false };
      request
        .mockResolvedValueOnce(reply({ retCode: 0 }))
        .mockResolvedValueOnce(
          Response.json({ code: 0, req_0: { code: "0", subcode: 42, data: { retCode: 0 } } }),
        );
      expect(await pluginWriteQQPlaylist(legacy)).toBe(true);
      await expect(pluginWriteQQPlaylist(legacy)).rejects.toThrow("0/42");
      expect(request).toHaveBeenCalledTimes(2);
    });
  });

  it("仅能向本人自建歌单写入，目录编号从服务端获取", async () => {
    const args = { userId: "123", playlistId: "own:42", songIds: [12] };
    mocks.cookies.mockReturnValue({ qm_keyst: "Q_Hkey" });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ code: 0, req_0: { data: { v_playlist: [] } } }))
        .mockResolvedValueOnce(
          Response.json({ code: 0, req_0: { data: { v_playlist: [{ tid: 42, dirId: 9 }] } } }),
        ),
    );
    mocks.qm.mockResolvedValueOnce({ retCode: 0 });
    try {
      await expect(pluginWriteQQPlaylist(args)).rejects.toThrow("不可写");
      expect(await pluginWriteQQPlaylist(args)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(mocks.qm).toHaveBeenLastCalledWith(
      "music.musicasset.PlaylistDetailWrite",
      "AddSonglist",
      expect.objectContaining({ dirId: 9, tid: 42 }),
      expect.any(Object),
    );
  });

  it("补取标识期间切换账号不会污染新账号", async () => {
    mocks.cookies.mockReturnValue({ qm_keyst: "Q_Hkey" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        mocks.uin.mockReturnValue("456");
        return Response.json({ code: 0, data: { creator: { encrypt_uin: "old" } } });
      }),
    );
    try {
      await expect(pluginLibraryLiked({ ...qq, page: 1, limit: 20 })).rejects.toThrow("账号已变更");
      expect(mocks.merge).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("只在服务端明确返回零首时将缺失曲目视为空列表", async () => {
    mocks.cookies.mockReturnValue({ qm_keyst: "Q_Hkey", euin: "encoded" });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ code: 0, req_0: { data: { total_song_num: 0 } } }))
        .mockResolvedValueOnce(
          Response.json({ code: 0, req_0: { data: { subcode: 42, total_song_num: 0 } } }),
        ),
    );
    try {
      const args = { ...qq, page: 1, limit: 20 };
      expect(await pluginLibraryLiked(args)).toEqual({ items: [], total: 0, hasMore: false });
      await expect(pluginLibraryLiked(args)).rejects.toThrow("0/42");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("微信登录缺少加密标识时从主页补取，区分喜欢、自建和收藏列表", async () => {
    mocks.cookies.mockReturnValue({ qm_keyst: "W_Xkey" });
    const bodies: { comm: Record<string, unknown>; req_0: Record<string, unknown> }[] = [];
    const data: Record<string, unknown> = {
      GetPlaylistByUin: {
        v_playlist: [
          { dirId: 201, tid: 1, dirName: "喜欢" },
          { dirId: 1, tid: 2, dirName: "我创建的" },
        ],
      },
      CgiGetPlaylistFavInfo: { v_list: [{ tid: 3, title: "我收藏的" }], hasmore: 0 },
      CgiGetDiss: { songlist: [qqSong], total_song_num: 101, hasmore: 0 },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes("fcg_get_profile_homepage")) {
          expect(url).toContain("userid=123");
          return Response.json({ code: 0, data: { creator: { encrypt_uin: "encoded" } } });
        }
        const body = JSON.parse(String(init?.body));
        bodies.push(body);
        return Response.json({ code: 0, req_0: { code: 0, data: data[body.req_0.method] } });
      }),
    );
    try {
      expect((await pluginLibraryPlaylists(qq)).map((p) => p.id)).toEqual(["own:2", "3"]);
      expect(mocks.merge).toHaveBeenCalledWith({ euin: "encoded" });
      expect(bodies[1].req_0.param).toMatchObject({ uin: "encoded", offset: 0 });
      const page = await pluginLibraryLiked({ ...qq, page: 2, limit: 100 });
      expect(page.hasMore).toBe(false);
      expect(bodies.at(-1)).toMatchObject({
        comm: { qq: "123", authst: "W_Xkey", tmeLoginType: 1 },
        req_0: {
          method: "CgiGetDiss",
          param: { disstid: 0, dirid: 201, song_begin: 100, enc_host_uin: "encoded" },
        },
      });
      await pluginLibraryPlaylist({ ...qq, id: "own:2", page: 1, limit: 100 });
      expect(bodies.at(-1)?.req_0.param).toMatchObject({ disstid: 2, dirid: 0 });
      expect(mocks.qm).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("账号读取歌单失败时回退到公开歌单", async () => {
    mocks.cookies.mockReturnValue({ qm_keyst: "Q_Hkey", euin: "encoded" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ code: 0, req_0: { code: 4000 } })),
    );
    mocks.qm.mockResolvedValueOnce({ songlist: [qqSong], dirinfo: { title: "公开" } });
    try {
      const result = await pluginLibraryPlaylist({ ...qq, id: "9", page: 1, limit: 20 });
      expect(result.info?.name).toBe("公开");
      await expect(pluginLibraryLiked({ ...qq, page: 1, limit: 20 })).rejects.toThrow("CgiGetDiss");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("酷狗音乐", () => {
  it("游客不拉播放历史，推荐接口出错仍可查看新歌和打开公开歌单", async () => {
    mocks.session.mockReturnValue({});
    mocks.kg
      .mockRejectedValueOnce(new Error("无推荐"))
      .mockResolvedValueOnce({ data: { special_list: [{ gid: "G1", name: "流行" }] } })
      .mockResolvedValueOnce({
        data: [{ SongName: "新歌", FileHash: "AB", MixSongID: 8, Duration: 150 }],
      });
    const [lists, fresh] = await pluginDiscoverHome(kg);
    expect(mocks.kg).toHaveBeenCalledTimes(3);
    expect(fresh.tracks[0].duration).toBe(150000);
    mocks.callKG.mockResolvedValueOnce({
      name: "流行",
      songs: [{ hash: "AB", name: "新歌", albumAudioId: 8 }],
    });
    const result = await pluginLibraryPlaylist({
      ...kg,
      id: lists.playlists[0].id,
      page: 1,
      limit: 10,
    });
    expect(result.items[0].plugin?.musicInfo.audioId).toBe(8);
    expect(result.info).not.toHaveProperty("songs");
  });

  it("解析嵌套推荐、封面和播放历史，播放时传递对应版本", async () => {
    mocks.kg
      .mockResolvedValueOnce({
        data: {
          song_list: [
            {
              base: { audio_name: "歌", album_audio_id: 42, album_id: 7 },
              audio_info: { hash: "AB", duration: 150 },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        data: {
          special_list: [{ gid: "pl", specialname: "推荐", flexible_cover: "http://img/{size}" }],
        },
      })
      .mockResolvedValueOnce({ data: [{ name: "歌手 - 歌名.mp3", hash: "CD", timelen: 123000 }] })
      .mockResolvedValueOnce({
        data: { songs: [{ ot: 2, info: { hash: "EF", songname: "播放过" } }] },
      });
    const sections = await pluginDiscoverHome(kg);
    expect(sections.map((s) => s.title)).toEqual(["每日推荐", "推荐歌单", "新歌速递", "最近播放"]);
    expect(sections[1].playlists[0].cover).toBe("https://img/300");
    expect(sections[2].tracks[0]).toMatchObject({
      title: "歌名",
      duration: 123000,
      artists: [{ name: "歌手" }],
    });
    expect(JSON.stringify(sections)).not.toContain("private");
    const musicInfo = sections[0].tracks[0].plugin!.musicInfo;
    mocks.callKG.mockResolvedValueOnce({
      data: { url: "https://audio.invalid", level: "lossless" },
    });
    await resolveUrl({
      ...kg,
      quality: "lossless",
      musicInfo: { ...musicInfo, songmid: musicInfo.id },
    });
    expect(mocks.callKG).toHaveBeenCalledWith("song_url", {
      hash: "AB",
      albumId: 7,
      audioId: 42,
      level: "lossless",
    });
  });
  it("我喜欢按云端顺序跨页合并，自建与公开歌单分别路由", async () => {
    const lists = {
      data: {
        info: [
          { listid: 7, name: "我喜欢" },
          { listid: 4, name: "自建" },
          { type: 1, listid: 6, name: "收藏", global_collection_id: "public" },
        ],
      },
    };
    mocks.kg
      .mockResolvedValueOnce(lists)
      .mockResolvedValueOnce(lists)
      .mockResolvedValueOnce({
        data: { count: 301, songs: [{ hash: "old", name: "旧歌", sort: 2 }] },
      })
      .mockResolvedValueOnce({ data: { songs: [{ hash: "new", name: "新歌", sort: 1 }] } });
    expect((await pluginLibraryPlaylists(kg)).map((p) => p.id)).toEqual(["own:4", "public"]);
    const first = await pluginLibraryLiked({ ...kg, page: 1, limit: 1 });
    const second = await pluginLibraryLiked({ ...kg, page: 2, limit: 1 });
    expect(first.items[0].title).toBe("新歌");
    expect(second.items[0].title).toBe("旧歌");
    expect(mocks.kg).toHaveBeenCalledTimes(4);
  });
});
