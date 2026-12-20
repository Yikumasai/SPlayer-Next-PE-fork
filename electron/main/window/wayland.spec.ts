import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BrowserWindowConstructorOptions } from "electron";

const ozone = vi.fn();
const getCursorScreenPoint = vi.fn();
const display = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
const settings: Record<string, unknown> = {
  desktopLyric: { locked: false },
  "windowStates.desktopLyric": { x: 140, y: 520, width: 800, height: 200 },
};
const save = vi.fn();
const createWindow = vi.fn(
  ({ x = 0, y = 0, width = 200, height = 40 }: BrowserWindowConstructorOptions) => {
    let bounds = { x, y, width, height };
    return Object.assign(new EventEmitter(), {
      webContents: Object.assign(new EventEmitter(), { send: vi.fn(), setZoomFactor: vi.fn() }),
      loadFile: vi.fn(),
      show: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      isDestroyed: () => false,
      getBounds: () => ({ ...bounds }),
      setBounds: vi.fn((next: typeof bounds) => {
        bounds = { ...next };
      }),
      setSize: vi.fn(),
      setMinimumSize: vi.fn(),
      setMaximumSize: vi.fn(),
      setShape: vi.fn(),
      setIgnoreMouseEvents: vi.fn(),
    });
  },
);

vi.mock("electron", () => ({
  app: { commandLine: { getSwitchValue: ozone } },
  screen: {
    getDisplayMatching: () => display,
    getDisplayNearestPoint: () => display,
    getCursorScreenPoint,
  },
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
  vi.useFakeTimers();
  settings.dynamicIsland = { scale: 1, snapCentered: true, useCSSDrag: false };
  settings["windowStates.dynamicIsland"] = { x: 310, y: 0, mode: "snapped" };
  getCursorScreenPoint.mockReturnValue({ x: 0, y: 0 });
  ozone.mockReset();
  ozone.mockReturnValue("wayland");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  ["x11", "wayland", false],
  ["wayland", "x11", true],
  ["auto", "wayland", true],
  ["auto", "x11", false],
  ["", undefined, true],
] as const)("显示后端 %s 优先于会话 %s", async (backend, session, expected) => {
  ozone.mockReturnValue(backend);
  vi.stubEnv("XDG_SESSION_TYPE", session);
  vi.stubEnv("WAYLAND_DISPLAY", "wayland-1");
  expect((await import("./wayland")).isWayland).toBe(expected);
  expect(ozone).toHaveBeenCalledWith("ozone-platform");
});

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
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 0, y: 0, width: 260, height: 40 }]);
  island.applyDynamicIslandShape(220);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 20, y: 0, width: 220, height: 40 }]);
  island.applyDynamicIslandShape(null);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 0, y: 0, width: 260, height: 40 }]);
  expect(win.setShape).not.toHaveBeenCalledWith([]);
});

it.each([
  ["snapped", 249, 0, 222, 41],
  ["floating", 249, 0, 222, 41],
  ["snapped-left", 0, 88, 221, 42],
  ["snapped-right", 499, 88, 221, 42],
] as const)(
  "X11 %s 换句、增减副行和展开收起卡片只更新可见区域",
  async (mode, x, y, width, height) => {
    ozone.mockReturnValue("x11");
    settings["windowStates.dynamicIsland"] = { x: 800, y: 300, mode };
    const island = await import("./dynamicIsland");
    const win = island.createDynamicIslandWindow();
    win.emit("ready-to-show");
    island.applyDynamicIslandWidth(720, 218, 220, 40);
    const compact = [{ x, y, width, height }];
    expect(win.setShape).toHaveBeenLastCalledWith(compact);
    expect(win.setBounds).toHaveBeenCalledTimes(1);
    vi.mocked(win.setBounds).mockClear();

    island.applyDynamicIslandWidth(720, 218, 420, 56);
    vi.advanceTimersByTime(520);
    island.applyDynamicIslandWidth(720, 218, 340, 196);
    vi.advanceTimersByTime(520);
    const side = mode === "snapped-left" || mode === "snapped-right";
    expect(win.setShape).toHaveBeenLastCalledWith([
      expect.objectContaining({ width: side ? 341 : 342, height: side ? 198 : 197 }),
    ]);
    island.applyDynamicIslandWidth(720, 218, 220, 40);
    vi.advanceTimersByTime(520);
    expect(win.setShape).toHaveBeenLastCalledWith(compact);
    expect(win.setBounds).not.toHaveBeenCalled();
    expect(win.setSize).not.toHaveBeenCalled();
    expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled();
    expect(getCursorScreenPoint).not.toHaveBeenCalled();
  },
);

