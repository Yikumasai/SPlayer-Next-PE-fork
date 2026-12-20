import type {
  DesktopLyricOrientation,
  DesktopLyricSettings,
  DynamicIslandMode,
  DynamicIslandSettings,
  TaskbarLyricSettings,
} from "./settings";

/** 窗口管理 API */
export interface WindowApi {
  /** 静态启动层就绪后显示主窗口 */
  ready: () => Promise<void>;
  /** 启动层退出后启动非必要后台服务 */
  startupComplete: () => Promise<void>;
  /** 报告无法完成启动的致命错误，由主进程提示并退出 */
  startupFailed: (error: string) => void;
  /**
   * 同步主窗口播放页展开状态
   * @param expanded - 播放页是否展开
   */
  setPlayerExpanded: (expanded: boolean) => void;
  /** 切换桌面歌词窗口 */
  toggleDesktopLyric: () => Promise<boolean>;
  /** 关闭桌面歌词窗口 */
  closeDesktopLyric: () => Promise<void>;
  /** 查询桌面歌词窗口是否处于打开状态 */
  isDesktopLyricOpen: () => Promise<boolean>;
  /** 订阅桌面歌词窗口开关状态变化 */
  onDesktopLyricVisibilityChange: (callback: (open: boolean) => void) => () => void;
  /** 切换灵动岛窗口 */
  toggleDynamicIsland: () => Promise<boolean>;
  /** 关闭灵动岛窗口 */
  closeDynamicIsland: () => Promise<void>;
  /** 查询灵动岛窗口是否处于打开状态 */
  isDynamicIslandOpen: () => Promise<boolean>;
  /** 订阅灵动岛窗口开关状态变化 */
  onDynamicIslandVisibilityChange: (callback: (open: boolean) => void) => () => void;
  /** 切换任务栏歌词窗口 */
  toggleTaskbarLyric: () => Promise<boolean>;
  /** 关闭任务栏歌词窗口 */
  closeTaskbarLyric: () => Promise<void>;
  /** 查询任务栏歌词窗口是否处于打开状态 */
  isTaskbarLyricOpen: () => Promise<boolean>;
  /** 订阅任务栏歌词窗口开关状态变化 */
  onTaskbarLyricVisibilityChange: (callback: (open: boolean) => void) => () => void;
  /** 最小化主窗口 */
  minimize: () => void;
  /** 切换最大化 / 还原 */
  toggleMaximize: () => void;
  /** 查询主窗口是否最大化 */
  isMaximized: () => Promise<boolean>;
  /** 订阅主窗口最大化状态变化 */
  onMaximizeChange: (callback: (maximized: boolean) => void) => () => void;
  /** 切换全屏 */
  toggleFullscreen: () => void;
  /** 查询主窗口是否全屏 */
  isFullscreen: () => Promise<boolean>;
  /** 订阅主窗口全屏状态变化 */
  onFullscreenChange: (callback: (fullscreen: boolean) => void) => () => void;
  /** 隐藏主窗口到托盘 */
  hide: () => void;
  /** 退出应用 */
  quit: () => void;
}

/** 桌面歌词 API */
export interface DesktopLyricApi {
  /** 订阅配置变化 */
  onConfigChange: (callback: (config: DesktopLyricSettings) => void) => () => void;
  /** 将窗口高度锁定到指定像素 */
  setHeight: (height: number) => Promise<void>;
  /** 根据排列方向更新窗口锁定边尺寸，切换方向时自动翻转长宽 */
  setLayout: (orientation: DesktopLyricOrientation, fixedSize: number) => Promise<void>;
  /** 上报解锁按钮在窗口内容区内的命中区域 */
  setUnlockButtonBounds: (bounds: DesktopLyricUnlockButtonBounds) => void;
  /** 拖拽移动；只传位置，主进程持有权威尺寸 */
  move: (x: number, y: number) => void;
  /** 拖拽结束后存最终位置；程序 setBounds 不触发 moved 事件，需显式存 */
  saveState: () => void;
  /** 订阅主进程 screen 光标位置判定 */
  onCursorInside: (callback: (inside: boolean) => void) => () => void;
}

