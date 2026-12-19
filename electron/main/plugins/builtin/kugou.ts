import { callKugou, getKugouSession } from "@main/apis/kugou";
import { decodeName, fillCover, getKgAppid, getKgClientver } from "@main/apis/kugou/core/config";
import { getDeviceMid, signParamsKey } from "@main/apis/kugou/core/crypto";
import { kgGatewayRequest } from "@main/apis/kugou/core/request";
import type { KGResourceSong } from "@main/apis/kugou/core/song";
import { getLocale } from "@main/utils/i18n";
import type { KGSong } from "@shared/types/platform/kugou";
import type {
  LibraryPageReq,
  LibraryPlaylistReq,
  LibraryPlaylistRes,
  PluginPlaylistInfo,
  MusicSearchCandidate,
} from "@shared/types/plugin";
import { collectSections, toCandidate } from "./common";

interface Row extends KGResourceSong {
  hash?: string;
  audio_hash?: string;
  FileHash?: string;
  Hash?: string;
  MixSongID?: number;
  AlbumID?: number;
  SongName?: string;
  FileName?: string;
  SingerName?: string;
  Duration?: number;
  Image?: string;
  audio_id?: number;
  mixsongid?: number;
  album_audio_id?: number;
  album_id?: string | number;
  albuminfo?: { id?: number; name?: string };
  album_name?: string;
  albumname?: string;
  songname?: string;
  song_name?: string;
  audio_name?: string;
  name?: string;
  filename?: string;
  singerinfo?: { name?: string }[];
  singername?: string;
  singer_name?: string;
  author_name?: string;
  singer?: string;
  timelen?: number;
  timelength?: number;
  duration?: number;
  sizable_cover?: string;
  album_sizable_cover?: string;
  cover?: string;
  imgurl?: string;
  sort?: number;
  fileid?: number;
}

interface Songs {
  songs?: Row[];
  song_list?: Row[];
  songlist?: Row[];
  info?: Row[];
  list?: Row[];
  count?: number;
  total?: number;
}

interface ListRow {
  listid?: number;
  is_def?: number;
  type?: number;
  list_create_userid?: string | number;
  global_collection_id?: string;
  list_create_gid?: string;
  specialid?: number;
  gid?: string;
  specialname?: string;
  name?: string;
  title?: string;
  flexible_cover?: string;
  imgurl?: string;
  pic?: string;
  cover?: string;
  intro?: string;
  nickname?: string;
  list_create_username?: string;
  count?: number;
  songcount?: number;
}

const cloud = { "x-router": "cloudlist.service.kugou.com" };

/**
 * 统一推荐、云歌单与播放历史中的扁平和嵌套歌曲
 * @param row - 酷狗歌曲行
 * @returns 带文件哈希与版本标识的可播放候选
 */
const song = (row: Row): MusicSearchCandidate => {
  const raw = { ...row, ...row.base, ...row.audio_info };
  const filename = raw.name || raw.filename || raw.FileName || "";
  const split = filename.indexOf(" - ");
  const name =
    raw.songname ||
    raw.SongName ||
    raw.audio_name ||
    raw.song_name ||
    filename.slice(split < 0 ? 0 : split + 3);
  const singer =
    row.singerinfo?.map((item) => item.name).join(" / ") ||
    row.authors?.map((item) => item.author_name).join(" / ") ||
    raw.singername ||
    raw.SingerName ||
    raw.author_name ||
    raw.singer_name ||
    raw.singer ||
    (split > 0 ? filename.slice(0, split) : "");
  const duration = Number(raw.timelength || raw.timelen || raw.duration || raw.Duration || 0);
  return {
    id: raw.hash || raw.hash_128 || raw.audio_hash || raw.FileHash || raw.Hash || "",
    audioId: raw.mixsongid || raw.MixSongID || raw.album_audio_id || raw.audio_id,
    albumId: raw.album_id || raw.AlbumID || row.albuminfo?.id,
    name: decodeName(name.replace(/\.(mp3|flac|ogg|m4a|wav|ape)$/i, "")),
    singer: decodeName(singer),
    album: decodeName(
      row.album_info?.album_name || row.albuminfo?.name || raw.album_name || raw.albumname,
    ),
    cover: fillCover(
      raw.sizable_cover ||
        raw.Image ||
        raw.album_sizable_cover ||
        raw.cover ||
        raw.imgurl ||
        row.album_info?.cover ||
        row.trans_param?.union_cover,
    ),
    durationMs: duration < 10000 ? duration * 1000 : duration,
  };
};

