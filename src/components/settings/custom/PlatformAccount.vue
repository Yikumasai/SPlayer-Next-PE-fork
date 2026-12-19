<script setup lang="ts">
import { usePluginAccountStore } from "@/stores/pluginAccount";
import { toast } from "@/composables/useToast";
import { pluginQrAdapter } from "@/apis/login/platform";
import { REPO_NAME } from "@/utils/config";

import type { DropdownMenuItem } from "@/components/ui/SDropdownMenu.vue";

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const accounts = usePluginAccountStore();

const props = defineProps<{ platform: "qqmusic" | "kugou" }>();
const account = computed(() =>
  accounts.accounts.find((item) => item.builtinPlatform === props.platform),
);
const platformName = computed(() => account.value?.name ?? "");
const profile = computed(() => account.value && accounts.profiles[account.value.pluginId]);
const confirmOpen = ref(false);
const cookieModalOpen = ref(false);
const qrModalOpen = ref(false);
const cookieSubmitting = ref(false);
const manualCookie = ref("");
const selectedQrKey = ref<string>("");

const qrDropdownItems = computed<DropdownMenuItem[]>(() => [
  { key: "qq", label: t("settings.platformLogin.loginQrQQ") },
  { key: "wx", label: t("settings.platformLogin.loginQrWX") },
]);

const activeQrAdapter = computed(
  () =>
    account.value &&
    pluginQrAdapter(account.value.pluginId, selectedQrKey.value === "wx" ? "wx" : undefined),
);
const currentQrTitle = computed(
  () => qrDropdownItems.value.find((item) => item.key === selectedQrKey.value)?.label,
);

/**
 * 按所选登录方式打开扫码窗口
 * @param key - 登录方式标识
 */
const handleQrOptionSelect = (key: string): void => {
  selectedQrKey.value = key;
  qrModalOpen.value = true;
};

watch(cookieModalOpen, (val) => {
  if (!val) {
    manualCookie.value = "";
    cookieSubmitting.value = false;
  }
});

/** 退出平台插件并清空账号曲库 */
const handleDisconnect = async (): Promise<void> => {
  confirmOpen.value = false;
  if (!account.value) return;
  await accounts.logout(account.value.pluginId);
  toast.success(t("settings.platformLogin.toast.logoutDone", { name: platformName.value }));
};

/** 将手动凭据交给宿主保存，并通过插件校验登录状态 */
const handleManualCookieSubmit = async (): Promise<void> => {
  const cookieStr = manualCookie.value.trim();
  if (!account.value || !cookieStr || cookieSubmitting.value) return;

  cookieSubmitting.value = true;
  try {
    const { ok } = await window.api.apis.setCookie(props.platform, cookieStr);
    if (!ok) {
      toast.error(t("settings.platformLogin.toast.cookieInvalid"));
      return;
    }

    const latest = await accounts.refreshProfile(account.value.pluginId);
    if (latest) {
      cookieModalOpen.value = false;
      manualCookie.value = "";
      toast.success(t("settings.platformLogin.toast.cookieSuccess", { name: platformName.value }));
    } else {
      await accounts.logout(account.value.pluginId);
      toast.error(t("settings.platformLogin.toast.cookieInvalid"));
    }
  } catch (err) {
    toast.error(t("settings.platformLogin.toast.cookieInvalid"));
    console.error(err);
  } finally {
    cookieSubmitting.value = false;
  }
};

/**
 * 二维码登录成功回调
 */
const handleQrSuccess = async (): Promise<void> => {
  if (!account.value) return;
  await accounts.refreshProfile(account.value.pluginId).catch(() => null);
  if (!profile.value) {
    toast.error(t("settings.platformLogin.toast.loginFailed", { name: platformName.value }));
    return;
  }
  qrModalOpen.value = false;
  toast.success(
    t("settings.platformLogin.toast.loginSuccess", {
      name: platformName.value,
      user: profile.value.nickname,
    }),
  );
};
</script>

