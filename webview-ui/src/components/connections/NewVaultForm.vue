<template>
  <div id="new-vault-form" class="mt-2 space-y-2">
    <div class="flex items-center gap-2">
      <input
        id="new-vault-name"
        v-model="name"
        type="text"
        placeholder="New vault name"
        :disabled="creating"
        class="block flex-1 bg-input-background rounded-md border-0 py-1.5 px-2 text-input-foreground shadow-sm ring-1 ring-inset ring-editor-border placeholder:text-inputPlaceholderForeground focus:ring-2 focus:ring-inset focus:ring-accent sm:text-sm"
        @keydown.enter.prevent="create"
      />
      <vscode-button appearance="secondary" :disabled="creating" @click="emit('cancel')">Cancel</vscode-button>
      <vscode-button id="new-vault-create" :disabled="!canCreate" @click="create">Create</vscode-button>
    </div>
    <p v-if="creating" class="text-xs text-descriptionFg">Creating… 1Password may ask you to approve access.</p>
    <p v-else-if="nameError" class="text-xs text-errorForeground">{{ nameError }}</p>
    <p v-if="errorMessage" id="new-vault-error" class="text-xs text-errorForeground">{{ errorMessage }}</p>
  </div>
</template>

<script>
export const NEW_VAULT = "__new_vault__";
export const NEW_VAULT_NOTE = "Only you can open this vault for now. Share it with your team in 1Password.";
</script>

<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { v4 as uuidv4 } from "uuid";
import { vscode } from "@/utilities/vscode";

const props = defineProps({
  // Names of the vaults already listed; links name the vault, so a second one with the same name would be ambiguous.
  existing: { type: Array, default: () => [] },
  project: { type: String, default: "" },
});
const emit = defineEmits(["created", "cancel", "busy"]);

const name = ref("");
const creating = ref(false);
const errorMessage = ref("");
let request = "";

const nameError = computed(() => {
  const value = name.value.trim();
  if (value.includes("/") || value.startsWith("-")) return "A vault name can't contain \"/\" or start with \"-\".";
  if (props.existing.some((other) => other.toLowerCase() === value.toLowerCase())) {
    return `A vault called "${value}" already exists.`;
  }
  return "";
});
const canCreate = computed(() => !!name.value.trim() && !nameError.value && !creating.value);

const create = () => {
  if (!canCreate.value) return;
  errorMessage.value = "";
  creating.value = true;
  emit("busy", true);
  request = uuidv4();
  vscode.postMessage({
    command: "bruin.createVault",
    payload: { requestId: request, name: name.value.trim(), project: props.project },
  });
};

const handleMessage = (event) => {
  const reply = event.data?.payload;
  if (event.data?.command !== "vault-created-message" || !reply || reply.requestId !== request) {
    return;
  }
  creating.value = false;
  emit("busy", false);
  if (reply.status === "success" && reply.data?.uri) {
    emit("created", reply.data);
  } else {
    errorMessage.value = reply.message || "The vault could not be created.";
  }
};

onMounted(() => window.addEventListener("message", handleMessage));
onUnmounted(() => window.removeEventListener("message", handleMessage));
</script>
