import type {
  ActionIO,
  PluginAction,
  PluginAccountCapability,
  PluginAccountProfile,
  AccountQrRes,
  PluginQuality,
} from "@shared/types/plugin";
import { callQQMusic, clearQQMusicCookies, clearQQMusicCache } from "@main/apis/qqmusic";
import { callKugou, clearKugouSession, clearKugouCache } from "@main/apis/kugou";
import { getLocale } from "@main/utils/i18n";
import { toCandidate } from "./common";
import { qqLibrary } from "./qqmusic";
import { kugouLibrary } from "./kugou";

type Platform = "qqmusic" | "kugou";
type Handlers = {
  [A in PluginAction]?: (args: ActionIO[A]["req"]) => Promise<ActionIO[A]["res"]>;
};

export interface BuiltinPlugin {
  id: string;
  platform: Platform;
  account: PluginAccountCapability;
  handlers: Handlers;
}

interface SongUrl {
  url: string;
  level: PluginQuality;
}

interface Lyric {
  lrc?: string;
  trans?: string;
  roma?: string;
  qrc?: string;
  krc?: string;
}

/**
 * 创建随应用交付的平台插件，账号凭据始终由主进程的平台服务管理
 * @param platform - 平台标识
 * @param name - 平台展示名
 * @returns 账号声明与插件动作
 */
const createPlugin = (platform: Platform, name: string): BuiltinPlugin => {
  const qq = platform === "qqmusic";
  const call: <T>(name: string, params?: Record<string, unknown>) => Promise<T> = qq
    ? callQQMusic
    : callKugou;
  return {
    id: "splayer-builtin-" + platform,
    platform,
    account: { source: platform, name, userIdLabel: qq ? "UIN" : "ID" },
    handlers: {
      ...(qq ? qqLibrary : kugouLibrary),
      /** 微信二维码的轮询标识携带登录方式，避免多窗口同时扫码时串用 */
      accountQr: async ({ method }) => {
        const qr = await call<AccountQrRes>("login_qr_key", method ? { type: method } : {});
        return method === "wx" ? { key: "wx:" + qr.key, content: qr.content } : qr;
      },
      /** 查询二维码状态并统一平台返回的数字状态 */
      accountQrCheck: async ({ key }) => {
        const wechat = qq && key.startsWith("wx:");
        const { status, nickname, avatarUrl } = await call<{
          status: number;
          nickname?: string;
          avatarUrl?: string;
        }>("login_qr_check", wechat ? { key: key.slice(3), type: "wx" } : { key });
        const state =
          status === 4
            ? "success"
            : status === 2
              ? "scanned"
              : status === 0
                ? "expired"
                : "waiting";
        return { state, nickname, avatarUrl };
      },
      /** 读取账号公开资料 */
      accountProfile: async () => {
        const result = await call<{ loggedIn: boolean; profile?: PluginAccountProfile }>(
          "user_detail",
        );
        return result.loggedIn ? (result.profile ?? null) : null;
      },
      /** 清除对应平台的登录态和请求缓存 */
      accountLogout: async () => {
        if (qq) {
          clearQQMusicCookies();
          clearQQMusicCache();
        } else {
          clearKugouSession();
          clearKugouCache();
        }
      },
      /** 将单曲搜索结果转换为可由同一插件播放的候选 */
      musicSearch: async ({ keyword, page, limit }) => {
        const { songs, total } = await call<{
          songs: Parameters<typeof toCandidate>[0][];
          total: number;
        }>("search", { keywords: keyword, page, limit });
        return { list: songs.map(toCandidate), total };
      },
      /** 按媒体标识解析播放地址并回报实际音质 */
      musicUrl: async ({ musicInfo, quality }) => {
        const level = quality === "dolby" ? "hi-res" : quality;
        const item = qq
          ? (
              await call<{ data: SongUrl[] }>("song_url", {
                mid: musicInfo.songmid,
                mediaMid: musicInfo.mediaMid,
                level,
              })
            ).data[0]
          : (
              await call<{ data?: SongUrl }>("song_url", {
                hash: musicInfo.songmid,
                audioId: musicInfo.audioId,
                albumId: musicInfo.albumId,
                level,
              })
            ).data;
        return { url: item?.url ?? "", quality: item?.level };
      },
      /** 读取逐字歌词、翻译和音译 */
      musicLyric: async ({ musicInfo: song }) => {
        const result = await call<Lyric>("lyric", {
          ...(qq ? { id: song.songId } : { hash: song.id }),
          name: song.name,
          artist: song.singer,
          album: song.album,
          duration: Math.round((song.durationMs ?? 0) / 1000),
        });
        const awlyric = result.qrc || result.krc;
        return {
          lyric: result.lrc || awlyric || "",
          awlyric,
          tlyric: result.trans,
          rlyric: result.roma,
        };
      },
    },
  };
};

/** 获取本地化的平台插件清单 */
export const builtinPlugins = (): BuiltinPlugin[] => {
  const en = getLocale() === "en-US";
  return [
    createPlugin("qqmusic", en ? "QQ Music" : "QQ 音乐"),
    createPlugin("kugou", en ? "Kugou Music" : "酷狗音乐"),
  ];
};