<template>
  <div class="flex flex-col gap-3">
    <div
      class="flex items-center justify-between gap-4 rounded-xl bg-surface-panel border border-solid border-outline-variant/15 px-4 py-3.5"
    >
      <div class="flex items-center gap-3 min-w-0 flex-1">
        <span
          v-if="profile?.avatarUrl"
          class="size-10 rounded-full overflow-hidden bg-on-surface/10 flex items-center justify-center shrink-0 border border-solid border-outline-variant/20"
        >
          <img
            :src="profile.avatarUrl"
            alt="avatar"
            class="size-full object-cover"
            referrerpolicy="no-referrer"
          />
        </span>
        <div
          v-else
          class="size-10 rounded-xl bg-on-surface/6 flex items-center justify-center text-on-surface-variant shrink-0"
        >
          <IconLucideMusic class="size-5" />
        </div>
        <div class="min-w-0">
          <div class="flex items-center gap-2 text-base">
            <STag size="small">{{ platformName }}</STag>
            <span class="truncate">
              {{
                profile
                  ? profile.nickname
                  : t("settings.platformLogin.title", { name: platformName })
              }}
            </span>
            <STag v-if="profile?.isVip" size="small" round>VIP</STag>
          </div>
          <div class="text-sm text-on-surface-variant/70 mt-0.5 truncate">
            {{
              profile
                ? `${account?.userIdLabel}: ${profile.userId}`
                : t("settings.platformLogin.desc")
            }}
          </div>
        </div>
      </div>

      <div class="shrink-0 flex items-center gap-2">
        <template v-if="profile">
          <SButton variant="secondary" size="small" type="error" @click="confirmOpen = true">
            <template #icon>
              <IconLucideUnplug class="size-4" />
            </template>
            {{ t("settings.platformLogin.logout") }}
          </SButton>
        </template>
        <template v-else>
          <SButton variant="secondary" size="small" @click="cookieModalOpen = true">
            <template #icon>
              <IconLucideKey class="size-3.5" />
            </template>
            {{ t("settings.platformLogin.manualCookie") }}
          </SButton>

          <!-- 多扫码方式下拉菜单 -->
          <SDropdownMenu
            v-if="platform === 'qqmusic'"
            :items="qrDropdownItems"
            @select="handleQrOptionSelect"
          >
            <template #trigger>
              <SButton variant="secondary" size="small" type="primary">
                <template #icon><IconLucideQrCode class="size-4" /></template>
                {{ t("settings.platformLogin.loginQr") }}
                <template #extra>
                  <IconLucideChevronDown class="size-3.5 ml-0.5 opacity-70" />
                </template>
              </SButton>
            </template>
          </SDropdownMenu>

          <!-- 单扫码方式按钮 -->
          <SButton
            v-else
            variant="secondary"
            size="small"
            type="primary"
            @click="qrModalOpen = true"
          >
            <template #icon><IconLucideQrCode class="size-4" /></template>
            {{ t("settings.platformLogin.loginQr") }}
          </SButton>
        </template>
      </div>
    </div>

    <!-- 退出确认弹窗 -->
    <SDialog
      v-model:open="confirmOpen"
      :title="t('settings.platformLogin.logoutTitle', { name: platformName })"
      width="400px"
    >
      <p class="text-sm text-on-surface-variant">
        {{
          t("settings.platformLogin.logoutConfirm", {
            name: platformName,
            user: profile?.nickname || "",
          })
        }}
      </p>
      <template #footer="{ close }">
        <SButton variant="tertiary" @click="close">{{ t("common.cancel") }}</SButton>
        <SButton variant="secondary" type="error" @click="handleDisconnect">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>

    <!-- 二维码登录弹窗 -->
    <SDialog v-if="activeQrAdapter" v-model:open="qrModalOpen" :closable="false" width="380px">
      <div class="flex flex-col items-center gap-4 py-3">
        <div class="flex flex-col items-center gap-2">
          <SLogo :size="48" />
          <div class="text-xl font-semibold text-on-surface">{{ REPO_NAME }}</div>
          <div v-if="currentQrTitle" class="text-xs text-on-surface-variant font-medium">
            {{ currentQrTitle }}
          </div>
        </div>
        <QrLoginPanel
          :key="selectedQrKey"
          class="mt-2"
          :active="qrModalOpen"
          :adapter="activeQrAdapter"
          @success="handleQrSuccess"
        />
      </div>
      <template #footer="{ close }">
        <SButton variant="tertiary" class="mx-auto" @click="close">
          <template #icon><IconLucideX /></template>
          {{ t("common.cancel") }}
        </SButton>
      </template>
    </SDialog>

    <!-- 手动输入 Cookie -->
    <SDialog
      v-model:open="cookieModalOpen"
      :title="t('settings.platformLogin.cookieTitle', { name: platformName })"
      width="450px"
    >
      <div class="flex flex-col gap-3 py-1">
        <SInput
          v-model="manualCookie"
          type="textarea"
          :rows="4"
          clearable
          :disabled="cookieSubmitting"
          :placeholder="t('settings.platformLogin.cookiePlaceholder')"
        />
      </div>
      <template #footer="{ close }">
        <SButton variant="tertiary" :disabled="cookieSubmitting" @click="close">
          {{ t("common.cancel") }}
        </SButton>
        <SButton type="primary" :loading="cookieSubmitting" @click="handleManualCookieSubmit">
          {{ t("common.confirm") }}
        </SButton>
      </template>
    </SDialog>
  </div>
</template>
