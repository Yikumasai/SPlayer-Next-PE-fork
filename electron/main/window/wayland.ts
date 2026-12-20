import { app } from "electron";
import { isLinux } from "@main/utils/config";

// 按 Chromium 实际启动的 Ozone 后端判定；Linux 打包启动器与开发脚本默认传入 --ozone-platform=x11
const ozone = isLinux && app.commandLine.getSwitchValue("ozone-platform");
export const isWayland =
  isLinux &&
  (ozone === "wayland" ||
    ((!ozone || ozone === "auto") &&
      (process.env.XDG_SESSION_TYPE === "wayland" ||
        (!process.env.XDG_SESSION_TYPE && !!process.env.WAYLAND_DISPLAY))));
