<template>
  <div id="move-to-vault-dialog" class="fixed inset-0 flex items-center justify-center bg-editor-bg bg-opacity-75">
    <div class="bg-editorWidget-bg rounded-lg p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto">
      <h3 class="text-lg font-medium text-editor-fg">Move to 1Password</h3>
      <p class="mt-1 text-sm text-descriptionFg">
        Creates a 1Password item with the settings of
        <span class="font-mono text-editor-fg">{{ connection.name }}</span> ({{ connection.environment }}) and links
        the connection to it.
      </p>

      <div v-if="moved" id="vault-move-done" class="mt-4 text-sm text-editor-fg">
        <p class="flex items-center gap-1.5 font-medium">
          <span class="codicon codicon-pass-filled text-status-success-fg"></span>Moved to 1Password
        </p>
        <dl class="mt-3 grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5">
          <dt class="text-descriptionFg">Link</dt>
          <dd class="font-mono truncate" :title="moved.bruin_external_vault">{{ moved.bruin_external_vault }}</dd>
          <template v-if="moved.attached?.length">
            <dt class="text-descriptionFg">Attached</dt>
            <dd class="font-mono truncate">
              <span v-for="(file, i) in moved.attached" :key="file" :title="file"
                >{{ fileName(file) }}<span v-if="i < moved.attached.length - 1">, </span></span
              >
            </dd>
          </template>
        </dl>
        <p v-if="moved.attached?.length" class="mt-3 text-xs text-descriptionFg">
          The connection no longer reads the local {{ moved.attached.length === 1 ? "file" : "files" }}. Delete
          {{ moved.attached.length === 1 ? "it" : "them" }} only if nothing else uses
          {{ moved.attached.length === 1 ? "it" : "them" }}.
        </p>
        <p v-for="warning in moved.warnings || []" :key="warning" class="mt-2 text-xs text-notificationsWarningIcon-fg">
          {{ warning }}
        </p>
      </div>

      <template v-else>
        <div class="mt-4">
          <label for="vault-select" class="block text-sm font-medium text-editor-fg mb-1">Vault</label>
          <p v-if="loadingVaults" id="vault-loading" class="text-sm text-descriptionFg">
            Loading vaults… 1Password may ask you to approve access.
          </p>
          <select
            v-else-if="vaults.length"
            id="vault-select"
            v-model="selectedVault"
            :disabled="moving"
            @change="planMove"
            class="block bg-input-background w-full rounded-md border-0 py-1.5 px-2 text-input-foreground shadow-sm ring-1 ring-inset ring-editor-border focus:ring-2 focus:ring-inset focus:ring-accent sm:text-sm"
          >
            <option value="" disabled>Select a vault</option>
            <option v-for="vault in vaults" :key="vault.uri" :value="vault.uri">{{ vault.name }}</option>
          </select>
          <p v-else-if="!errorMessage" class="text-sm text-descriptionFg">1Password returned no vaults you can use.</p>
        </div>

        <p v-if="planning" class="mt-4 text-sm text-descriptionFg">Checking what moves…</p>

        <div v-if="plan" id="vault-move-plan" class="mt-4 text-sm text-editor-fg space-y-3">
          <p>
            Item: <span class="font-mono">{{ plan.bruin_external_vault }}</span>
          </p>
          <div v-if="plan.moves.length">
            <h4 class="font-medium">Moves to the item</h4>
            <ul class="mt-1 space-y-0.5">
              <li v-for="setting in plan.moves" :key="setting.name" class="text-descriptionFg">
                <span class="font-mono text-editor-fg">{{ setting.name }}</span>
                <span v-if="setting.secret" class="codicon codicon-lock text-xs ml-1" title="Secret"></span>
                <span v-if="setting.file"> — attaches <span class="font-mono">{{ setting.file }}</span></span>
              </li>
            </ul>
          </div>
          <p v-else>Nothing here can move to 1Password.</p>
          <div v-if="plan.stays.length">
            <h4 class="font-medium">Stays in .bruin.yml</h4>
            <ul class="mt-1 space-y-0.5">
              <li v-for="setting in plan.stays" :key="setting.name" class="text-descriptionFg">
                <span class="font-mono text-editor-fg">{{ setting.name }}</span>: {{ setting.reason }}
              </li>
            </ul>
          </div>
          <p v-for="warning in plan.warnings || []" :key="warning" class="text-notificationsWarningIcon-fg">
            {{ warning }}
          </p>
        </div>

        <p v-if="moving" class="mt-4 text-sm text-descriptionFg">
          Moving… 1Password may ask you to approve access.
        </p>
      </template>

      <p v-if="errorMessage" id="vault-move-error" class="mt-4 text-sm text-errorForeground">{{ errorMessage }}</p>

      <div class="mt-6 flex justify-end gap-2">
        <vscode-button appearance="secondary" :disabled="moving" @click="$emit('close')">
          {{ moved ? "Close" : "Cancel" }}
        </vscode-button>
        <vscode-button v-if="!moved" id="vault-move-confirm" :disabled="!canMove" @click="move">Move</vscode-button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { vscode } from "@/utilities/vscode";

const props = defineProps({
  connection: { type: Object, required: true },
});
defineEmits(["close"]);

const vaults = ref([]);
const loadingVaults = ref(true);
const selectedVault = ref("");
const plan = ref(null);
const planning = ref(false);
const moving = ref(false);
const moved = ref(null);
const errorMessage = ref("");

const fileName = (path) => path.split(/[\\/]/).pop();

const canMove = computed(() => !!plan.value?.moves?.length && !planning.value && !moving.value);

const send = (step, vault = "") =>
  vscode.postMessage({
    command: "bruin.moveToVault",
    payload: { step, environment: props.connection.environment, name: props.connection.name, vault },
  });

const planMove = () => {
  plan.value = null;
  errorMessage.value = "";
  planning.value = true;
  send("plan", selectedVault.value);
};

const move = () => {
  errorMessage.value = "";
  moving.value = true;
  send("move", selectedVault.value);
};

const handleReply = (reply) => {
  const forThisConnection = reply.environment === props.connection.environment && reply.name === props.connection.name;
  // A plan for a vault that is no longer selected is stale.
  if (!forThisConnection || (reply.step !== "vaults" && reply.vault !== selectedVault.value)) {
    return;
  }
  const succeeded = reply.status === "success";
  if (!succeeded) {
    errorMessage.value = reply.message;
  }
  switch (reply.step) {
    case "vaults":
      loadingVaults.value = false;
      vaults.value = succeeded && Array.isArray(reply.data) ? reply.data : [];
      if (vaults.value.length === 1) {
        selectedVault.value = vaults.value[0].uri;
        planMove();
      }
      break;
    case "plan":
      planning.value = false;
      plan.value = succeeded ? reply.data : null;
      break;
    case "move":
      moving.value = false;
      moved.value = succeeded ? reply.data : null;
      break;
  }
};

const handleMessage = (event) => {
  if (event.data?.command === "vault-move-message") {
    handleReply(event.data.payload);
  }
};

onMounted(() => {
  window.addEventListener("message", handleMessage);
  send("vaults");
});

onUnmounted(() => {
  window.removeEventListener("message", handleMessage);
});
</script>

<style scoped>
#move-to-vault-dialog {
  z-index: 1000;
}
</style>
