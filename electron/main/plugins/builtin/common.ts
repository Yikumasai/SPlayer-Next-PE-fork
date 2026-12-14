import type { QMSong } from "@shared/types/platform/qqmusic";
import type { KGSong } from "@shared/types/platform/kugou";
import type {
  MusicSearchCandidate,
  DiscoverHomeSection,
  DiscoverHomeRes,
} from "@shared/types/plugin";

/**
 * 保留取址和歌词所需的双重歌曲标识，避免将整条接口响应放入队列
 * @param song - 平台标准化歌曲
 * @returns 可由插件恢复播放的候选
 */
export const toCandidate = (song: QMSong | KGSong): MusicSearchCandidate => ({
  name: song.name,
  singer: song.artist,
  album: song.album,
  durationMs: song.duration,
  cover: song.cover,
  ...(!("hash" in song)
    ? { id: song.mid ?? "", songId: song.id, mediaMid: song.mediaMid }
    : { id: song.hash, audioId: song.albumAudioId || song.audioId, albumId: song.albumId }),
});

/**
 * 并行加载首页分区，单个接口异常时保留其他分区
 * @param requests - 按展示顺序排列的分区请求
 * @returns 有内容的分区，全部失败时抛出首个错误
 */
export const collectSections = async (
  requests: Promise<DiscoverHomeSection | DiscoverHomeSection[]>[],
): Promise<DiscoverHomeRes> => {
  const results = await Promise.allSettled(requests);
  const sections = results
    .flatMap((result) => (result.status === "fulfilled" ? result.value : []))
    .filter((section) => section.tracks?.length || section.playlists?.length);
  const failure = results.find((result) => result.status === "rejected");
  if (!sections.length && failure) throw failure.reason;
  return { sections };
};