/** 解锁按钮在桌面歌词内容区内的矩形 */
export interface DesktopLyricUnlockButtonBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 任务栏歌词布局事件 */
export interface TaskbarLyricLayoutEvent {
  isCentered: boolean;
  systemType: string;
  /** 任务栏是否浅色主题 */
  isLight: boolean;
  anchor: "left" | "right";
  /** 当前任务栏区域允许的最大窗口宽度 */
  maxWidth: number;
  /** 任务栏可用高度（DIP），可能小于 Chromium 的最小窗口高度 */
  height: number;
}

/** 任务栏歌词 API */
export interface TaskbarLyricApi {
  /** 订阅布局变化（锚定方向、居中与否、系统类型、任务栏主题） */
  onLayout: (callback: (data: TaskbarLyricLayoutEvent) => void) => () => void;
  /** 订阅配置变化 */
  onConfigChange: (callback: (config: TaskbarLyricSettings) => void) => () => void;
  /** 上报内容需要的实际窗口宽度 */
  setContentWidth: (width: number) => void;
}

/** 灵动岛拖拽边缘磁吸反馈状态 */
export interface DynamicIslandEdgePull {
  /** 当前磁吸或拉扯中的屏幕边缘 */
  edge: "top" | "left" | "right" | null;
  /** 接近边缘的磁吸进度（0 ~ 1） */
  progress: number;
  /** 从贴边状态向外拉离时的黑滴拉丝进度（0 ~ 1） */
  stretch: number;
  /** 窗口内可见主体的水平补偿偏移（px），消除透明余量让主体紧贴左右边缘 */
  offsetX: number;
  /** 靠近工作区上下边缘时，可见主体在窗口内的垂直补偿偏移（px） */
  offsetY: number;
}

/** 灵动岛 API */
export interface DynamicIslandApi {
  /** 订阅配置变化 */
  onConfigChange: (callback: (config: DynamicIslandSettings) => void) => () => void;
  /** 拖拽移动；只传位置，主进程持有权威尺寸 */
  move: (x: number, y: number) => void;
  /** 拖拽结束后存最终位置；主进程在落点近边缘时会自动磁吸贴合 */
  saveState: () => void;
  /**
   * 分别同步窗口和可见区域的尺寸
   * @param width - 窗口宽度
   * @param height - 窗口高度
   * @param visibleWidth - 不含透明留白的可见宽度
   * @param visibleHeight - 不含透明留白的可见高度
   */
  resize: (width: number, height?: number, visibleWidth?: number, visibleHeight?: number) => void;
  /** 调整透明宿主的有效区域，null 恢复完整窗口 */
  setShape: (width: number | null, height?: number | null) => void;
  /** 渲染端上报目标高度 */
  setHeight: (height: number) => void;
  /** 查询当前吸附模式（HMR 后主进程不会主动重发，需主动拉取） */
  getMode: () => Promise<DynamicIslandMode>;
  /**
   * 订阅灵动岛停靠模式变化
   * @param callback - 接收当前停靠模式
   * @returns 取消订阅函数
   */
  onModeChange: (callback: (mode: DynamicIslandMode) => void) => () => void;
  /**
   * 订阅灵动岛边缘磁吸和拖动偏移变化
   * @param callback - 接收当前吸附反馈
   * @returns 取消订阅函数
   */
  onEdgePull: (callback: (pull: DynamicIslandEdgePull) => void) => () => void;
  /** 订阅主进程 screen 光标位置判定（用于悬停交互） */
  onCursorInside: (callback: (inside: boolean) => void) => () => void;
  /** 弹出灵动岛右键快捷菜单 */
  showContextMenu: () => void;
}