/**
 * 区分个人云歌单和公开歌单，避免将私有列表编号当作公开编号
 * @param row - 歌单条目
 * @param userid - 读取个人歌单时的账号标识
 * @returns 带路由标识的歌单资料
 */
const playlistInfo = (row: ListRow, userid?: string): PluginPlaylistInfo => {
  const mine =
    userid &&
    row.listid &&
    Number(row.type) !== 1 &&
    String(row.list_create_userid || userid) === userid;
  return {
    id: mine
      ? "own:" + row.listid
      : String(row.global_collection_id || row.list_create_gid || row.gid || row.specialid || ""),
    name: decodeName(row.specialname || row.name || row.title),
    cover: fillCover(row.flexible_cover || row.imgurl || row.pic || row.cover),
    creator: row.nickname || row.list_create_username,
    description: row.intro,
    trackCount: Number(row.songcount || row.count) || undefined,
  };
};

/**
 * 读取账号的云歌单并单独识别「我喜欢」
 * @returns 喜欢列表与可浏览的账号歌单
 */
const myLists = async () => {
  const { userid, token } = getKugouSession();
  if (!token || !userid) throw new Error("请先登录酷狗音乐");
  const lists: ListRow[] = [];
  for (let page = 1; page <= 3; page++) {
    const { data } = await kgGatewayRequest<{ data: { info?: ListRow[]; list?: ListRow[] } }>(
      "/v7/get_all_list",
      {
        method: "POST",
        headers: cloud,
        params: { plat: 1 },
        data: { userid, token, total_ver: 979, type: 2, page, pagesize: 200 },
      },
    );
    const batch = data.info ?? data.list ?? [];
    lists.push(...batch);
    if (batch.length < 200) break;
  }
  const liked =
    lists.find((row) => row.name === "我喜欢" && Number(row.type) !== 1) ??
    lists.find((row) => Number(row.listid) === 2) ??
    lists.find((row) => Number(row.is_def) === 2);
  return {
    liked,
    list: lists.filter((row) => row !== liked).map((row) => playlistInfo(row, userid)),
  };
};

/** 仅为连续翻页保留最近两份已排序的轻量歌单，每份最多与渲染端相同的 3000 首 */
const pages = new Map<string, { list: MusicSearchCandidate[]; info?: PluginPlaylistInfo }>();

/**
 * 酷狗按文件编号分页下发，需在所有页合并后按用户自定义顺序排列
 * @param args - 分页和个人歌单编号，未指定编号时读取喜欢列表
 * @returns 按客户端顺序截取的歌曲页
 */
const ownSongs = async ({
  id,
  page,
  limit,
}: LibraryPageReq & { id?: string }): Promise<LibraryPlaylistRes> => {
  const { userid, token } = getKugouSession();
  if (!userid || !token) throw new Error("请先登录酷狗音乐");
  const key = [getKgAppid(), userid, id || "liked"].join(":");
  let snapshot = page > 1 ? pages.get(key) : undefined;
  if (!snapshot) {
    const { liked, list } = await myLists();
    const info = id ? list.find((item) => item.id === id) : undefined;
    const listid = id ? Number(info?.id.slice(4)) : liked?.listid;
    if (!listid) return { list: [], total: 0, hasMore: false };
    /**
     * 读取一页云歌单文件
     * @param index - 从 1 开始的页码
     * @returns 歌曲与总数
     */
    const fetchPage = async (index: number) => {
      const { data } = await kgGatewayRequest<{ data: Songs }>("/v4/get_list_all_file_v3", {
        method: "POST",
        headers: cloud,
        data: {
          listid: Number(listid),
          userid,
          token,
          type: 0,
          page: index,
          pagesize: 300,
          area_code: 1,
          allplatform: 1,
          show_cover: 1,
        },
      });
      return {
        rows: data.songs ?? data.info ?? data.list ?? [],
        total: Number(data.count ?? data.total),
      };
    };
    const first = await fetchPage(1);
    const count = Math.min(
      10,
      Math.ceil((first.total || (id ? info?.trackCount : liked?.count) || 0) / 300),
    );
    const rest = await Promise.all(Array.from({ length: count - 1 }, (_, i) => fetchPage(i + 2)));
    const rows = [first, ...rest].flatMap((part) => part.rows);
    rows.sort(
      (a, b) =>
        Number(a.sort || 0) - Number(b.sort || 0) || Number(b.fileid || 0) - Number(a.fileid || 0),
    );
    snapshot = {
      list: rows
        .slice(0, 3000)
        .map(song)
        .filter((item) => item.id && item.name),
      info,
    };
    pages.delete(key);
    pages.set(key, snapshot);
    if (pages.size > 2) pages.delete(pages.keys().next().value!);
  }
  const total = snapshot.list.length;
  if (page * limit >= total) pages.delete(key);
  return {
    list: snapshot.list.slice((page - 1) * limit, page * limit),
    total,
    hasMore: page * limit < total,
    info: snapshot.info,
  };
};

