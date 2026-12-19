import { callQQMusic } from "@main/apis/qqmusic";
import {
  getQQMusicCookies,
  getQQMusicUin,
  mergeQQMusicCookies,
  qmRequest,
} from "@main/apis/qqmusic/core/request";
import { normalizeQMSong, type QMAudioInfo } from "@main/apis/qqmusic/core/song";
import { getLocale } from "@main/utils/i18n";
import type {
  LibraryPageReq,
  LibraryPlaylistRes,
  PluginPlaylistInfo,
  QQPlaylistWrite,
  MusicSearchCandidate,
  DiscoverHomeSection,
} from "@shared/types/plugin";
import { collectSections, toCandidate } from "./common";

interface SongRow extends QMAudioInfo {
  songInfo?: QMAudioInfo;
  track_info?: QMAudioInfo;
  musicData?: QMAudioInfo;
  songid?: number;
  songmid?: string;
  songMid?: string;
  songId?: number;
  strMediaMid?: string;
  songname?: string;
  albummid?: string;
  albumname?: string;
}

interface PlaylistPage {
  code?: number;
  subcode?: number;
  songlist?: SongRow[];
  total_song_num?: number;
  hasmore?: boolean | number;
  dirinfo?: { title?: string; picurl?: string; desc?: string; host_nick?: string };
}

interface PlaylistRow {
  tid?: number;
  dissid?: number;
  id?: number;
  dirId?: number;
  dirName?: string;
  title?: string;
  dissname?: string;
  name?: string;
  bigpicUrl?: string;
  picUrl?: string;
  picurl?: string;
  coverUrl?: string;
  logo?: string;
  songNum?: number;
  songnum?: number;
  desc?: string;
}

interface Card {
  type: number;
  subtype: number;
  jumptype: number;
  id: string;
  title: string;
  cover: string;
}

/**
 * 兼容榜单、推荐与歌单中的歌曲包装和旧版字段
 * @param row - 平台歌曲行
 * @returns 带歌曲数字 ID、MID 和媒体 MID 的候选
 */
const song = (row: SongRow): MusicSearchCandidate => {
  const raw: SongRow = row.musicData ?? row.songInfo ?? row.track_info ?? row;
  return toCandidate(
    normalizeQMSong({
      ...raw,
      id: raw.id ?? raw.songid ?? raw.songId,
      mid: raw.mid || raw.songmid || raw.songMid,
      file: raw.file ?? { media_mid: raw.strMediaMid },
      name: raw.name || raw.songname,
      album: raw.album ?? { mid: raw.albummid, name: raw.albumname },
    }),
  );
};

/**
 * 登录后优先读取个性化歌单，排除无法作为歌单打开的导航卡和每日混播
 * @param loggedIn - 是否已有登录会话
 * @returns 可直接打开的歌单
 */
const recommendations = async (loggedIn: boolean): Promise<PluginPlaylistInfo[]> => {
  if (loggedIn) {
    const feed = await qmRequest<{ v_shelf?: { v_niche?: { v_card?: Card[] }[] }[] }>(
      "music.recommend.RecommendFeed",
      "get_recommend_feed",
      { direction: 0, page: 1, s_num: 0, v_cache: [] },
      { session: false, comm: { ct: 20, cv: 13020008 } },
    ).catch(() => null);
    const playlists = (feed?.v_shelf ?? [])
      .flatMap((shelf) => shelf.v_niche ?? [])
      .flatMap((niche) => niche.v_card ?? [])
      .filter(
        (card) =>
          card.type === 500 &&
          card.subtype === 0 &&
          card.jumptype === 10014 &&
          Number(card.id) > 0 &&
          card.title,
      )
      .map((card) => ({ id: String(card.id), name: card.title, cover: card.cover }));
    if (playlists.length) return playlists;
  }
  return (await callQQMusic("recommend_playlists", { limit: 12 })).playlists;
};

/**
 * 按首页卡片顺序批量补全个性化歌曲，排除同一组中的节目和歌单
 * @returns 最多三个有歌曲的推荐分区
 */
