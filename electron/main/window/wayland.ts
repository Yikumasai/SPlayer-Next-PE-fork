import { app } from "electron";
import { isLinux } from "@main/utils/config";

// Linux 默认以 X11（Xwayland）启动，保证悬浮歌词与灵动岛置顶、定位、悬停行为稳定
// 用户显式传入 --ozone-platform=wayland 或 auto 时尊重启动参数
if (isLinux && !app.commandLine.hasSwitch("ozone-platform")) {
  app.commandLine.appendSwitch("ozone-platform", "x11");
}

const ozone = isLinux ? app.commandLine.getSwitchValue("ozone-platform") : "";
export const isWayland =
  isLinux &&
  (ozone === "wayland" ||
    (ozone === "auto" &&
      (process.env.XDG_SESSION_TYPE === "wayland" ||
        (!process.env.XDG_SESSION_TYPE && !!process.env.WAYLAND_DISPLAY))));