it("X11 换句预留回弹空间，连续切换只按最后一行收紧裁剪区", async () => {
  ozone.mockReturnValue("x11");
  const island = await import("./dynamicIsland");
  const win = island.createDynamicIslandWindow();
  island.applyDynamicIslandWidth(720, 218, 220, 40);
  island.applyDynamicIslandWidth(720, 218, 420, 56);
  // 两侧各预留 30 像素，避免回弹时裁掉新歌词
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 119, y: 0, width: 482, height: 57 }]);
  vi.advanceTimersByTime(200);
  island.applyDynamicIslandWidth(720, 218, 180, 40);
  vi.advanceTimersByTime(519);
  expect(win.setShape).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 269, y: 0, width: 182, height: 41 }]);
  island.applyDynamicIslandWidth(720, 218, 180, 40);
  expect(win.setShape).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

it("X11 原生拖动只轮询可见区域的悬停状态，关闭时清除轮询和待执行的裁剪", async () => {
  ozone.mockReturnValue("x11");
  settings.dynamicIsland = { scale: 1, snapCentered: true, useCSSDrag: true };
  const island = await import("./dynamicIsland");
  const win = island.createDynamicIslandWindow();
  island.applyDynamicIslandWidth(720, 218, 220, 40);
  getCursorScreenPoint.mockReturnValue({ x: 960, y: 80 });
  win.emit("ready-to-show");
  expect(win.webContents.send).toHaveBeenLastCalledWith("dynamicIsland:cursorInside", false);
  getCursorScreenPoint.mockReturnValue({ x: 960, y: 20 });
  vi.advanceTimersByTime(32);
  expect(win.webContents.send).toHaveBeenLastCalledWith("dynamicIsland:cursorInside", true);
  island.applyDynamicIslandCSSDrag(false);
  expect(win.webContents.send).toHaveBeenLastCalledWith("dynamicIsland:cursorInside", false);
  expect(vi.getTimerCount()).toBe(0);
  island.applyDynamicIslandCSSDrag(true);
  expect(win.webContents.send).toHaveBeenLastCalledWith("dynamicIsland:cursorInside", true);
  getCursorScreenPoint.mockReturnValue({ x: 800, y: 20 });
  vi.advanceTimersByTime(32);
  expect(win.webContents.send).toHaveBeenLastCalledWith("dynamicIsland:cursorInside", false);
  expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled();

  island.applyDynamicIslandWidth(720, 218, 140, 40);
  expect(vi.getTimerCount()).toBe(2);
  win.emit("closed");
  expect(vi.getTimerCount()).toBe(0);
  const reopened = island.createDynamicIslandWindow();
  island.applyDynamicIslandWidth(720, 218, 220, 40);
  vi.advanceTimersByTime(520);
  expect(win.setShape).toHaveBeenCalledTimes(1);
  expect(reopened.setShape).toHaveBeenCalledExactlyOnceWith([
    { x: 249, y: 0, width: 222, height: 41 },
  ]);
});

it("X11 浮动胶囊拖至屏底后，展开和收起沿用可见区域的底边", async () => {
  ozone.mockReturnValue("x11");
  settings["windowStates.dynamicIsland"] = { x: 800, y: 300, mode: "floating" };
  const island = await import("./dynamicIsland");
  const win = island.createDynamicIslandWindow();
  island.applyDynamicIslandWidth(720, 218, 220, 40);
  island.moveDynamicIslandWindow(540, 1040);
  island.saveDynamicIslandState();
  expect(island.getDynamicIslandMode()).toBe("floating");
  expect(win.getBounds()).toEqual({ x: 540, y: 862, width: 720, height: 218 });
  vi.advanceTimersByTime(520);
  const compact = [{ x: 249, y: 177, width: 222, height: 41 }];
  expect(win.setShape).toHaveBeenLastCalledWith(compact);
  vi.mocked(win.setBounds).mockClear();

  island.applyDynamicIslandWidth(720, 218, 340, 196);
  vi.advanceTimersByTime(520);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 189, y: 21, width: 342, height: 197 }]);
  expect(win.webContents.send).toHaveBeenLastCalledWith(
    "dynamicIsland:edgePull",
    expect.objectContaining({ offsetY: 22 }),
  );
  island.applyDynamicIslandWidth(720, 218, 220, 40);
  vi.advanceTimersByTime(520);
  expect(win.setShape).toHaveBeenLastCalledWith(compact);
  expect(win.setBounds).not.toHaveBeenCalled();
});

it("X11 灵动岛左右拖拽对称不出界，靠边展开收起保持原位", async () => {
  ozone.mockReturnValue("x11");
  settings["windowStates.dynamicIsland"] = { x: 1700, y: 100, mode: "floating" };
  const island = await import("./dynamicIsland");
  const win = island.createDynamicIslandWindow();

  // 向左越界停在左边缘 0，向右越界停在 1920 - width
  island.moveDynamicIslandWindow(-80, 100);
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 100, width: 200, height: 40 });
  island.moveDynamicIslandWindow(1850, 1040);
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1720, y: 1040, width: 200, height: 40 });

  // 靠右下角展开卡片时自动贴边不越界，收起后回到原右下角位置
  island.applyDynamicIslandWidth(340, 178);
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1580, y: 902, width: 340, height: 178 });
  island.applyDynamicIslandWidth(200, 40);
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1720, y: 1040, width: 200, height: 40 });
});