const personalSongs = async (): Promise<DiscoverHomeSection[]> => {
  const options = {
    session: false,
    signal: AbortSignal.timeout(10000),
    comm: { ct: 20, cv: 2276, platform: "wk_v17", g_tk: 0, g_tk_new_20200303: 0 },
  };
  const feed = await qmRequest<{
    v_shelf?: {
      id: number;
      title_template?: string;
      title_content?: string;
      miscellany?: { songList?: string };
      v_niche?: { v_card?: Card[] }[];
    }[];
  }>(
    "music.recommend.RecommendFeed",
    "get_recommend_feed",
    { direction: 0, page: 1, s_num: 0, v_cache: [], v_uniq: [] },
    options,
  );
  const groups = (feed.v_shelf ?? [])
    .filter((shelf) => Number(shelf.id) === 207)
    .slice(0, 3)
    .map((shelf) => {
      const cards = (shelf.v_niche ?? []).flatMap((niche) => niche.v_card ?? []);
      const songs = cards.filter((card) => card.type === 200).map((card) => Number(card.id));
      const other = new Set(
        cards.filter((card) => card.type !== 200).map((card) => Number(card.id)),
      );
      const ordered = (shelf.miscellany?.songList ?? "")
        .split(",")
        .map(Number)
        .filter(
          (id) => Number.isSafeInteger(id) && id > 0 && (!other.has(id) || songs.includes(id)),
        );
      const title = (shelf.title_template || "{String}")
        .replaceAll("{String}", shelf.title_content ?? "")
        .replaceAll("\u2062", "")
        .trim();
      return {
        title: title || (getLocale() === "en-US" ? "For you" : "为你推荐"),
        ids: [...new Set(ordered.length ? ordered : songs)].slice(0, 20),
      };
    });
  const ids = [...new Set(groups.flatMap((group) => group.ids))];
  if (!ids.length) return [];
  const { tracks } = await qmRequest<{ tracks: SongRow[] }>(
    "music.trackInfo.UniformRuleCtrl",
    "CgiGetTrackInfo",
    { ids, types: ids.map(() => 0) },
    options,
  );
  const byId = new Map(tracks.map(song).map((item) => [Number(item.songId), item]));
  return groups.map((group) => ({
    title: group.title,
    tracks: group.ids.flatMap((id) => byId.get(id) ?? []),
  }));
};

/** 账号接口网关，与 mygo 插件一致使用 req_0 包装 */
const AUTH_URL = "https://u.y.qq.com/cgi-bin/musicu.fcg";
/** 公开主页接口，可按数字账号查询收藏和歌单接口所需的加密标识 */
const PROFILE_URL = "https://c6.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg";
/** 账号接口超时 */
const AUTH_TIMEOUT_MS = 10000;

interface Account {
  musicid: string;
  musickey: string;
  /** 1 为微信登录，2 为 QQ 登录 */
  loginType: number;
}

/**
 * 获取当前账号的自建歌单及写入所需的目录编号
 * @param account - QQ 音乐账号
 * @returns 自建歌单
 */
const ownedPlaylists = (account: Account) =>
  authRpc<{ v_playlist?: PlaylistRow[] }>(
    account,
    "music.musicasset.PlaylistBaseRead",
    "GetPlaylistByUin",
    { uin: account.musicid },
  );

/**
 * 修改红心或向自建歌单加歌，写入前重新确认歌单归属
 * @param args - 账号和曲库操作
 * @returns 是否新增或移除了歌曲
 */
