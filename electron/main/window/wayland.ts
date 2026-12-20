import { app } from "electron";
import { isLinux } from "@main/utils/config";

// 显式指定 X11 时，即使桌面会话是 Wayland 也保留基于全局坐标的拖动
const ozone = isLinux && app.commandLine.getSwitchValue("ozone-platform");
export const isWayland =
  isLinux &&
  (ozone === "wayland" ||
    ((!ozone || ozone === "auto") &&
      (process.env.XDG_SESSION_TYPE === "wayland" ||
        (!process.env.XDG_SESSION_TYPE && !!process.env.WAYLAND_DISPLAY))));
