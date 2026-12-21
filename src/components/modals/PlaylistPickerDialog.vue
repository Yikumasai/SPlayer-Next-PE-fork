<script setup lang="ts">
import type { Track } from "@shared/types/player";
import type { ContentScope } from "@/types/collection";
import { usePlaylistStore } from "@/stores/playlist";
import { useUserStore } from "@/stores/user";
import { QQ_PLUGIN_ID, qqSongId, usePluginAccountStore } from "@/stores/pluginAccount";
import { toast } from "@/composables/useToast";
import PlaylistCreateDialog from "./PlaylistCreateDialog.vue";
import IconLucidePlus from "~icons/lucide/plus";

const props = defineProps<{
  open: boolean;
  /** 默认模式：本地 / 在线 */
  mode: ContentScope;
  /** 要加入的曲目 */
  tracks: Track[];
}>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();

const { t } = useI18n();
const playlistStore = usePlaylistStore();
const userStore = useUserStore();
const accounts = usePluginAccountStore();

/** 同一账号的自建歌单才可写入，混合来源仅提供本地歌单 */
const pluginTarget = computed(() => {
  if (!props.tracks.length) return;
  const isQQ = props.tracks.every(qqSongId);
  const account = isQQ
    ? accounts.accounts.find((item) => item.pluginId === QQ_PLUGIN_ID)
    : accounts.playlistAccount(props.tracks[0]);
  if (!account) return;
  const { pluginId, source, name } = account;
  const userId = accounts.profiles[pluginId]?.userId;
  if (!userId) return;
  if (
    !isQQ &&
    !props.tracks.every((track) => accounts.playlistAccount(track)?.pluginId === pluginId)
  )
    return;
  return { pluginId, source, userId, name };
});
const pluginLoading = ref(false);

/** 仅允许同一平台的曲目加入对应账号的在线歌单 */
const canSwitchOnline = computed(
  () =>
    !!pluginTarget.value ||
    (userStore.isLoggedIn &&
      props.tracks.length > 0 &&
      props.tracks.every((track) => track.source === "netease")),
);

const activeScope = ref<ContentScope>(props.mode);

watch(
  [
    () => props.open,
    () => props.mode,
    canSwitchOnline,
    () => pluginTarget.value?.pluginId,
    () => pluginTarget.value?.userId,
  ],
  ([isOpen, nextMode, allowOnline, pluginId], _, onCleanup) => {
    if (!isOpen) return;
    activeScope.value = pluginId || (nextMode === "online" && allowOnline) ? "online" : "local";
    if (!pluginId) return;
    let active = true;
    onCleanup(() => {
      active = false;
    });
    pluginLoading.value = true;
    void accounts
      .ensurePlaylists(pluginId, true)
      .catch(() => {
        if (active) toast.error(t("liked.toast.failed"));
      })
      .finally(() => {
        if (active) pluginLoading.value = false;
      });
  },
  { immediate: true },
);

const scopeTabs = computed(() => [
  { key: "local", label: t("collection.localPlaylist") },
  {
    key: "online",
    label: pluginTarget.value?.name ?? t("collection.onlinePlaylist"),
  },
]);

/** 列表项的统一形状 */
interface PickerEntry {
  id: string;
  name: string;
  cover?: string;
  trackCount: number;
}

/** 当前 scope 下的歌单 */
const entries = computed<PickerEntry[]>(() => {
  if (activeScope.value === "local") {
    return playlistStore.localPlaylists.map((pl) => ({
      id: pl.id,
      name: pl.title,
      cover: pl.cover,
      trackCount: pl.trackCount ?? 0,
    }));
  }
  if (pluginTarget.value) {
    if (pluginLoading.value) return [];
    const { pluginId } = pluginTarget.value;
    return (accounts.playlists[pluginId] ?? [])
      .filter((item) =>
        pluginId === QQ_PLUGIN_ID ? item.id.startsWith("own:") : item.writable === true,
      )
      .map((item) => ({ ...item, trackCount: item.trackCount ?? 0 }));
  }
  // 跳过"我喜欢"，红心按钮负责那条路径
  return userStore.createdPlaylists
    .filter(
      (pl): pl is typeof pl & { id: string } => !!pl.id && pl.id !== userStore.likedPlaylistId,
    )
    .map((pl) => ({
      id: pl.id,
      name: pl.name,
      cover: pl.cover,
      trackCount: pl.trackCount ?? 0,
    }));
});

