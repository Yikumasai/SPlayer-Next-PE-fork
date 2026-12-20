<script setup lang="ts">
import { useSettingsStore } from "@/stores/settings";
import { globalFontFamily } from "@/utils/lyric/bundledFont";
import { useSpatialStore } from "@/stores/spatial";
import { useMediaStore } from "@/stores/media";
import { useAlbumCoversStore } from "@/stores/albumCovers";
import { QQ_PLUGIN_ID, usePluginAccountStore } from "@/stores/pluginAccount";

const SpatialScene = defineAsyncComponent(
  () => import("@/components/player/SpatialScene/SpatialScene.vue"),
);
const spatial = useSpatialStore();

const settings = useSettingsStore();
const media = useMediaStore();
const albumCovers = useAlbumCoversStore();
const accounts = usePluginAccountStore();
const visibility = useDocumentVisibility();
const qqUser = computed(() => accounts.profiles[QQ_PLUGIN_ID]?.userId);

/**
 * 窗口可见时同步其他客户端的红心变化
 * @param probe - 定时检查时优先比较首屏与总数
 */
const syncQQLikes = (probe = false): void => {
  if (!qqUser.value || visibility.value !== "visible") return;
  void accounts.ensureLiked(QQ_PLUGIN_ID, true, probe).catch((err) => {
    console.warn("[pluginAccount] 同步 QQ 音乐喜欢列表失败", err);
  });
};
watch([qqUser, visibility], () => syncQQLikes(), { immediate: true });
useEventListener(window, "focus", () => syncQQLikes());
useIntervalFn(() => syncQQLikes(true), 30_000);

watch(
  () => media.track,
  (track) => {
    if (!track) return;
    const patched = albumCovers.withAppliedOverride(track);
    if (patched !== track) {
      media.track = patched;
    }
    void albumCovers.ensureLoaded(patched);
  },
  { immediate: true },
);

watchEffect(() => {
  document.documentElement.toggleAttribute("data-reduced-motion", settings.reducedMotion);
  const v = globalFontFamily(settings.appearance.fontFamily);
  const root = document.documentElement.style;
  if (v) root.setProperty("--user-font", `${v}, var(--app-font)`);
  else root.removeProperty("--user-font");
  const weight = settings.appearance.fontWeight;
  if (weight) root.setProperty("--user-font-weight", String(weight));
  else root.removeProperty("--user-font-weight");
});
</script>

<template>
  <LiquidGlassProvider>
    <AppBackground />
    <RouterView />
    <SDialogProvider />
    <SpatialScene v-if="spatial.open" />
  </LiquidGlassProvider>
</template>
