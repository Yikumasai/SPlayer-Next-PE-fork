import { ipcMain } from "electron";
import {
  insertPlayEvent,
  insertFavoriteEvent,
  getStatsSummary,
  getTopTracks,
  getRecentTracks,
  getPlayHistoryDaily,
  getPlayHistoryHourly,
  getTopAlbums,
  getTopArtists,
} from "@main/database/playStats";
import { getLibraryStats } from "@main/database";
import { getMainWindow } from "@main/window";
import type { PlayEventInput, FavoriteEventInput } from "@shared/types/stats";

/** 退出前等待渲染端结算播放会话的最长时间 */
const FLUSH_TIMEOUT_MS = 1000;

/**
 * 退出前让主窗口结算进行中的播放会话，使最后一首在数据库关闭前写入
 * @returns 渲染端确认或超时后完成
 */
export const flushPlayStats = (): Promise<void> => {
  const win = getMainWindow();
  if (!win) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      ipcMain.removeListener("stats:flushed", done);
      resolve();
    };
    const timer = setTimeout(done, FLUSH_TIMEOUT_MS);
    ipcMain.on("stats:flushed", done);
    win.webContents.send("stats:flush");
  });
};

/** 播放统计 IPC */
export const registerStatsIpc = (): void => {
  ipcMain.on("stats:recordPlay", (_event, payload: PlayEventInput) => {
    insertPlayEvent(payload);
  });
  ipcMain.on("stats:recordFavorite", (_event, payload: FavoriteEventInput) => {
    insertFavoriteEvent(payload);
  });
  ipcMain.handle("stats:getStatsSummary", () => getStatsSummary());
  ipcMain.handle("stats:getTopTracks", (_event, limit: number) => getTopTracks(limit));
  ipcMain.handle("stats:getRecentTracks", (_event, limit: number) => getRecentTracks(limit));
  ipcMain.handle("stats:getLibraryStats", () => getLibraryStats());
  ipcMain.handle("stats:getPlayHistoryDaily", (_event, days: number) => getPlayHistoryDaily(days));
  ipcMain.handle("stats:getPlayHistoryHourly", () => getPlayHistoryHourly());
  ipcMain.handle("stats:getTopAlbums", (_event, limit: number) => getTopAlbums(limit));
  ipcMain.handle("stats:getTopArtists", (_event, limit: number) => getTopArtists(limit));
};
