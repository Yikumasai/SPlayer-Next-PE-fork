export type QrLoginState = "expired" | "waiting" | "scanned" | "success";

export interface QrLoginAdapter {
  create: () => Promise<{ key: string; content: string }>;
  check: (key: string) => Promise<{
    state: QrLoginState;
    nickname?: string;
    avatarUrl?: string;
  }>;
}

/**
 * 将插件账号动作适配为统一的扫码面板接口
 * @param pluginId - 账号所属插件
 * @param method - QQ 音乐的可选微信登录方式
 * @returns 登录二维码生成和轮询接口
 */
export const pluginQrAdapter = (pluginId: string, method?: "wx"): QrLoginAdapter => ({
  create: () => window.api.plugins.accountQr(pluginId, method),
  check: (key) => window.api.plugins.accountQrCheck(pluginId, key),
});