export const writeQQPlaylist = async (args: QQPlaylistWrite): Promise<boolean> => {
  const account = requireAccount();
  if (account.musicid !== args.userId) throw new Error("QQ 音乐账号已变更");
  if ("liked" in args) {
    const { songId, songMid, liked } = args;
    /**
     * 核对当前账号的单曲红心状态
     * @param mid - 歌曲 MID
     * @returns 是否已喜欢
     */
    const readLiked = async (mid: string): Promise<boolean> => {
      const data = await authRpc<{ m_fan?: Record<string, boolean> }>(
        account,
        "music.musicasset.SongFavRead",
        "IsSongFanByMid",
        { v_songMid: [mid] },
      );
      if (getQQMusicUin() !== account.musicid) throw new Error("QQ 音乐账号已变更");
      const value = data.m_fan?.[mid];
      if (typeof value !== "boolean") throw new Error("QQ 音乐未返回单曲喜欢状态");
      return value;
    };
    // 旧队列可能仅有数字编号，此时按写入回执判断结果
    if (songMid && (await readLiked(songMid)) === liked) return false;
    const method = liked ? "AddSonglist" : "DelSonglist";
    const { retCode } = await authRpc<{ retCode?: number | string }>(
      account,
      "music.musicasset.PlaylistDetailWrite",
      method,
      { dirId: 201, v_songInfo: [{ songId, songType: 0 }] },
    );
    if (getQQMusicUin() !== account.musicid) throw new Error("QQ 音乐账号已变更");
    const duplicate = liked && String(retCode) === "80092";
    if (String(retCode) !== "0" && !duplicate)
      throw new Error(`QQ 音乐 ${method} 失败：${retCode}`);
    if (songMid && (await readLiked(songMid)) !== liked)
      throw new Error("QQ 音乐未确认喜欢状态的更改");
    return !duplicate;
  }
  const tid = Number(args.playlistId.slice(4));
  const owned = await ownedPlaylists(account);
  const row = owned.v_playlist?.find((item) => Number(item.tid || item.dissid || item.id) === tid);
  const dirId = Number(row?.dirId);
  if (
    !Number.isSafeInteger(tid) ||
    tid <= 0 ||
    !Number.isSafeInteger(dirId) ||
    dirId <= 0 ||
    dirId === 201
  )
    throw new Error("QQ 音乐歌单不可写");
  if (args.userId !== getQQMusicUin()) throw new Error("QQ 音乐账号已变更");
  try {
    const data = await qmRequest<{ retCode: number }>(
      "music.musicasset.PlaylistDetailWrite",
      "AddSonglist",
      {
        dirId,
        tid,
        bFmtUtf8: true,
        v_songInfo: args.songIds.map((songId) => ({ songId, songType: 0 })),
      },
      { session: false, singleAttempt: true },
    );
    if (data.retCode === 80092) return false;
    if (data.retCode !== 0) throw new Error("QQ 音乐歌单更新失败");
    return true;
  } catch (err) {
    if (err instanceof Error && "code" in err && err.code === 80092) return false;
    throw err;
  }
};

/**
 * 读取已保存的登录凭据，微信和 QQ 登录统一为数字账号与 musickey
 * @returns 凭据，未登录时为空
 */
const readAccount = (): Account | null => {
  const cookies = getQQMusicCookies();
  const musicid = getQQMusicUin();
  const musickey = cookies.qm_keyst || cookies.qqmusic_key || "";
  if (!/^\d+$/.test(musicid) || !/[1-9]/.test(musicid) || !musickey) return null;
  const loginType = Number(cookies.tmeLoginType) || (musickey.startsWith("W_X") ? 1 : 2);
  return { musicid, musickey, loginType };
};

/**
 * 读取必须存在的登录凭据
 * @returns 凭据
 */
const requireAccount = (): Account => {
  const account = readAccount();
  if (!account)
    throw new Error(getLocale() === "en-US" ? "Sign in to QQ Music" : "请先登录 QQ 音乐");
  return account;
};

/**
 * 携带账号凭据请求 QQ 音乐，comm 与 Cookie 同时提供账号和登录方式
 * @param account - 登录凭据
 * @param module - 业务模块
 * @param method - 业务方法
 * @param param - 业务参数
 * @returns 业务数据
 */
const authRpc = async <T>(
  account: Account,
  module: string,
  method: string,
  param: Record<string, unknown>,
): Promise<T> => {
  const { musicid, musickey, loginType } = account;
  const response = await fetch(AUTH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Referer: "https://y.qq.com/",
      "User-Agent": "QQMusic 14090008(android 10)",
      Cookie: `uin=${musicid}; qqmusic_uin=${musicid}; qm_keyst=${musickey}; qqmusic_key=${musickey}`,
    },
    body: JSON.stringify({
      comm: {
        ct: 11,
        cv: 14090008,
        v: 14090008,
        chid: "10003505",
        tmeAppID: "qqmusic",
        qq: musicid,
        authst: musickey,
        tmeLoginType: loginType,
      },
      req_0: { module, method, param },
    }),
    signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`QQ 音乐 ${method} 请求失败：HTTP ${response.status}`);
  const body = (await response.json()) as {
    code?: number | string;
    req_0?: { code?: number | string; subcode?: number | string; data?: T };
  };
  const { code: inner = 0, subcode = 0 } = body.req_0 ?? {};
  const code = String(inner) === "0" ? subcode : inner;
  if (String(body.code) !== "0" || String(code) !== "0" || body.req_0?.data == null)
    throw new Error(`QQ 音乐 ${method} 失败：${body.code}/${code}`);
  return body.req_0.data;
};

/**
 * 获取收藏和私有歌单接口所需的加密账号标识，登录未返回时从公开主页补取并保存
 * @param account - 登录凭据
 * @returns 加密账号标识
 */
