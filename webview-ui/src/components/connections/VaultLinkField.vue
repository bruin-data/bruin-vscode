<template>
  <div id="connection-vault-link-field" class="text-sm">
    <div v-if="modelValue && !editing" id="connection-vault-link" class="flex items-center gap-2">
      <span class="rounded border border-commandCenter-border px-1 text-xs text-descriptionFg">1Password</span>
      <span class="font-mono text-editor-fg truncate">{{ modelValue }}</span>
      <span class="codicon codicon-info text-descriptionFg cursor-help" :title="help" :aria-label="help"></span>
      <button
        type="button"
        id="vault-link-change"
        class="text-descriptionFg hover:text-editor-fg p-0.5"
        title="Change the 1Password item"
        aria-label="Change the 1Password item"
        @click="startEditing"
      >
        <span class="codicon codicon-edit text-xs"></span>
      </button>
      <button
        type="button"
        id="vault-link-remove"
        class="text-descriptionFg hover:text-editorError-foreground p-0.5"
        title="Stop reading settings from 1Password"
        aria-label="Stop reading settings from 1Password"
        @click="emit('update:modelValue', '')"
      >
        <span class="codicon codicon-close text-xs"></span>
      </button>
    </div>

    <button
      v-else-if="!editing"
      type="button"
      id="vault-link-add"
      class="flex items-center gap-1.5 text-descriptionFg hover:text-editor-fg"
      @click="startEditing"
    >
      <span class="codicon codicon-lock text-xs"></span>
      <span>Read settings from a 1Password item</span>
    </button>

    <div v-else id="vault-link-editor" class="rounded border border-commandCenter-border p-3 space-y-3">
      <p class="text-xs text-descriptionFg">{{ help }}</p>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label for="vault-link-vault" class="block text-xs font-medium text-editor-fg mb-1">Vault</label>
          <p v-if="loadingVaults" class="text-xs text-descriptionFg">
            Loading vaults… 1Password may ask you to approve access.
          </p>
          <select
            v-else-if="vaults.length"
            id="vault-link-vault"
            :value="vault"
            :disabled="creatingVault"
            @change="onVaultChange"
            class="block bg-input-background w-full rounded-md border-0 py-1.5 px-2 text-input-foreground shadow-sm ring-1 ring-inset ring-editor-border focus:ring-2 focus:ring-inset focus:ring-accent sm:text-sm"
          >
            <option value="" disabled>Select a vault</option>
            <option v-for="option in vaults" :key="option.uri" :value="option.uri">{{ option.name }}</option>
            <option :value="NEW_VAULT">+ New vault…</option>
          </select>
          <p v-else-if="!errorMessage" class="text-xs text-descriptionFg">
            1Password returned no vaults you can use.
            <button v-if="!creatingVault" type="button" class="underline hover:text-editor-fg" @click="creatingVault = true">
              Create one
            </button>
          </p>
          <NewVaultForm
            v-if="creatingVault"
            :existing="vaults.map((option) => option.name)"
            @created="useNewVault"
            @cancel="creatingVault = false"
            @busy="vaultBeingCreated = $event"
          />
          <p v-if="newVaultUri && vault === newVaultUri" class="mt-1 text-xs text-descriptionFg">{{ NEW_VAULT_NOTE }}</p>
        </div>
        <div>
          <label for="vault-link-item" class="block text-xs font-medium text-editor-fg mb-1">Item</label>
          <input
            id="vault-link-item"
            v-model="item"
            type="text"
            placeholder="Its name as shown in 1Password"
            class="block bg-input-background w-full rounded-md border-0 py-1.5 px-2 text-input-foreground shadow-sm ring-1 ring-inset ring-editor-border placeholder:text-inputPlaceholderForeground focus:ring-2 focus:ring-inset focus:ring-accent sm:text-sm"
            @keydown.enter.prevent="apply"
          />
        </div>
      </div>
      <p v-if="errorMessage" id="vault-link-error" class="text-xs text-errorForeground">{{ errorMessage }}</p>
      <p v-else-if="itemError" class="text-xs text-errorForeground">{{ itemError }}</p>
      <p v-else-if="link" class="text-xs text-descriptionFg">
        Link: <span class="font-mono text-editor-fg">{{ link }}</span>
      </p>
      <div class="flex justify-end gap-2">
        <vscode-button id="vault-link-cancel" appearance="secondary" :disabled="vaultBeingCreated" @click="closeEditor">
          Cancel
        </vscode-button>
        <vscode-button id="vault-link-apply" :disabled="!canApply || vaultBeingCreated" @click="apply">
          Use this item
        </vscode-button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { v4 as uuidv4 } from "uuid";