const createDialogOpen = ref(false);
const submitting = ref(false);

/**
 * 分类型添加歌曲
 * @param playlistId - 歌单 ID
 */
const handlePick = async (playlistId: string): Promise<void> => {
  if (submitting.value) return;
  submitting.value = true;
  try {
    let count = 0;
    if (activeScope.value === "local") {
      count = await playlistStore.addTracks(playlistId, props.tracks);
    } else if (pluginTarget.value) {
      const { pluginId, source, userId } = pluginTarget.value;
      const isQQ = pluginId === QQ_PLUGIN_ID;
      const ids = [
        ...new Set(
          props.tracks.map((track) =>
            isQQ ? String(qqSongId(track)) : track.plugin!.musicInfo.id,
          ),
        ),
      ];
      for (let offset = 0; offset < ids.length; offset += 100) {
        const songIds = ids.slice(offset, offset + 100);
        const changed = isQQ
          ? await window.api.plugins.writeQQPlaylist({
              userId,
              playlistId,
              songIds: songIds.map(Number),
            })
          : await window.api.plugins.libraryAddTracks({
              pluginId,
              source,
              userId,
              playlistId,
              songIds,
            });
        if (pluginTarget.value?.pluginId !== pluginId || pluginTarget.value.userId !== userId)
          return;
        if (changed) count += songIds.length;
      }
      void accounts
        .ensurePlaylists(pluginId, true)
        .catch((err) => console.warn("[playlist] 刷新歌单失败", err));
    } else {
      const ids = props.tracks.map((track) => track.id);
      count = await userStore.addTracksToPlaylist(playlistId, ids);
    }
    if (count > 0) {
      toast.success(t("collection.tracksAdded", { count }));
    } else {
      // 全部重复
      toast.warning(t("collection.alreadyInPlaylist"));
    }
    emit("update:open", false);
  } catch (err) {
    const message = err instanceof Error && err.message ? err.message : t("liked.toast.failed");
    toast.error(message);
  } finally {
    submitting.value = false;
  }
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('collection.addTo', { type: t('collection.playlist') })"
    width="420px"
    @update:open="(v) => emit('update:open', v)"
  >
    <div v-if="canSwitchOnline" class="mb-3">
      <STabs v-model="activeScope" :tabs="scopeTabs" type="segment" round />
    </div>
    <div class="max-h-96 overflow-y-auto flex flex-col">
      <div
        v-if="pluginTarget && activeScope === 'online' && (pluginLoading || !entries.length)"
        class="py-6 text-center text-sm text-on-surface-variant"
      >
        {{
          pluginLoading
            ? t("common.loading")
            : t("collection.noCreatedPlaylist", { platform: pluginTarget.name })
        }}
      </div>
      <!-- 新建 -->
      <div
        v-if="!pluginTarget || activeScope === 'local'"
        class="flex items-center gap-3 p-2 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors"
        @click="createDialogOpen = true"
      >
        <div
          class="size-12 rounded-md shrink-0 flex items-center justify-center bg-primary/10 text-primary"
        >
          <IconLucidePlus class="size-5" />
        </div>
        <span class="text-sm text-on-surface">
          {{ t("collection.create", { type: t("collection.playlist") }) }}
        </span>
      </div>
      <!-- 歌单项 -->
      <div
        v-for="entry in entries"
        :key="entry.id"
        class="flex items-center gap-3 p-2 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors"
        :class="submitting ? 'pointer-events-none opacity-50' : ''"
        @click="handlePick(entry.id)"
      >
        <SImg :src="entry.cover" :alt="entry.name" class="size-12 rounded-md shrink-0" />
        <div class="flex-1 min-w-0 flex flex-col gap-0.5">
          <span class="text-sm text-on-surface truncate">{{ entry.name }}</span>
          <span class="text-xs text-on-surface-variant/60 tabular-nums">
            {{ t("common.totalSongs", { count: entry.trackCount }) }}
          </span>
        </div>
      </div>
    </div>
    <template #footer="{ close }">
      <SButton variant="tertiary" @click="close">{{ t("common.cancel") }}</SButton>
    </template>
  </SDialog>
  <PlaylistCreateDialog v-model:open="createDialogOpen" :mode="activeScope" />
</template>
