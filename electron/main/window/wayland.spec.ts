import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BrowserWindowConstructorOptions } from "electron";

const ozone = vi.fn();
const appendSwitch = vi.fn();
const display = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
const settings: Record<string, unknown> = {
  desktopLyric: { locked: false },
  dynamicIsland: { scale: 1, snapCentered: true },
  "windowStates.desktopLyric": { x: 140, y: 520, width: 800, height: 200 },
  "windowStates.dynamicIsland": { x: 310, y: 0, mode: "snapped" },
};
const save = vi.fn();
const createWindow = vi.fn(({ width, height }: BrowserWindowConstructorOptions) =>
  Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { send: vi.fn(), setZoomFactor: vi.fn() }),
    loadFile: vi.fn(),
    isDestroyed: () => false,
    getBounds: () => ({ x: 0, y: 0, width, height }),
    setBounds: vi.fn(),
    setSize: vi.fn(),
    setMinimumSize: vi.fn(),
    setMaximumSize: vi.fn(),
    setShape: vi.fn(),
  }),
);

vi.mock("electron", () => ({
  app: {
    commandLine: {
      hasSwitch: (name: string) => name === "ozone-platform" && Boolean(ozone()),
      getSwitchValue: (name: string) => (name === "ozone-platform" ? ozone() || "x11" : ""),
      appendSwitch: (name: string, value?: string) => {
        appendSwitch(name, value);
        if (name === "ozone-platform" && value) ozone.mockReturnValue(value);
      },
    },
  },
  screen: { getDisplayMatching: () => display, getDisplayNearestPoint: () => display },
}));
vi.mock("./create", () => ({ createWindow }));
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
vi.mock("@main/utils/config", () => ({ isLinux: true, isMac: false, isWin: false }));
vi.mock("@main/utils/broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("@main/utils/lifecycle", () => ({ isAppQuitting: () => false }));
vi.mock("@main/store", () => ({ store: { get: (key: string) => settings[key], set: save } }));
vi.mock("@main/services/tray", () => ({
  setTrayDesktopLyric: vi.fn(),
  setTrayDynamicIsland: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  appendSwitch.mockReset();
  ozone.mockReset();
  ozone.mockReturnValue("wayland");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  ["x11", "wayland", false, false],
  ["wayland", "x11", true, false],
  ["auto", "wayland", true, false],
  ["auto", "x11", false, false],
  ["", "wayland", false, true],
  ["", undefined, false, true],
] as const)(
  "显示后端 %s 在会话 %s 下解析为 Wayland=%s（默认补 x11=%s）",
  async (backend, session, expected, shouldAppendX11) => {
    ozone.mockReturnValue(backend);
    vi.stubEnv("XDG_SESSION_TYPE", session);
    vi.stubEnv("WAYLAND_DISPLAY", "wayland-1");
    expect((await import("./wayland")).isWayland).toBe(expected);
    if (shouldAppendX11) {
      expect(appendSwitch).toHaveBeenCalledWith("ozone-platform", "x11");
    } else {
      expect(appendSwitch).not.toHaveBeenCalled();
    }
  },
);

it("Wayland 桌面歌词只调整尺寸，保存时保留上次 X11 坐标", async () => {
  const desktop = await import("./desktopLyric");
  const win = desktop.createDesktopLyricWindow();
  expect(createWindow.mock.calls[0][0]).not.toHaveProperty("x");
  desktop.applyDesktopLyricLayout("horizontal", 130);
  expect(win.setSize).toHaveBeenCalledWith(800, 130);
  expect(win.setBounds).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledWith("windowStates.desktopLyric", {
    x: 140,
    y: 520,
    width: 800,
    height: 130,
  });
});

it("Wayland 灵动岛按浮动模式显示，调整尺寸和保存时不改写吸附位置", async () => {
  const island = await import("./dynamicIsland");
  const win = island.createDynamicIslandWindow();
  expect(island.getDynamicIslandMode()).toBe("floating");
  expect(createWindow.mock.calls[0][0]).not.toHaveProperty("x");
  win.webContents.emit("did-finish-load");
  expect(win.webContents.send).toHaveBeenCalledWith("dynamicIsland:modeChange", "floating");
  island.applyDynamicIslandSnapCentered(true);
  island.applyDynamicIslandWidth(340, 196);
  island.applyDynamicIslandShape(220, 40);
  island.saveDynamicIslandState();
  expect(win.setMinimumSize).toHaveBeenLastCalledWith(1, 1);
  expect(win.setMaximumSize).toHaveBeenLastCalledWith(10000, 320);
  expect(win.setSize).toHaveBeenLastCalledWith(340, 196);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 60, y: 0, width: 220, height: 40 }]);
  expect(win.setBounds).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalledWith("windowStates.dynamicIsland", expect.anything());
});

it("Linux X11 灵动岛初始化与恢复整窗时不会传入空数组 setShape([])", async () => {
  ozone.mockReturnValue("x11");
  const island = await import("./dynamicIsland");
  const win = island.createDynamicIslandWindow();
  island.applyDynamicIslandShape(null);
  island.applyDynamicIslandWidth(260, 40);
  expect(win.setShape).not.toHaveBeenCalled();
  island.applyDynamicIslandShape(220);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 20, y: 0, width: 220, height: 40 }]);
  island.applyDynamicIslandShape(null);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 0, y: 0, width: 260, height: 40 }]);
});