/** 按当前酷狗版本请求推荐歌单 */
const recommendations = async () => {
  const clienttime = String(Math.floor(Date.now() / 1000));
  const { data } = await kgGatewayRequest<{ data: { special_list?: ListRow[]; list?: ListRow[] } }>(
    "/v2/special_recommend",
    {
      method: "POST",
      headers: { "x-router": "specialrec.service.kugou.com" },
      data: {
        appid: getKgAppid(),
        mid: getDeviceMid(),
        clientver: getKgClientver(),
        platform: "android",
        clienttime,
        userid: getKugouSession().userid || "0",
        module_id: 1,
        page: 1,
        pagesize: 12,
        key: signParamsKey(clienttime),
        special_recommend: {
          withtag: 1,
          withsong: 1,
          sort: 1,
          ugc: 1,
          is_selected: 0,
          withrecommend: 1,
          area_code: 1,
          categoryid: 0,
        },
        req_multi: 1,
        retrun_min: 5,
        return_special_falg: 1,
      },
    },
  );
  return (data.special_list ?? data.list ?? []).map((row) => playlistInfo(row));
};

export const kugouLibrary = {
  libraryLiked: ownSongs,
  /** 读取自建与收藏的歌单 */
  libraryPlaylists: async () => ({ list: (await myLists()).list }),
  /**
   * 按歌单来源选择云歌单或公开歌单接口
   * @param args - 歌单标识和分页参数
   * @returns 歌单信息及当前页歌曲
   */
  libraryPlaylist: async (args: LibraryPlaylistReq): Promise<LibraryPlaylistRes> => {
    const { id, page, limit } = args;
    if (id.startsWith("own:")) return ownSongs(args);
    const { songs, name, cover, creator, description } = await callKugou<
      PluginPlaylistInfo & { songs: KGSong[] }
    >("playlist", { id });
    const total = songs.length;
    return {
      info: { id, name, cover, creator, description, trackCount: total },
      list: songs.slice((page - 1) * limit, page * limit).map(toCandidate),
      total,
      hasMore: page * limit < total,
    };
  },
  /** 按客户端版本加载推荐和新歌，登录后追加账号最近播放 */
  discoverHome: async () => {
    const en = getLocale() === "en-US";
    const { userid, token } = getKugouSession();
    return collectSections([
      kgGatewayRequest<{ data: Songs }>("/everyday_song_recommend", {
        method: "POST",
        params: { platform: "ios" },
        headers: { "x-router": "everydayrec.service.kugou.com" },
      }).then(({ data }) => ({
        title: en ? "Daily picks" : "每日推荐",
        tracks: (data.song_list ?? data.songs ?? data.info ?? []).map(song),
      })),
      recommendations().then((playlists) => ({
        title: en ? "Recommended playlists" : "推荐歌单",
        playlists,
      })),
      kgGatewayRequest<{ data: Songs | Row[] }>("/musicadservice/container/v1/newsong_publish", {
        method: "POST",
        data: { rank_id: 21608, userid: Number(userid || 0), page: 1, pagesize: 20, tags: [] },
      }).then(({ data }) => ({
        title: en ? "New releases" : "新歌速递",
        tracks: (Array.isArray(data) ? data : (data.info ?? data.list ?? data.songlist ?? [])).map(
          song,
        ),
      })),
      ...(userid && token
        ? [
            kgGatewayRequest<{ data: { songs?: (Row & { info?: Row; ot?: number })[] } }>(
              "/playhistory/v1/get_songs",
              {
                method: "POST",
                data: { token, userid: Number(userid), source_classify: "app", to_subdivide_sr: 1 },
              },
            ).then(({ data }) => ({
              title: en ? "Recently played" : "最近播放",
              tracks: (data.songs ?? [])
                .sort((a, b) => Number(b.ot) - Number(a.ot))
                .slice(0, 20)
                .map((row) => song(row.info ?? row)),
            })),
          ]
        : []),
    ]);
  },
};
