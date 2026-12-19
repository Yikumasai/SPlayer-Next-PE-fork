<script setup lang="ts">
defineOptions({ name: "Home" });

import type { Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import type { PluginHomeSection } from "@shared/types/plugin";
import { useHomeHeader } from "@/composables/home/useHomeHeader";
import { useDailyRecommend } from "@/composables/home/useDailyRecommend";
import { useContinueListening } from "@/composables/home/useContinueListening";
import { useQuickActions } from "@/composables/home/useQuickActions";
import { useHomeDiscover } from "@/composables/home/useHomeDiscover";
import { useHomePlatform, usePluginHome } from "@/composables/home/usePluginHome";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { usePortraitMode } from "@/composables/usePortraitMode";
import { useLiquidGlassEl } from "@/composables/useLiquidGlassEl";
import { useSettingsStore } from "@/stores/settings";
import { encodePluginCollectionId, usePluginAccountStore } from "@/stores/pluginAccount";
import { navigateToPlaylist, navigateToArtist, navigateToAlbum } from "@/utils/navigate";
import * as player from "@/core/player";

const { t } = useI18n();
const router = useRouter();
const pluginAccount = usePluginAccountStore();
const { isFloatingBar } = useFloatingPlayerBar();
const { isPortrait } = usePortraitMode();
const settings = useSettingsStore();
const isIosGlassHome = computed(
  () => isPortrait.value && settings.appearance.uiStyle === "liquidGlass",
);

const homeProfileOrbRef = ref<HTMLElement | null>(null);
const homeHeroPlayRef = ref<HTMLElement | null>(null);
useLiquidGlassEl(homeProfileOrbRef, { filterId: "lgIos27Circle", force: isIosGlassHome });
useLiquidGlassEl(homeHeroPlayRef, { filterId: "lgIos27Circle", force: isIosGlassHome });

/** 首页平台：NCM 或插件来源 */
const { platforms, active: homePlatform, select: selectHomePlatform } = useHomePlatform();
const isPluginHome = computed(() => Boolean(homePlatform.value.pluginId));

/** 当前插件平台对应的账号，未声明账号时为空 */
const pluginAccountEntry = computed(() =>
  pluginAccount.accounts.find(
    (account) =>
      account.pluginId === homePlatform.value.pluginId &&
      account.source === homePlatform.value.source,
  ),
);
/** 当前插件平台的已登录账号资料 */
const pluginProfile = computed(() =>
  pluginAccountEntry.value ? pluginAccount.profiles[pluginAccountEntry.value.pluginId] : undefined,
);
/** 已结束加载喜欢列表的插件账号，成功或失败都算结束 */
const pluginLikedSettled = ref("");
/** 当前插件账号标识，未登录时为空 */
const pluginAccountKey = computed(() =>
  pluginAccountEntry.value && pluginProfile.value
    ? `${pluginAccountEntry.value.pluginId}:${pluginProfile.value.userId}`
    : "",
);
/** 插件平台首页按账号隔离缓存 */
const {
  sections: pluginSections,
  loading: pluginLoading,
  error: pluginError,
  load: loadPluginHome,
} = usePluginHome(homePlatform, pluginAccountKey);

/** 当前插件账号的喜欢列表是否已加载结束 */
const pluginLikedReady = computed(() => {
  const account = pluginAccountEntry.value;
  if (!account || !pluginAccountKey.value || !account.supportsLiked) return true;
  return (
    pluginLikedSettled.value === pluginAccountKey.value &&
    (!!pluginAccount.likedTracks[account.pluginId] || !pluginAccount.likedLoading[account.pluginId])
  );
});

/** 头部 */
const {
  greetingTitle,
  greetingSub,
  headerStats,
  load: loadHeader,
} = useHomeHeader(() => (isPluginHome.value ? pluginProfile.value?.nickname : undefined));
/** 重点推荐 */
const {
  hero,
  loading: heroLoading,
  previewTracks: heroPreview,
  playAll: playHero,
  addToQueue: addHeroToQueue,
  load: loadHero,
  reset: resetHero,
} = useDailyRecommend(() => {
  if (!isPluginHome.value) return null;
  const account = pluginAccountEntry.value;
  const picks = pluginSections.value.find((section) => section.tracks.length > 0);
  return {
    name: homePlatform.value.label,
    liked:
      account && pluginProfile.value ? (pluginAccount.likedTracks[account.pluginId] ?? []) : [],
    picks: picks ? { title: picks.title, tracks: picks.tracks } : null,
  };
});
/** 快捷入口 */
const { quickActions } = useQuickActions(() => {
  if (!isPluginHome.value) return null;
  const account = pluginAccountEntry.value;
  const loggedIn = Boolean(account && pluginProfile.value);
  return {
    pluginId: homePlatform.value.pluginId!,
    name: homePlatform.value.label,
    liked: loggedIn && account!.supportsLiked,
    playlists: loggedIn && account!.supportsPlaylists,
  };
});
/** 继续聆听 / 反复聆听 */
const {
  items: continueItems,
  title: continueTitle,
  subtitle: continueSubtitle,
  load: loadContinue,
} = useContinueListening();

/** 推荐内容：推荐歌单 / 雷达 / 歌手 / 新碟 */
const {
  recommendPlaylists,
  recommendTitle,
  recommendSubtitle,
  radarPlaylists,
  artists,
  newAlbums,
  load: loadDiscover,
} = useHomeDiscover();

// 首页被 KeepAlive 缓存，每次回到首页都刷新本地统计与继续聆听
onActivated(() => {
  void loadHeader();
  void loadContinue();
});

// 切换平台时加载对应首页，插件平台顺带加载账号喜欢列表供 hero 与试试手气使用
watch(
  [
    () => homePlatform.value.key,
    pluginAccountKey,
    () => pluginAccount.checkingProfiles.has(homePlatform.value.pluginId ?? ""),
  ],
  () => {
    const id = homePlatform.value.pluginId;
    resetHero();
    if (!id) void loadDiscover();
    void loadPluginHome(false, !!id && pluginAccount.checkingProfiles.has(id));
  },
  { immediate: true },
);

watch(
  pluginAccountKey,
  (key) => {
    const account = pluginAccountEntry.value;
    if (!key || !account) return;
    pluginAccount
      .ensureLiked(account.pluginId)
      .catch((err) => console.warn("[home] 读取插件喜欢列表失败", account.pluginId, err))
      .finally(() => {
        pluginLikedSettled.value = key;
      });
  },
  { immediate: true },
);

// hero 等平台数据就绪后再挑选，避免喜欢列表逐页加载时反复刷新
watch(
  [() => homePlatform.value.key, pluginAccountKey, pluginSections, pluginLoading, pluginLikedReady],
  () => {
    if (isPluginHome.value && (pluginLoading.value || !pluginLikedReady.value)) return;
    void loadHero();
  },
  { immediate: true },
);

/** 拼接歌手名 */
const artistName = (track: Track): string => track.artists.map((artist) => artist.name).join(" / ");

/** 序号补零为两位 */
const trackNo = (index: number): string => String(index + 1).padStart(2, "0");

/** 打开歌单详情 */
const openPlaylist = (item: CoverItem): void => {
  navigateToPlaylist(item.id, { source: item.source ?? "netease", name: item.title });
};

/** 打开歌手页 */
const openArtist = (item: CoverItem): void => {
  navigateToArtist(item.title, { source: "netease", artistId: item.id });
};

/** 打开专辑页 */
const openAlbum = (item: CoverItem): void => {
  navigateToAlbum(item.title, { source: "netease", albumId: item.id });
};

/** 插件首页歌曲分区最多展示的曲目数，播放时仍使用整个分区 */
const PLUGIN_SECTION_TRACKS = 12;

/** 插件首页为空或加载失败时的提示 */
const pluginEmptyText = computed(() =>
  pluginError.value
    ? t("home.plugin.failed", { name: homePlatform.value.label, error: pluginError.value })
    : t("home.plugin.empty", { name: homePlatform.value.label }),
);

/**
 * 把插件首页分区的歌单转换为封面卡片
 * @param section - 插件首页分区
 * @returns 封面卡片列表，ID 为插件合集 ID
 */
const pluginCoverItems = (section: PluginHomeSection): CoverItem[] =>
  section.playlists.map((playlist) => ({
    id: encodePluginCollectionId(
      homePlatform.value.pluginId!,
      homePlatform.value.source!,
      playlist.id,
    ),
    title: playlist.name,
    cover: playlist.cover,
    subtitle: playlist.creator,
    trackCount: playlist.trackCount ?? 0,
  }));

/**
 * 打开插件首页的歌单
 * @param item - 封面卡片
 */
const openPluginPlaylist = (item: CoverItem): void => {
  router.push(
    `/collection/plugin/playlist/${encodeURIComponent(item.id)}?name=${encodeURIComponent(item.title)}`,
  );
};

/**
 * 从插件首页分区的某首歌开始播放整个分区
 * @param section - 插件首页分区
 * @param index - 起播曲目下标
 */
const playSection = (section: PluginHomeSection, index: number): void => {
  void player.playFrom(section.tracks, { startIndex: index });
};
</script>

<template>
  <!-- iPhone iOS 26/27 Liquid Glass 竖屏 Apple Music 主页 -->
  <div v-if="isIosGlassHome" class="h-full overflow-y-auto px-4 pt-3 pb-42">
    <!-- 顶部大标题 + 右侧圆形个人头像 -->
    <header class="flex items-center justify-between mb-4">
      <div class="min-w-0">
        <h1 class="m-0 text-[30px] font-bold tracking-tight text-on-surface leading-tight">
          {{ t("nav.iosHome") }}
        </h1>
        <p class="mt-0.5 text-xs text-on-surface-variant/70 truncate">{{ greetingTitle }}</p>
      </div>
      <div
        ref="homeProfileOrbRef"
        class="inline-flex items-center justify-center rounded-full p-0.5 shrink-0"
        :class="isIosGlassHome ? 'lg-glass-btn' : ''"
      >
        <NavUser compact />
      </div>
    </header>

    <STabs
      v-if="platforms.length > 1"
      :model-value="homePlatform.key"
      :tabs="platforms"
      type="segment"
      size="small"
      round
      class="mb-4"
      @update:model-value="selectHomePlatform"
    />

    <!-- 精选推荐横向卡片（Hero + 精选歌单 3:4 海报卡） -->
    <section v-if="hero || (!isPluginHome && recommendPlaylists.length > 0)" class="mb-6">
      <div class="flex items-center justify-between mb-2.5">
        <h2 class="m-0 text-[19px] font-bold tracking-tight text-on-surface">
          {{ isPluginHome ? homePlatform.label : recommendTitle }}
        </h2>
      </div>
      <div
        class="flex gap-3.5 overflow-x-auto snap-x snap-mandatory pb-2 -mx-4 px-4 scrollbar-none"
      >
        <div
          v-if="hero"
          class="relative w-[64vw] max-w-[260px] aspect-[3/4] shrink-0 snap-start rounded-[20px] overflow-hidden shadow-lg cursor-pointer group active:scale-[0.98] transition-transform duration-200"
          @click="playHero"
        >
          <SImg :src="hero.cover" :alt="hero.title" class="size-full object-cover" />
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/78 via-black/15 to-transparent"
          />
          <div class="absolute inset-x-3.5 bottom-3.5 flex flex-col gap-1 text-white">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-white/75">
              {{ hero.tag }}
            </span>
            <div class="text-base font-bold leading-snug line-clamp-2">{{ hero.title }}</div>
            <div class="text-xs text-white/75 line-clamp-1">{{ hero.subtitle }}</div>
          </div>
          <button
            ref="homeHeroPlayRef"
            type="button"
            class="absolute right-3 top-3 size-9 rounded-full flex items-center justify-center text-white bg-black/32 border border-solid border-white/24 cursor-pointer"
            :aria-label="t('home.hero.play')"
            @click.stop="playHero"
          >
            <IconLucidePlay class="size-4 fill-current translate-x-[1px]" />
          </button>
        </div>

        <div
          v-for="item in isPluginHome ? [] : recommendPlaylists.slice(0, 6)"
          :key="`top-${item.id}`"
          class="relative w-[64vw] max-w-[260px] aspect-[3/4] shrink-0 snap-start rounded-[20px] overflow-hidden shadow-lg cursor-pointer active:scale-[0.98] transition-transform duration-200"
          @click="openPlaylist(item)"
        >
          <SImg :src="item.cover" :alt="item.title" class="size-full object-cover" />
          <div
            class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/78 via-black/15 to-transparent"
          />
          <div class="absolute inset-x-3.5 bottom-3.5 flex flex-col gap-1 text-white">
            <div class="text-base font-bold leading-snug line-clamp-2">{{ item.title }}</div>
            <div v-if="item.subtitle" class="text-xs text-white/75 line-clamp-1">
              {{ item.subtitle }}
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 快捷胶囊入口 -->
    <section class="flex gap-2 overflow-x-auto pb-2 -mx-4 px-4 mb-5 scrollbar-none">
      <button
        v-for="action in quickActions"
        :key="action.title"
        type="button"
        class="lg-glass-btn shrink-0 flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-semibold text-on-surface cursor-pointer"
        @click="action.run()"
      >
        <component :is="action.icon" class="size-3.5 text-primary" />
        <span>{{ action.title }}</span>
      </button>
    </section>

    <!-- 最近播放 / 继续聆听方形卡片 -->
    <section v-if="continueItems.length > 0" class="mb-6">
      <div class="flex items-center gap-1 mb-2.5">
        <h2 class="m-0 text-[19px] font-bold tracking-tight text-on-surface">
          {{ continueTitle }}
        </h2>
        <IconLucideChevronRight class="size-4.5 text-on-surface-variant/60" />
      </div>
      <div class="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 -mx-4 px-4 scrollbar-none">
        <div
          v-for="item in continueItems"
          :key="`recent-${item.track.source}:${item.track.id}`"
          class="w-[38vw] max-w-[164px] shrink-0 snap-start cursor-pointer active:scale-[0.97] transition-transform duration-150"
          @click="player.playNow(item.track)"
        >
          <div class="aspect-square rounded-[14px] overflow-hidden shadow-md mb-1.5">
            <SImg :src="item.track.cover" :alt="item.track.title" class="size-full object-cover" />
          </div>
          <div class="text-[13px] font-medium text-on-surface truncate">
            {{ item.track.title }}
          </div>
          <div class="text-[12px] text-on-surface-variant/65 truncate">
            {{ artistName(item.track) }}
          </div>
        </div>
      </div>
    </section>

    <template v-if="!isPluginHome">
      <!-- 推荐歌单剩余网格横滑 -->
      <section v-if="recommendPlaylists.length > 6" class="mb-6">
        <div class="flex items-center gap-1 mb-2.5">
          <h2 class="m-0 text-[19px] font-bold tracking-tight text-on-surface">
            {{ recommendSubtitle || recommendTitle }}
          </h2>
          <IconLucideChevronRight class="size-4.5 text-on-surface-variant/60" />
        </div>
        <div
          class="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 -mx-4 px-4 scrollbar-none"
        >
          <div
            v-for="item in recommendPlaylists.slice(6)"
            :key="`rec-${item.id}`"
            class="w-[38vw] max-w-[164px] shrink-0 snap-start cursor-pointer active:scale-[0.97] transition-transform duration-150"
            @click="openPlaylist(item)"
          >
            <div class="aspect-square rounded-[14px] overflow-hidden shadow-md mb-1.5">
              <SImg :src="item.cover" :alt="item.title" class="size-full object-cover" />
            </div>
            <div class="text-[13px] font-medium text-on-surface truncate">{{ item.title }}</div>
          </div>
        </div>
      </section>

      <!-- 雷达歌单 -->
      <section v-if="radarPlaylists.length > 0" class="mb-6">
        <div class="flex items-center gap-1 mb-2.5">
          <h2 class="m-0 text-[19px] font-bold tracking-tight text-on-surface">
            {{ t("home.radar.title") }}
          </h2>
          <IconLucideChevronRight class="size-4.5 text-on-surface-variant/60" />
        </div>
        <div
          class="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 -mx-4 px-4 scrollbar-none"
        >
          <div
            v-for="item in radarPlaylists"
            :key="`radar-${item.id}`"
            class="w-[38vw] max-w-[164px] shrink-0 snap-start cursor-pointer active:scale-[0.97] transition-transform duration-150"
            @click="openPlaylist(item)"
          >
            <div class="aspect-square rounded-[14px] overflow-hidden shadow-md mb-1.5">
              <SImg :src="item.cover" :alt="item.title" class="size-full object-cover" />
            </div>
            <div class="text-[13px] font-medium text-on-surface truncate">{{ item.title }}</div>
          </div>
        </div>
      </section>

      <!-- 歌手推荐 -->
      <section v-if="artists.length > 0" class="mb-6">
        <div class="flex items-center gap-1 mb-2.5">
          <h2 class="m-0 text-[19px] font-bold tracking-tight text-on-surface">
            {{ t("home.artists.title") }}
          </h2>
          <IconLucideChevronRight class="size-4.5 text-on-surface-variant/60" />
        </div>
        <div
          class="flex gap-3.5 overflow-x-auto snap-x snap-mandatory pb-1 -mx-4 px-4 scrollbar-none"
        >
          <div
            v-for="item in artists"
            :key="`artist-${item.id}`"
            class="w-[28vw] max-w-[124px] shrink-0 snap-start text-center cursor-pointer active:scale-[0.97] transition-transform duration-150"
            @click="openArtist(item)"
          >
            <div class="aspect-square rounded-full overflow-hidden shadow-md mb-1.5">
              <SImg :src="item.cover" :alt="item.title" class="size-full object-cover" />
            </div>
            <div class="text-[12px] font-medium text-on-surface truncate">{{ item.title }}</div>
          </div>
        </div>
      </section>

      <!-- 新碟上架 -->
      <section v-if="newAlbums.length > 0">
        <div class="flex items-center gap-1 mb-2.5">
          <h2 class="m-0 text-[19px] font-bold tracking-tight text-on-surface">
            {{ t("home.albums.title") }}
          </h2>
          <IconLucideChevronRight class="size-4.5 text-on-surface-variant/60" />
        </div>
        <div
          class="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 -mx-4 px-4 scrollbar-none"
        >
          <div
            v-for="item in newAlbums"
            :key="`album-${item.id}`"
            class="w-[38vw] max-w-[164px] shrink-0 snap-start cursor-pointer active:scale-[0.97] transition-transform duration-150"
            @click="openAlbum(item)"
          >
            <div class="aspect-square rounded-[14px] overflow-hidden shadow-md mb-1.5">
              <SImg :src="item.cover" :alt="item.title" class="size-full object-cover" />
            </div>
            <div class="text-[13px] font-medium text-on-surface truncate">{{ item.title }}</div>
          </div>
        </div>
      </section>
    </template>
    <!-- 插件平台首页 -->
    <template v-else>
      <div v-if="pluginLoading" class="py-10">
        <SLoading class="text-4xl text-primary/70 mx-auto block" />
      </div>
      <div
        v-else-if="pluginSections.length === 0"
        class="flex flex-col items-center gap-3 py-10 text-sm text-on-surface-variant/60"
      >
        <span>{{ pluginEmptyText }}</span>
        <SButton variant="secondary" round size="small" @click="loadPluginHome(true)">
          {{ t("home.plugin.retry") }}
        </SButton>
      </div>
      <section
        v-for="(section, sectionIndex) in pluginSections"
        :key="`ios-${homePlatform.key}-${sectionIndex}`"
        class="mb-6"
      >
        <div class="flex items-center gap-1 mb-2.5">
          <h2 class="m-0 text-[19px] font-bold tracking-tight text-on-surface">
            {{ section.title }}
          </h2>
        </div>
        <div
          v-if="section.tracks.length > 0"
          class="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 -mx-4 px-4 scrollbar-none"
        >
          <div
            v-for="(track, index) in section.tracks.slice(0, PLUGIN_SECTION_TRACKS)"
            :key="track.id"
            class="w-[38vw] max-w-[164px] shrink-0 snap-start cursor-pointer active:scale-[0.97] transition-transform duration-150"
            @click="playSection(section, index)"
          >
            <div class="aspect-square rounded-[14px] overflow-hidden shadow-md mb-1.5">
              <SImg :src="track.cover" :alt="track.title" class="size-full object-cover" />
            </div>
            <div class="text-[13px] font-medium text-on-surface truncate">{{ track.title }}</div>
            <div class="text-[12px] text-on-surface-variant/65 truncate">
              {{ artistName(track) }}
            </div>
          </div>
        </div>
        <div
          v-if="section.playlists.length > 0"
          class="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 -mx-4 px-4 scrollbar-none"
        >
          <div
            v-for="item in pluginCoverItems(section)"
            :key="item.id"
            class="w-[38vw] max-w-[164px] shrink-0 snap-start cursor-pointer active:scale-[0.97] transition-transform duration-150"
            @click="openPluginPlaylist(item)"
          >
            <div class="aspect-square rounded-[14px] overflow-hidden shadow-md mb-1.5">
              <SImg :src="item.cover" :alt="item.title" class="size-full object-cover" />
            </div>
            <div class="text-[13px] font-medium text-on-surface truncate">{{ item.title }}</div>
          </div>
        </div>
      </section>
    </template>
  </div>

  <div v-else class="h-full overflow-y-auto [scrollbar-gutter:stable]">
    <div
      class="mx-auto flex max-w-[1400px] flex-col gap-5 sm:gap-6 px-4 sm:px-6 pt-4 sm:pt-6"
      :class="isFloatingBar ? 'pb-28' : 'pb-10'"
    >
      <!-- 问候 -->
      <header class="flex flex-col sm:flex-row sm:items-start justify-between gap-4 sm:gap-6">
        <div class="min-w-0">
          <h1 class="text-2xl sm:text-3xl font-bold text-on-surface text-balance">
            {{ greetingTitle }}
          </h1>
          <p class="mt-1.5 sm:mt-2 text-sm text-on-surface-variant/70">{{ greetingSub }}</p>
        </div>
        <div class="shrink-0 flex items-center gap-5 sm:gap-6">
          <div v-for="stat in headerStats" :key="stat.label" class="text-left sm:text-right">
            <div class="flex items-baseline sm:justify-end gap-0.5">
              <span class="text-xl sm:text-2xl font-bold text-on-surface tabular-nums">
                {{ stat.value }}
              </span>
              <span class="text-sm text-on-surface-variant">{{ stat.unit }}</span>
            </div>
            <div class="mt-0.5 text-xs text-on-surface-variant/50">{{ stat.label }}</div>
          </div>
        </div>
      </header>
      <STabs
        v-if="platforms.length > 1"
        :model-value="homePlatform.key"
        :tabs="platforms"
        type="segment"
        size="small"
        round
        class="self-start"
        @update:model-value="selectHomePlatform"
      />
      <!-- Hero -->
      <SCard v-if="heroLoading || hero" radius="xl" flush class="min-h-40 -mb-2 sm:-mb-3">
        <div class="flex flex-col sm:flex-row items-stretch gap-4 p-4">
          <!-- 封面 -->
          <div
            class="size-28 sm:size-32 shrink-0 self-start sm:self-center overflow-hidden rounded-lg"
          >
            <SImg :src="hero?.cover" :alt="hero?.title" class="size-full" />
          </div>
          <!-- 信息 -->
          <div class="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
            <STag v-if="hero" type="default" round size="small" class="self-start">
              {{ hero.tag }}
            </STag>
            <h2 class="truncate text-xl font-bold text-on-surface">{{ hero?.title }}</h2>
            <p class="truncate text-sm text-on-surface-variant/70">{{ hero?.subtitle }}</p>
            <div class="mt-0.5 flex flex-wrap items-center gap-2">
              <SButton
                type="primary"
                round
                size="small"
                class="shrink-0 whitespace-nowrap"
                :disabled="heroLoading"
                @click="playHero"
              >
                <template #icon><IconLucidePlay /></template>
                {{ t("home.hero.play") }}
              </SButton>
              <SButton
                variant="secondary"
                round
                size="small"
                class="shrink-0 whitespace-nowrap"
                :disabled="heroLoading"
                @click="addHeroToQueue"
              >
                <template #icon><IconLucidePlus /></template>
                {{ t("home.hero.addQueue") }}
              </SButton>
            </div>
          </div>
          <!-- 队列预览 -->
          <ul
            v-if="heroPreview.length > 0"
            class="hidden w-80 shrink-0 flex-col border-l border-on-surface/8 pl-4 sidebar:flex"
          >
            <li
              v-for="(track, index) in heroPreview"
              :key="`${track.source}:${track.id}`"
              class="flex flex-1 items-center gap-2.5"
            >
              <span class="w-5 shrink-0 text-xs tabular-nums text-on-surface-variant/35">
                {{ trackNo(index) }}
              </span>
              <span class="flex min-w-0 flex-1 items-center gap-1 text-sm text-on-surface">
                <span class="truncate">{{ track.title }}</span>
                <ExplicitTag :explicit="track.explicit" :content-rating="track.contentRating" />
              </span>
              <span class="max-w-24 shrink-0 truncate text-xs text-on-surface-variant/45">
                {{ artistName(track) }}
              </span>
            </li>
          </ul>
        </div>
      </SCard>
      <!-- 快捷入口 -->
      <section class="grid grid-cols-2 md:grid-cols-4 gap-3">
        <SCard
          v-for="action in quickActions"
          :key="action.title"
          radius="xl"
          hoverable
          class="flex items-center gap-3"
          @click="action.run()"
        >
          <div
            class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
          >
            <component :is="action.icon" class="size-5" />
          </div>
          <div class="min-w-0">
            <div class="truncate text-sm font-medium text-on-surface">{{ action.title }}</div>
            <div class="truncate text-xs text-on-surface-variant/50">{{ action.desc }}</div>
          </div>
        </SCard>
      </section>
      <!-- 继续聆听 / 反复聆听 -->
      <section class="flex flex-col gap-3">
        <div>
          <h3 class="text-lg font-semibold text-on-surface">{{ continueTitle }}</h3>
          <p v-if="continueSubtitle" class="mt-0.5 text-xs text-on-surface-variant/50">
            {{ continueSubtitle }}
          </p>
        </div>
        <div
          v-if="continueItems.length > 0"
          class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3"
        >
          <SCard
            v-for="(item, index) in continueItems"
            :key="`${item.track.source}:${item.track.id}`"
            radius="xl"
            size="small"
            hoverable
            class="group flex items-center gap-3"
            @click="player.playNow(item.track)"
          >
            <span
              class="w-5 shrink-0 text-center text-sm font-semibold tabular-nums text-on-surface-variant/30"
            >
              {{ trackNo(index) }}
            </span>
            <div class="relative size-12 shrink-0">
              <SImg :src="item.track.cover" :alt="item.track.title" class="size-12 rounded-lg" />
              <div
                class="absolute inset-0 flex items-center justify-center rounded-lg bg-black/45 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
              >
                <IconLucidePlay class="size-5 text-white" />
              </div>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1 min-w-0 text-sm text-on-surface">
                <span class="truncate">{{ item.track.title }}</span>
                <ExplicitTag
                  :explicit="item.track.explicit"
                  :content-rating="item.track.contentRating"
                />
              </div>
              <div class="truncate text-xs text-on-surface-variant/50">
                {{ artistName(item.track) }}
              </div>
            </div>
            <span class="shrink-0 text-xs tabular-nums text-on-surface-variant/45 lt-xl:hidden">
              {{ t("home.continue.playCount", { count: item.playCount }, item.playCount) }}
            </span>
          </SCard>
        </div>
        <div
          v-else
          class="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-on-surface/12 py-10 text-on-surface-variant/40"
        >
          <IconLucideHeadphones class="size-7" />
          <span class="text-sm">{{ t("home.continue.empty") }}</span>
        </div>
      </section>
      <template v-if="!isPluginHome">
        <!-- 推荐歌单 / 专属歌单 -->
        <section v-if="recommendPlaylists.length > 0" class="flex flex-col gap-3">
          <div>
            <h3 class="text-lg font-semibold text-on-surface">{{ recommendTitle }}</h3>
            <p class="mt-0.5 text-xs text-on-surface-variant/50">{{ recommendSubtitle }}</p>
          </div>
          <CoverList :items="recommendPlaylists" :virtual="false" :gap="16" @click="openPlaylist" />
        </section>
        <!-- 雷达歌单 -->
        <section v-if="radarPlaylists.length > 0" class="flex flex-col gap-3">
          <div>
            <h3 class="text-lg font-semibold text-on-surface">{{ t("home.radar.title") }}</h3>
            <p class="mt-0.5 text-xs text-on-surface-variant/50">{{ t("home.radar.subtitle") }}</p>
          </div>
          <CoverList :items="radarPlaylists" :virtual="false" :gap="16" @click="openPlaylist" />
        </section>
        <!-- 歌手推荐 -->
        <section v-if="artists.length > 0" class="flex flex-col gap-3">
          <div>
            <h3 class="text-lg font-semibold text-on-surface">{{ t("home.artists.title") }}</h3>
            <p class="mt-0.5 text-xs text-on-surface-variant/50">
              {{ t("home.artists.subtitle") }}
            </p>
          </div>
          <CoverList
            :items="artists"
            type="artist"
            :min-size="120"
            :virtual="false"
            :gap="16"
            @click="openArtist"
          />
        </section>
        <!-- 新碟上架 -->
        <section v-if="newAlbums.length > 0" class="flex flex-col gap-3">
          <div>
            <h3 class="text-lg font-semibold text-on-surface">{{ t("home.albums.title") }}</h3>
            <p class="mt-0.5 text-xs text-on-surface-variant/50">{{ t("home.albums.subtitle") }}</p>
          </div>
          <CoverList :items="newAlbums" :virtual="false" :gap="16" @click="openAlbum" />
        </section>
      </template>
      <!-- 插件平台首页 -->
      <template v-else>
        <div v-if="pluginLoading" class="py-10">
          <SLoading class="text-4xl text-primary/70 mx-auto block" />
        </div>
        <div
          v-else-if="pluginSections.length === 0"
          class="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-on-surface/12 py-10 text-sm text-on-surface-variant/50"
        >
          <span>{{ pluginEmptyText }}</span>
          <SButton variant="secondary" round size="small" @click="loadPluginHome(true)">
            {{ t("home.plugin.retry") }}
          </SButton>
        </div>
        <section
          v-for="(section, sectionIndex) in pluginSections"
          :key="`${homePlatform.key}-${sectionIndex}`"
          class="flex flex-col gap-3"
        >
          <div>
            <h3 class="text-lg font-semibold text-on-surface">{{ section.title }}</h3>
            <p v-if="section.subtitle" class="mt-0.5 text-xs text-on-surface-variant/50">
              {{ section.subtitle }}
            </p>
          </div>
          <div
            v-if="section.tracks.length > 0"
            class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3"
          >
            <SCard
              v-for="(track, index) in section.tracks.slice(0, PLUGIN_SECTION_TRACKS)"
              :key="track.id"
              radius="xl"
              size="small"
              hoverable
              class="group flex items-center gap-3"
              @click="playSection(section, index)"
            >
              <div class="relative size-12 shrink-0">
                <SImg :src="track.cover" :alt="track.title" class="size-12 rounded-lg" />
                <div
                  class="absolute inset-0 flex items-center justify-center rounded-lg bg-black/45 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
                >
                  <IconLucidePlay class="size-5 text-white" />
                </div>
              </div>
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm text-on-surface">{{ track.title }}</div>
                <div class="truncate text-xs text-on-surface-variant/50">
                  {{ artistName(track) }}
                </div>
              </div>
            </SCard>
          </div>
          <CoverList
            v-if="section.playlists.length > 0"
            :items="pluginCoverItems(section)"
            :virtual="false"
            :gap="16"
            @click="openPluginPlaylist"
          />
        </section>
      </template>
    </div>
  </div>
</template>
