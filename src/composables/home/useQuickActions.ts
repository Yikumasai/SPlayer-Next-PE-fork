import { useUserStore } from "@/stores/user";
import { usePluginAccountStore } from "@/stores/pluginAccount";
import { useHeartMode } from "@/composables/useHeartMode";
import { useFmMode } from "@/composables/useFmMode";
import { toast } from "@/composables/useToast";
import * as player from "@/core/player";
import IconDices from "~icons/lucide/dices";
import IconCalendarDays from "~icons/lucide/calendar-days";
import IconHeart from "~icons/sp/heart-mode";
import IconRadio from "~icons/lucide/radio";
import IconLucideHeart from "~icons/lucide/heart";
import IconListMusic from "~icons/lucide/list-music";

/** 插件平台首页的快捷入口数据 */
export interface QuickActionPluginContext {
  pluginId: string;
  /** 平台展示名 */
  name: string;
  /** 是否已登录且支持喜欢列表 */
  liked: boolean;
  /** 是否已登录且支持歌单 */
  playlists: boolean;
}

/**
 * 首页快捷入口
 *
 * 试试手气从本地曲库、NCM 与各插件账号的喜欢列表中合并取歌；
 * 插件平台首页把 NCM 专属入口换成该插件账号的喜欢与歌单
 * @param plugin - 当前插件平台的数据，NCM 首页为 null
 */
export const useQuickActions = (plugin: () => QuickActionPluginContext | null = () => null) => {
  const { t } = useI18n();
  const router = useRouter();
  const user = useUserStore();
  const pluginAccount = usePluginAccountStore();
  const { enterHeartMode } = useHeartMode();
  const { enterFmMode } = useFmMode();

  /** 试试手气 */
  const playLucky = useThrottleFn(async (): Promise<void> => {
    const online = [
      ...user.likedPlaylistTracks,
      ...Object.values(pluginAccount.likedTracks).flat(),
    ];
    const countRes = await window.api.library.getTrackCount();
    const hasLocal = (countRes.success ? (countRes.data ?? 0) : 0) > 0;
    const hasOnline = online.length > 0;
    if (!hasLocal && !hasOnline) {
      toast.warning(t("home.quickActions.luck.empty"));
      return;
    }
    // 两侧都有则各 50% 随机一侧，只有一侧则直接用那侧
    const fromLocal = hasLocal && (!hasOnline || Math.random() < 0.5);
    if (fromLocal) {
      const trackRes = await window.api.library.getRandomTrack();
      const localTrack = trackRes.success ? trackRes.data : null;
      if (localTrack) await player.playNow(localTrack);
      return;
    }
    const onlineTrack = online[Math.floor(Math.random() * online.length)];
    if (onlineTrack) await player.playNow(onlineTrack);
  }, 800);

  /** 进入心动模式 */
  const playHeartMode = useThrottleFn(() => enterHeartMode(), 800);

  /** 进入私人 FM */
  const playFm = useThrottleFn(() => enterFmMode(), 800);

  /** 试试手气入口 */
  const luckAction = computed(() => ({
    icon: IconDices,
    title: t("home.quickActions.luck.title"),
    desc: t("home.quickActions.luck.desc"),
    run: playLucky,
  }));

  /** 插件平台的快捷入口 */
  const pluginActions = (ctx: QuickActionPluginContext) => [
    luckAction.value,
    ...(ctx.liked
      ? [
          {
            icon: IconLucideHeart,
            title: t("home.quickActions.pluginLiked.title"),
            desc: t("home.quickActions.pluginLiked.desc", { name: ctx.name }),
            run: () => router.push({ path: "/liked", query: { tab: `plugin:${ctx.pluginId}` } }),
          },
        ]
      : []),
    ...(ctx.playlists
      ? [
          {
            icon: IconListMusic,
            title: t("home.quickActions.pluginPlaylists.title"),
            desc: t("home.quickActions.pluginPlaylists.desc", { name: ctx.name }),
            run: () => router.push("/favorites"),
          },
        ]
      : []),
  ];

  /** 快捷入口列表 */
  const quickActions = computed(() => {
    const ctx = plugin();
    if (ctx) return pluginActions(ctx);
    return ncmActions.value;
  });

  /** NCM 首页的快捷入口 */
  const ncmActions = computed(() => [
    luckAction.value,
    {
      icon: IconCalendarDays,
      title: t("home.quickActions.daily.title"),
      desc: t("home.quickActions.daily.desc"),
      run: () => router.push("/daily"),
    },
    {
      icon: IconHeart,
      title: t("home.quickActions.heartMode.title"),
      desc: t("home.quickActions.heartMode.desc"),
      run: playHeartMode,
    },
    {
      icon: IconRadio,
      title: t("home.quickActions.fm.title"),
      desc: t("home.quickActions.fm.desc"),
      run: playFm,
    },
  ]);

  return { quickActions };
};