import { vscode } from "@/utilities/vscode";
import NewVaultForm, { NEW_VAULT, NEW_VAULT_NOTE } from "./NewVaultForm.vue";

const props = defineProps({
  modelValue: { type: String, default: "" },
  environment: { type: String, default: "" },
  name: { type: String, default: "" },
});
const emit = defineEmits(["update:modelValue"]);

const help = "Settings left empty are read from this 1Password item. A setting filled in here must not also be in the item.";

const editing = ref(false);
const loadingVaults = ref(false);
const vaults = ref([]);
const vault = ref("");
const item = ref("");
const errorMessage = ref("");
let vaultsRequest = "";

// The link names the item after the vault, and op reads a leading "-" as a flag.
const itemError = computed(() => {
  const name = item.value.trim();
  if (name.includes("/")) return "An item name can't contain \"/\"; use the item's ID instead.";
  if (name.startsWith("-")) return "An item name can't start with \"-\"; use the item's ID instead.";
  return "";
});
const link = computed(() => (vault.value && item.value.trim() ? `${vault.value}/${item.value.trim()}` : ""));
const canApply = computed(() => !!link.value && !itemError.value && !errorMessage.value);

// splitLink turns the current link into its vault and item, so changing it starts from them.
const splitLink = (value) => {
  const match = /^(op:\/\/[^/]+)\/(.+)$/.exec(value || "");
  return match ? { vault: match[1], item: match[2] } : { vault: "", item: "" };
};

const startEditing = () => {
  const current = splitLink(props.modelValue);
  vault.value = current.vault;
  item.value = current.item;
  errorMessage.value = "";
  editing.value = true;
  if (vaults.value.length === 0) {
    loadingVaults.value = true;
    vaultsRequest = uuidv4();
    vscode.postMessage({
      command: "bruin.moveToVault",
      payload: { step: "vaults", requestId: vaultsRequest, environment: props.environment, name: props.name, vault: "" },
    });
  }
};

const creatingVault = ref(false);
const newVaultUri = ref("");
// While a vault is being created the editor stays open, so its reply reaches the list and the new vault shows.
const vaultBeingCreated = ref(false);

// "+ New vault…" opens the form to create one instead of selecting it.
const onVaultChange = (event) => {
  if (event.target.value === NEW_VAULT) {
    event.target.value = vault.value;
    creatingVault.value = true;
    return;
  }
  vault.value = event.target.value;
};

const useNewVault = (created) => {
  vaults.value = [...vaults.value, created].sort((a, b) => a.name.localeCompare(b.name));
  newVaultUri.value = created.uri;
  creatingVault.value = false;
  vault.value = created.uri;
};

// While a vault is being created the editor stays open, whichever way it is asked to close, so the reply isn't lost.
const closeEditor = () => {
  if (!vaultBeingCreated.value) {
    editing.value = false;
  }
};

const apply = () => {
  if (!canApply.value || vaultBeingCreated.value) return;
  emit("update:modelValue", link.value);
  editing.value = false;
};

const handleMessage = (event) => {
  const reply = event.data?.payload;
  if (event.data?.command !== "vault-move-message" || !reply || reply.requestId !== vaultsRequest) {
    return;
  }
  loadingVaults.value = false;
  if (reply.status !== "success") {
    errorMessage.value = reply.message;
    return;
  }
  vaults.value = Array.isArray(reply.data) ? reply.data : [];
  // Keep the current vault when the link names it by ID or by a name the list doesn't show.
  if (vault.value && !vaults.value.some((option) => option.uri === vault.value)) {
    vaults.value = [...vaults.value, { name: vault.value.replace(/^op:\/\//, ""), uri: vault.value }];
  }
  if (!vault.value && vaults.value.length === 1) {
    vault.value = vaults.value[0].uri;
  }
};

onMounted(() => window.addEventListener("message", handleMessage));
onUnmounted(() => window.removeEventListener("message", handleMessage));
</script>