const encryptedUin = async (account: Account): Promise<string> => {
  const saved = getQQMusicCookies().euin;
  if (saved) return saved;
  const query = new URLSearchParams({
    ct: "20",
    cv: "4747474",
    cid: "205360838",
    userid: account.musicid,
    format: "json",
  });
  const response = await fetch(`${PROFILE_URL}?${query}`, {
    headers: { Referer: "https://y.qq.com/", "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`QQ 音乐主页请求失败：HTTP ${response.status}`);
  const body = (await response.json()) as {
    code?: number;
    subcode?: number;
    data?: { creator?: { encrypt_uin?: string } };
  };
  const euin = body.code === 0 && !body.subcode ? body.data?.creator?.encrypt_uin : undefined;
  if (!euin) throw new Error("QQ 音乐未返回加密账号标识");
  if (getQQMusicUin() !== account.musicid) throw new Error("QQ 音乐账号已变更");
  mergeQQMusicCookies({ euin });
  return euin;
};

/**
 * 判断接口的 hasmore 字段是否表示还有下一页
 * @param value - hasmore 字段
 * @returns 是否还有下一页
 */
const hasMorePages = (value: unknown): boolean => value === true || Number(value) === 1;

/**
 * 获取账号的自建与收藏歌单，排除单独展示的「我喜欢」
 * @returns 自建歌单在前、收藏歌单在后
 */
const libraryPlaylists = async () => {
  const account = readAccount();
  if (!account) return { list: [] };
  /** 收藏歌单获取失败时仍允许向自建歌单加歌 */
  const saved = async () => {
    const euin = await encryptedUin(account);
    const rows: PlaylistRow[] = [];
    while (rows.length < 500) {
      const page = await authRpc<{ v_list?: PlaylistRow[]; hasmore?: number | boolean }>(
        account,
        "music.musicasset.PlaylistFavRead",
        "CgiGetPlaylistFavInfo",
        { uin: euin, offset: rows.length, size: 100 },
      );
      if (!page.v_list?.length) break;
      rows.push(...page.v_list);
      if (!hasMorePages(page.hasmore)) break;
    }
    return rows;
  };
  const [owned, favorites] = await Promise.allSettled([ownedPlaylists(account), saved()]);
  if (owned.status === "rejected" && (favorites.status === "rejected" || !favorites.value.length))
    throw owned.reason;
  const created = owned.status === "fulfilled" ? (owned.value.v_playlist ?? []) : [];
  const seen = new Set<string>();
  return {
    list: [created, favorites.status === "fulfilled" ? favorites.value : []].flatMap(
      (rows, index) =>
        rows.flatMap((row) => {
          const id = String(row.tid || row.dissid || row.id || "");
          const name = row.dirName || row.title || row.dissname || row.name;
          if (!id || !name || seen.has(id) || Number(row.dirId) === 201) return [];
          seen.add(id);
          return [
            {
              id: index === 0 ? "own:" + id : id,
              name,
              cover: row.bigpicUrl || row.picUrl || row.picurl || row.coverUrl || row.logo,
              description: row.desc,
              trackCount: row.songNum ?? row.songnum,
            },
          ];
        }),
    ),
  };
};

/**
 * 将歌单接口返回整理为分页结果，按请求条数推进并优先信任 hasmore
 * @param data - 歌单接口返回
 * @param offset - 本页起始位置
 * @param limit - 每页条数
 * @param id - 歌单 ID，喜欢列表为空
 * @returns 分页结果
 */
const toPlaylistPage = (
  data: PlaylistPage,
  offset: number,
  limit: number,
  id?: string,
): LibraryPlaylistRes => {
  if (Number(data.code) || Number(data.subcode))
    throw new Error(`QQ 音乐歌单读取失败：${data.code ?? 0}/${data.subcode ?? 0}`);
  if (data.total_song_num === 0 && data.songlist == null)
    return { list: [], total: 0, hasMore: false };
  if (!Array.isArray(data.songlist)) throw new Error("QQ 音乐未返回歌单曲目");
  const list = data.songlist.map(song).filter((item) => item.id);
  const total = Number(data.total_song_num) || undefined;
  const info = data.dirinfo;
  return {
    list,
    total,
    hasMore:
      data.songlist.length > 0 &&
      (data.hasmore != null
        ? hasMorePages(data.hasmore)
        : total
          ? offset + limit < total
          : data.songlist.length === limit),
    info:
      id && info?.title
        ? {
            id,
            name: info.title,
            cover: info.picurl,
            description: info.desc,
            creator: info.host_nick,
            trackCount: total,
          }
        : undefined,
  };
};

/**
 * 用账号凭据读取「我喜欢」或指定歌单的一页
 * @param account - 登录凭据
 * @param disstid - 歌单 ID，喜欢列表为 0
 * @param dirid - 目录 ID，喜欢列表为 201
 * @param offset - 本页起始位置
 * @param limit - 每页条数
 * @returns 歌单接口返回
 */
const accountDiss = async (
  account: Account,
  disstid: number,
  dirid: number,
  offset: number,
  limit: number,
): Promise<PlaylistPage> =>
  authRpc<PlaylistPage>(account, "music.srfDissInfo.DissInfo", "CgiGetDiss", {
    disstid,
    dirid,
    tag: true,
    song_begin: offset,
    song_num: limit,
    userinfo: true,
    orderlist: true,
    enc_host_uin: await encryptedUin(account),
  });

/**
 * 分页加载账号「我喜欢」
 * @param args - 分页参数
 * @returns 喜欢的歌曲及后续页标记
 */
const libraryLiked = async ({ page, limit }: LibraryPageReq): Promise<LibraryPlaylistRes> => {
  const offset = (page - 1) * limit;
  return toPlaylistPage(await accountDiss(requireAccount(), 0, 201, offset, limit), offset, limit);
};

/**
 * 分页加载歌单，登录后先按账号读取以支持私有歌单，失败或未登录时读取公开歌单
 * @param args - 歌单 ID 与分页参数
 * @returns 歌单信息、歌曲及后续页标记
 */
const libraryPlaylist = async ({
  id,
  page,
  limit,
}: LibraryPageReq & { id: string }): Promise<LibraryPlaylistRes> => {
  const offset = (page - 1) * limit;
  // 旧版本以 own: 前缀区分自建歌单，兼容已保存的歌单地址
  const disstid = Number(id.replace(/^own:/, ""));
  if (!Number.isSafeInteger(disstid) || disstid <= 0) throw new Error("无效的 QQ 音乐歌单");
  const account = readAccount();
  let accountError: unknown;
  if (account) {
    try {
      return toPlaylistPage(
        await accountDiss(account, disstid, 0, offset, limit),
        offset,
        limit,
        id,
      );
    } catch (error) {
      accountError = error;
    }
  }
  try {
    const data = await qmRequest<PlaylistPage>(
      "music.srfDissInfo.aiDissInfo",
      "uniform_get_Dissinfo",
      {
        disstid,
        song_begin: offset,
        song_num: limit,
        userinfo: 1,
        tag: 1,
        orderlist: 1,
        onlysonglist: 0,
        enc_host_uin: "",
      },
    );
    return toPlaylistPage(data, offset, limit, id);
  } catch (error) {
    throw accountError ?? error;
  }
};

export const qqLibrary = {
  libraryLiked,
  libraryPlaylists,
  libraryPlaylist,
  /** 登录后追加私人推荐，游客可浏览公开歌单和榜单 */
  discoverHome: async () => {
    const en = getLocale() === "en-US";
    const loggedIn = getQQMusicUin() !== "0";
    return collectSections([
      ...(loggedIn
        ? [
            qmRequest<PlaylistPage>(
              "music.srfDissInfo.aiDissInfo",
              "uniform_get_Dissinfo",
              {
                dirid: 202,
                optype: 3,
                tag: 1,
                userinfo: 0,
                pic_dpi: 300,
              },
              { session: false, signal: AbortSignal.timeout(10000) },
            ).then((data) => ({
              title: en ? "Daily picks" : "每日推荐",
              tracks: data.songlist?.map(song),
            })),
            personalSongs(),
          ]
        : []),
      recommendations(loggedIn).then((playlists) => ({
        title: en ? "Recommended playlists" : "推荐歌单",
        playlists,
      })),
      qmRequest<{ songInfoList: SongRow[] }>(
        "musicToplist.ToplistInfoServer",
        "GetDetail",
        { topid: 27, offset: 0, num: 20, period: "" },
        {
          auth: false,
          session: false,
          comm: { ct: 24, cv: 0 },
          signal: AbortSignal.timeout(10000),
        },
      ).then((data) => ({
        title: en ? "New releases" : "新歌榜",
        tracks: data.songInfoList.map(song),
      })),
    ]);
  },
};