it("X11 灵动岛支持左右边缘可视补偿、磁吸贴合、黑滴拉离与贴边展开收起", async () => {
  ozone.mockReturnValue("x11");
  settings["windowStates.dynamicIsland"] = { x: 800, y: 300, mode: "floating" };
  const island = await import("./dynamicIsland");
  const win = island.createDynamicIslandWindow();

  // 窗口宽 300、实际可见胶囊宽 220（单侧留白 40px），拖到右边界时应补偿 offsetX=+40 让可见主体紧贴右边缘
  island.applyDynamicIslandWidth(300, 40, 220);
  island.moveDynamicIslandWindow(1660, 300);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 0, y: 0, width: 300, height: 40 }]);
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1620, y: 300, width: 300, height: 40 });
  expect(win.webContents.send).toHaveBeenCalledWith("dynamicIsland:edgePull", {
    edge: "right",
    progress: 1,
    stretch: 0,
    offsetX: 40,
    offsetY: 0,
  });

  // 松手后磁吸贴合到右侧，垂直中心保持 320
  island.saveDynamicIslandState();
  expect(island.getDynamicIslandMode()).toBe("snapped-right");
  expect(win.webContents.send).toHaveBeenCalledWith("dynamicIsland:modeChange", "snapped-right");

  // 贴右边加入上下黑滴耳翼（高度 40 -> 62）与展开卡片时始终贴死右边缘且围绕中心不变形
  island.applyDynamicIslandWidth(300, 62, 220);
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1620, y: 289, width: 300, height: 62 });
  vi.advanceTimersByTime(520);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 79, y: 0, width: 221, height: 62 }]);

  // 展开卡片向左延伸，右边缘保持紧贴 1920
  island.applyDynamicIslandWidth(350, 200, 340);
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1570, y: 220, width: 350, height: 200 });
  island.applyDynamicIslandWidth(300, 62, 220);
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1620, y: 289, width: 300, height: 62 });

  // 向左轻拉（<= 28px）产生黑滴表面张力而不脱离，同时支持沿右边缘上下滑动
  island.moveDynamicIslandWindow(1606, 400);
  expect(island.getDynamicIslandMode()).toBe("snapped-right");
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1620, y: 400, width: 300, height: 62 });
  expect(win.webContents.send).toHaveBeenLastCalledWith("dynamicIsland:edgePull", {
    edge: "right",
    progress: 1,
    stretch: 0.5,
    offsetX: 0,
    offsetY: 0,
  });

  // 拉过脱离阈值（> 28px）后弹出为自由浮动，并补偿贴右到居中的布局偏移避免主体跳离光标
  island.moveDynamicIslandWindow(1580, 400);
  expect(island.getDynamicIslandMode()).toBe("floating");
  expect(win.webContents.send).toHaveBeenCalledWith("dynamicIsland:modeChange", "floating");
  expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1620, y: 400, width: 300, height: 62 });

  // 拖到左边缘释放后磁吸到左侧且 setShape 贴左对齐
  island.moveDynamicIslandWindow(-80, 260);
  island.saveDynamicIslandState();
  expect(island.getDynamicIslandMode()).toBe("snapped-left");
  vi.advanceTimersByTime(520);
  expect(win.setShape).toHaveBeenLastCalledWith([{ x: 0, y: 0, width: 221, height: 62 }]);
});

it("X11 固定宿主从左右贴边拉离为浮动时，可见主体紧跟光标不发生水平和垂直跳变", async () => {
  ozone.mockReturnValue("x11");
  settings["windowStates.dynamicIsland"] = { x: 0, y: 400, mode: "snapped-left" };
  const island = await import("./dynamicIsland");
  const win = island.createDynamicIslandWindow();
  // 宿主 720x218，左侧贴边可见胶囊 220x62（窗口内 x=0..220, y=78..140）
  island.applyDynamicIslandWidth(720, 218, 220, 62);
  expect(win.getBounds()).toEqual({ x: 0, y: 291, width: 720, height: 218 });

  // 向右拉出 35px（> 28px 阈值）脱离为浮动：主体应平滑停在 screenX=35, screenY=369，不跳到右侧 250px 外
  island.moveDynamicIslandWindow(35, 291);
  expect(island.getDynamicIslandMode()).toBe("floating");
  expect(win.getBounds()).toEqual({ x: 0, y: 369, width: 720, height: 218 });
  expect(win.webContents.send).toHaveBeenLastCalledWith(
    "dynamicIsland:edgePull",
    expect.objectContaining({ offsetX: -215, offsetY: 0 }),
  );
});
