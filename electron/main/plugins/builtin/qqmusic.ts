import { callQQMusic } from "@main/apis/qqmusic";
import { getQQMusicCookies, getQQMusicUin, qmRequest } from "@main/apis/qqmusic/core/request";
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

/**
 * 获取当前账号的自建歌单及写入所需的目录编号
 * @param uin - QQ 音乐账号
 * @returns 自建歌单
 */
const ownedPlaylists = (uin: string) =>
  qmRequest<{ v_playlist: PlaylistRow[] }>(
    "music.musicasset.PlaylistBaseRead",
    "GetPlaylistByUin",
    { uin },
  );

/**
 * 修改红心或向自建歌单加歌，写入前重新确认歌单归属
 * @param args - 账号和曲库操作
 * @returns 是否新增或移除了歌曲
 */
export const writeQQPlaylist = async (args: QQPlaylistWrite): Promise<boolean> => {
  let dirId = 201;
  let tid = 0;
  if ("playlistId" in args) {
    tid = Number(args.playlistId.slice(4));
    const owned = await ownedPlaylists(args.userId);
    const row = owned.v_playlist.find((item) => Number(item.tid || item.dissid || item.id) === tid);
    dirId = Number(row?.dirId);
    if (
      !Number.isSafeInteger(tid) ||
      tid <= 0 ||
      !Number.isSafeInteger(dirId) ||
      dirId <= 0 ||
      dirId === 201
    )
      throw new Error("QQ 音乐歌单不可写");
  }
  if (args.userId !== getQQMusicUin()) throw new Error("QQ 音乐账号已变更");
  const songs = "songId" in args ? [args.songId] : args.songIds;
  try {
    const data = await qmRequest<{ retCode: number }>(
      "music.musicasset.PlaylistDetailWrite",
      "liked" in args && !args.liked ? "DelSonglist" : "AddSonglist",
      { dirId, tid, bFmtUtf8: true, v_songInfo: songs.map((songId) => ({ songId, songType: 0 })) },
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
 * 获取账号的自建与收藏歌单，收藏接口使用加密账号标识
 * @returns 与公开歌单区分的自建歌单和收藏歌单
 */
const libraryPlaylists = async () => {
  const uin = getQQMusicUin();
  if (uin === "0") return { list: [] };
  const euin = getQQMusicCookies().euin;
  const owned = ownedPlaylists(uin);
  /** 按实际返回条数推进收藏歌单偏移量 */
  const saved = async () => {
    const rows: PlaylistRow[] = [];
    while (euin && rows.length < 500) {
      const data = await qmRequest<{ v_list: PlaylistRow[]; hasmore?: number | boolean }>(
        "music.musicasset.PlaylistFavRead",
        "CgiGetPlaylistFavInfo",
        { uin: euin, offset: rows.length, size: 100 },
      );
      if (!data.v_list?.length) break;
      rows.push(...data.v_list);
      if (!Number(data.hasmore) && String(data.hasmore) !== "true") break;
    }
    return rows;
  };
  const [created, favorites] = await Promise.allSettled([owned, saved()]);
  if (created.status === "rejected" && (favorites.status === "rejected" || !favorites.value.length))
    throw created.reason;
  const lists = [
    created.status === "fulfilled" ? (created.value.v_playlist ?? []) : [],
    favorites.status === "fulfilled" ? favorites.value : [],
  ];
  return {
    list: lists.flatMap((rows, index) =>
      rows.flatMap((row) => {
        const id = row.tid || row.dissid || row.id;
        const name = row.dirName || row.title || row.dissname || row.name;
        if (!id || !name || Number(row.dirId) === 201) return [];
        return [
          {
            id: index === 0 ? "own:" + id : String(id),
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
 * 分页加载「我喜欢」、私有歌单或公开歌单
 * @param args - 分页参数，未指定歌单时读取喜欢列表
 * @returns 歌单信息、歌曲及后续页标记
 */
const playlist = async ({
  id,
  page,
  limit,
}: LibraryPageReq & { id?: string }): Promise<LibraryPlaylistRes> => {
  const offset = (page - 1) * limit;
  const own = !id || id.startsWith("own:");
  const disstid = id ? Number(id.replace(/^own:/, "")) : 0;
  if (id && (!Number.isSafeInteger(disstid) || disstid <= 0)) throw new Error("无效的 QQ 音乐歌单");
  const params = { disstid, song_begin: offset, song_num: limit };
  const data = own
    ? await qmRequest<PlaylistPage>("music.srfDissInfo.DissInfo", "CgiGetDiss", {
        ...params,
        dirid: id ? 0 : 201,
        tag: true,
        userinfo: true,
        orderlist: true,
        enc_host_uin: getQQMusicCookies().euin,
      })
    : await qmRequest<PlaylistPage>("music.srfDissInfo.aiDissInfo", "uniform_get_Dissinfo", {
        ...params,
        userinfo: 1,
        tag: 1,
        orderlist: 1,
        onlysonglist: 0,
        enc_host_uin: "",
      });
  if (Number(data.code) || Number(data.subcode) || !Array.isArray(data.songlist))
    throw new Error("QQ 音乐歌单不可用");
  const list = data.songlist.map(song);
  const total = Number(data.total_song_num) || undefined;
  const info = data.dirinfo;
  return {
    list,
    total,
    hasMore:
      list.length > 0 &&
      (total
        ? offset + list.length < total
        : data.hasmore == null
          ? list.length === limit
          : !!Number(data.hasmore)),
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

export const qqLibrary = {
  libraryLiked: playlist,
  libraryPlaylists,
  libraryPlaylist: playlist,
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
