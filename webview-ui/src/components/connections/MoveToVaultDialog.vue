<template>
  <div id="move-to-vault-dialog" class="fixed inset-0 flex items-center justify-center bg-editor-bg bg-opacity-75">
    <div
      ref="dialogRef"
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-to-vault-title"
      tabindex="-1"
      class="bg-editorWidget-bg rounded-lg p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto focus:outline-none"
      @keydown="handleKeydown"
    >
      <h3 id="move-to-vault-title" class="text-lg font-medium text-editor-fg">Move to 1Password</h3>
      <p class="mt-1 text-sm text-descriptionFg">
        <template v-if="single">
          Creates a 1Password item with the settings of
          <span class="font-mono text-editor-fg">{{ connections[0].name }}</span> ({{ environment }}) and links the
          connection to it.
        </template>
        <template v-else>
          Creates a 1Password item for each selected connection of
          <span class="font-mono text-editor-fg">{{ environment }}</span> and links the connection to it.
        </template>
      </p>

      <div v-if="done" id="vault-move-done" class="mt-4 text-sm text-editor-fg">
        <p class="flex items-center gap-1.5 font-medium">
          <span class="codicon codicon-pass-filled text-status-success-fg"></span>{{ doneTitle }}
        </p>
        <div v-for="name in attempted" :key="name" class="mt-3">
          <dl v-if="rows[name].moved" class="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5">
            <template v-if="!single">
              <dt class="text-descriptionFg">Connection</dt>
              <dd class="font-mono truncate">{{ name }}</dd>
            </template>
            <dt class="text-descriptionFg">Link</dt>
            <dd class="font-mono truncate" :title="rows[name].moved.bruin_external_vault">
              {{ rows[name].moved.bruin_external_vault }}
            </dd>
            <template v-if="rows[name].moved.attached?.length">
              <dt class="text-descriptionFg">Attached</dt>
              <dd class="font-mono truncate">
                <span v-for="(file, i) in rows[name].moved.attached" :key="file" :title="file"
                  >{{ fileName(file) }}<span v-if="i < rows[name].moved.attached.length - 1">, </span></span
                >
              </dd>
            </template>
          </dl>
          <p v-else class="text-errorForeground">
            <span class="codicon codicon-error text-xs mr-1"></span><span class="font-mono">{{ name }}</span>:
            {{ rows[name].moveError }}
          </p>
          <p
            v-for="warning in rows[name].moved?.warnings || []"
            :key="warning"
            class="mt-1 text-xs text-notificationsWarningIcon-fg"
          >
            {{ warning }}
          </p>
        </div>
        <p v-for="name in skipped" :key="name" class="mt-3 text-errorForeground">
          <span class="codicon codicon-error text-xs mr-1"></span><span class="font-mono">{{ name }}</span>:
          {{ rows[name].error || "nothing in it can move to 1Password" }}
        </p>
        <p v-if="attachedCount" class="mt-3 text-xs text-descriptionFg">
          Moved connections no longer read the local {{ attachedCount === 1 ? "file" : "files" }}. Delete
          {{ attachedCount === 1 ? "it" : "them" }} only if nothing else uses {{ attachedCount === 1 ? "it" : "them" }}.
        </p>
      </div>

      <template v-else>
        <div class="mt-4">
          <label for="vault-select" class="block text-sm font-medium text-editor-fg mb-1">Vault</label>
          <div v-if="loadingVaults" id="vault-loading">
            <p class="text-sm text-descriptionFg">Loading vaults… 1Password may ask you to approve access.</p>
            <p v-if="waitingLong" class="mt-1 text-xs text-notificationsWarningIcon-fg">{{ approvalHint }}</p>
          </div>
          <select
            v-else-if="vaults.length"
            id="vault-select"
            :value="selectedVault"
            :disabled="moving || creatingVault"
            @change="onVaultChange"
            class="block bg-input-background w-full rounded-md border-0 py-1.5 px-2 text-input-foreground shadow-sm ring-1 ring-inset ring-editor-border focus:ring-2 focus:ring-inset focus:ring-accent sm:text-sm"
          >
            <option value="" disabled>Select a vault</option>
            <option v-for="vault in vaults" :key="vault.uri" :value="vault.uri">{{ vault.name }}</option>
            <option :value="NEW_VAULT">+ New vault…</option>
          </select>
          <p v-else-if="!errorMessage" class="text-sm text-descriptionFg">
            1Password returned no vaults you can use.
            <button v-if="!creatingVault" type="button" class="underline hover:text-editor-fg" @click="creatingVault = true">
              Create one
            </button>
          </p>
          <NewVaultForm
            v-if="creatingVault"
            :existing="vaults.map((vault) => vault.name)"
            :project="project"
            @created="useNewVault"
            @cancel="creatingVault = false"
          />
          <p v-if="newVaultUri && selectedVault === newVaultUri" class="mt-1 text-xs text-descriptionFg">
            {{ NEW_VAULT_NOTE }}
          </p>
        </div>

        <div v-if="selectedVault" id="vault-move-plan" class="mt-4 text-sm text-editor-fg space-y-3">
          <div
            v-for="conn in connections"
            :key="conn.name"
            :class="single ? '' : 'border-b border-commandCenter-border pb-2 last:border-b-0'"
          >
            <div v-if="!single" class="flex items-center gap-1.5">
              <button
                type="button"
                :id="`move-details-${conn.name}`"
                class="text-descriptionFg hover:text-editor-fg p-0.5"
                :title="expanded.has(conn.name) ? 'Hide details' : 'Show details'"
                :aria-expanded="expanded.has(conn.name)"
                @click="toggleDetails(conn.name)"
              >
                <span
                  class="codicon text-xs"
                  :class="expanded.has(conn.name) ? 'codicon-chevron-down' : 'codicon-chevron-right'"
                ></span>
              </button>
              <vscode-checkbox
                :id="`move-select-${conn.name}`"
                :checked="selected.has(conn.name)"
                :disabled="moving"
                class="font-mono text-sm"
                @change="toggle(conn.name, $event)"
                >{{ conn.name }}</vscode-checkbox
              >
              <span class="ml-auto text-xs text-descriptionFg">{{ rowStatus(conn.name) }}</span>
            </div>
            <template v-if="selected.has(conn.name) && (single || expanded.has(conn.name) || rows[conn.name].error || rows[conn.name].moveError)">
              <p v-if="single && rows[conn.name].planning" class="text-descriptionFg">Checking what moves…</p>
              <p v-if="rows[conn.name].error" :class="['mt-2 text-errorForeground', single ? '' : 'ml-6']">
                {{ rows[conn.name].error }}
              </p>
              <p v-if="rows[conn.name].moveError" :class="['mt-2 text-errorForeground', single ? '' : 'ml-6']">
                {{ rows[conn.name].moveError }}
              </p>
              <div
                v-else-if="rows[conn.name].plan && (single || expanded.has(conn.name))"
                :class="['space-y-3', single ? '' : 'mt-2 ml-6']"
              >
                <p>
                  Item: <span class="font-mono">{{ rows[conn.name].plan.bruin_external_vault }}</span>
                </p>
                <div v-if="rows[conn.name].plan.moves.length">
                  <h4 class="font-medium">Moves to the item</h4>
                  <ul class="mt-1 space-y-0.5">
                    <li v-for="setting in rows[conn.name].plan.moves" :key="setting.name" class="text-descriptionFg">
                      <span class="font-mono text-editor-fg">{{ setting.name }}</span>
                      <span v-if="setting.secret" class="codicon codicon-lock text-xs ml-1" title="Secret"></span>
                      <span v-if="setting.file"> — attaches <span class="font-mono">{{ setting.file }}</span></span>
                    </li>
                  </ul>
                </div>
                <p v-else>Nothing here can move to 1Password.</p>
                <div v-if="rows[conn.name].plan.stays.length">
                  <h4 class="font-medium">Stays in .bruin.yml</h4>
                  <ul class="mt-1 space-y-0.5">
                    <li v-for="setting in rows[conn.name].plan.stays" :key="setting.name" class="text-descriptionFg">
                      <span class="font-mono text-editor-fg">{{ setting.name }}</span>: {{ setting.reason }}
                    </li>
                  </ul>
                </div>
                <p
                  v-for="warning in rows[conn.name].plan.warnings || []"
                  :key="warning"
                  class="text-notificationsWarningIcon-fg"
                >
                  {{ warning }}
                </p>
              </div>
            </template>
          </div>
        </div>

        <p v-if="moving" class="mt-4 text-sm text-descriptionFg">
          Moving… 1Password may ask you to approve access.
        </p>
        <p v-if="moving && waitingLong" class="mt-1 text-xs text-notificationsWarningIcon-fg">{{ approvalHint }}</p>
      </template>

      <p v-if="errorMessage" id="vault-move-error" class="mt-4 text-sm text-errorForeground">{{ errorMessage }}</p>

      <div class="mt-6 flex justify-end gap-2">
        <vscode-button appearance="secondary" :disabled="moving" @click="close">
          {{ done ? "Close" : "Cancel" }}
        </vscode-button>
        <vscode-button v-if="!done" id="vault-move-confirm" :disabled="!canMove" @click="move">
          {{ single ? "Move" : `Move ${ready.length}` }}
        </vscode-button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from "vue";
import { v4 as uuidv4 } from "uuid";
import { vscode } from "@/utilities/vscode";
import NewVaultForm, { NEW_VAULT, NEW_VAULT_NOTE } from "./NewVaultForm.vue";

const props = defineProps({
  // Connections of one environment that aren't linked yet.
  connections: { type: Array, required: true },
});
const emit = defineEmits(["close"]);

const environment = computed(() => props.connections[0]?.environment);
const single = computed(() => props.connections.length === 1);

const vaults = ref([]);
const loadingVaults = ref(true);
const selectedVault = ref("");
const selected = ref(new Set(props.connections.map((conn) => conn.name)));
const rows = reactive(
  Object.fromEntries(
    props.connections.map((conn) => [conn.name, { planning: false, plan: null, error: "", moved: null, moveError: "" }])
  )
);
const queue = ref([]);
const moving = ref(false);
const attempted = ref([]);
const errorMessage = ref("");
const dialogRef = ref(null);

// The project the vaults were listed for; planning and moving use it even if another project's file is opened meanwhile.
const project = ref("");
// Only the reply to the latest request of each step and connection counts, so an older plan never replaces a newer one.
const requests = {};
const latest = {};

const fileName = (path) => path.split(/[\\/]/).pop();

const ready = computed(() =>
  props.connections
    .map((conn) => conn.name)
    .filter((name) => selected.value.has(name) && rows[name].plan?.moves?.length && !rows[name].moved)
);
const planning = computed(() => [...selected.value].some((name) => rows[name].planning));
const canMove = computed(
  () => ready.value.length > 0 && !planning.value && !moving.value && !creatingVault.value
);
const movedCount = computed(() => attempted.value.filter((name) => rows[name].moved).length);
const done = computed(() => !moving.value && movedCount.value > 0);
// Checked connections that never got to move, because planning failed or nothing in them can move.
const skipped = computed(() =>
  props.connections
    .map((conn) => conn.name)
    .filter(
      (name) =>
        selected.value.has(name) &&
        !attempted.value.includes(name) &&
        (rows[name].error || (rows[name].plan && !rows[name].plan.moves.length))
    )
);
const doneTitle = computed(() =>
  single.value
    ? "Moved to 1Password"
    : `Moved ${movedCount.value} of ${attempted.value.length + skipped.value.length} connections to 1Password`
);
const attachedCount = computed(() =>
  attempted.value.reduce((count, name) => count + (rows[name].moved?.attached?.length ?? 0), 0)
);

const rowStatus = (name) => {
  const row = rows[name];
  if (!selected.value.has(name)) return "";
  if (row.planning) return "Checking…";
  if (queue.value.includes(name)) return "Waiting";
  if (row.moved) return "Moved";
  if (row.moveError || row.error) return "Failed";
  if (row.plan && !row.plan.moves.length) return "Nothing to move";
  if (row.plan) return `${row.plan.moves.length} moving, ${row.plan.stays.length} staying`;
  return "";
};

// 1Password answers in about a second once access is approved; a longer wait is usually its approval prompt.
const APPROVAL_HINT_DELAY_MS = 5000;
const approvalHint =
  "Still waiting for 1Password. Check for its approval prompt, which can open behind this window, and make sure the 1Password app is unlocked.";
const waitingLong = ref(false);
let waitTimer = null;

const watchForApproval = () => {
  clearTimeout(waitTimer);
  waitingLong.value = false;
  waitTimer = setTimeout(() => (waitingLong.value = true), APPROVAL_HINT_DELAY_MS);
};

const stopWatchingForApproval = () => {
  clearTimeout(waitTimer);
  waitingLong.value = false;
};

// Whether the CLI moves several connections in one run, so 1Password asks for approval once.
const moveManyAvailable = ref(false);

const send = (step, name = "", vault = "", names = undefined) => {
  if (step !== "plan") {
    watchForApproval();
  }
  const requestId = uuidv4();
  latest[`${step}:${name}`] = requestId;
  requests[requestId] = { step, name };
  vscode.postMessage({
    command: "bruin.moveToVault",
    payload: { step, requestId, environment: environment.value, name, names, vault, project: project.value },
  });
};

const planOne = (name) => {
  Object.assign(rows[name], { planning: true, plan: null, error: "", moveError: "" });
  send("plan", name, selectedVault.value);
};

const planSelected = () => {
  errorMessage.value = "";
  selected.value.forEach(planOne);
};

const creatingVault = ref(false);
const newVaultUri = ref("");

// "+ New vault…" opens the form to create one instead of selecting it.
const onVaultChange = (event) => {
  if (event.target.value === NEW_VAULT) {
    event.target.value = selectedVault.value;
    creatingVault.value = true;
    return;
  }
  selectedVault.value = event.target.value;
  planSelected();
};

const useNewVault = (vault) => {
  vaults.value = [...vaults.value, vault].sort((a, b) => a.name.localeCompare(b.name));
  newVaultUri.value = vault.uri;
  creatingVault.value = false;
  selectedVault.value = vault.uri;
  planSelected();
};

const expanded = ref(new Set());

const toggleDetails = (name) => {
  const next = new Set(expanded.value);
  if (!next.delete(name)) {
    next.add(name);
  }
  expanded.value = next;
};

// checkedEvent is the checkbox's change event; without one, the connection's selection is flipped.
const toggle = (name, checkedEvent) => {
  const next = new Set(selected.value);
  const checked = checkedEvent?.target ? Boolean(checkedEvent.target.checked) : !next.has(name);
  if (checked === next.has(name)) {
    return;
  }
  if (checked) {
    next.add(name);
  } else {
    next.delete(name);
  }
  selected.value = next;
  if (next.has(name) && selectedVault.value) {
    planOne(name);
  }
};

// Moves run one after another, because each one edits .bruin.yml.
const moveNext = () => {
  const name = queue.value.shift();
  if (!name) {
    moving.value = false;
    return;
  }
  attempted.value.push(name);
  send("move", name, batchVault);
};

// The vault a batch moves to, fixed when it starts, so choosing another vault meanwhile can't split the batch.
let batchVault = "";

const move = () => {
  errorMessage.value = "";
  batchVault = selectedVault.value;
  attempted.value = [];
  moving.value = true;
  if (moveManyAvailable.value && ready.value.length > 1) {
    attempted.value = [...ready.value];
    send("moveMany", "", batchVault, [...ready.value]);
    return;
  }
  queue.value = [...ready.value];
  moveNext();
};

const close = () => {
  if (!moving.value) {
    emit("close");
  }
};

const handleReply = (reply) => {
  const request = requests[reply.requestId];
  if (!request || latest[`${request.step}:${request.name}`] !== reply.requestId) {
    return;
  }
  if (request.step !== "plan") {
    stopWatchingForApproval();
  }
  const succeeded = reply.status === "success";
  const row = rows[request.name];
  switch (request.step) {
    case "vaults":
      loadingVaults.value = false;
      if (!succeeded) {
        errorMessage.value = reply.message;
      }
      project.value = reply.project || "";
      moveManyAvailable.value = succeeded && reply.moveMany === true;
      vaults.value = succeeded && Array.isArray(reply.data) ? reply.data : [];
      if (vaults.value.length === 1) {
        selectedVault.value = vaults.value[0].uri;
        planSelected();
      }
      break;
    case "plan":
      row.planning = false;
      row.plan = succeeded ? reply.data : null;
      row.error = succeeded ? "" : reply.message;
      break;
    case "move":
      row.moved = succeeded ? reply.data : null;
      row.moveError = succeeded ? "" : reply.message;
      moveNext();
      break;
    case "moveMany":
      applyMoveManyResult(succeeded ? reply.data : null, reply.message);
      moving.value = false;
      break;
  }
};

// applyMoveManyResult puts one run's moved, failed and skipped connections on their rows. Without a result, the
// whole run failed, so each connection gets its error.
const applyMoveManyResult = (result, message) => {
  for (const name of attempted.value) {
    rows[name].moved = null;
    rows[name].moveError = result ? "" : message || "The move failed.";
  }
  if (!result) {
    return;
  }
  for (const entry of result.moved || []) {
    if (rows[entry.name]) {
      rows[entry.name].moved = { status: "success", attached: [], warnings: [], ...entry };
    }
  }
  for (const entry of [...(result.failed || []), ...(result.skipped || [])]) {
    if (rows[entry.name]) {
      rows[entry.name].moveError = entry.error || "It wasn't moved.";
    }
  }
  for (const name of attempted.value) {
    if (!rows[name].moved && !rows[name].moveError) {
      rows[name].moveError = "It wasn't moved.";
    }
  }
};

const handleMessage = (event) => {
  if (event.data?.command === "vault-move-message") {
    handleReply(event.data.payload);
  }
};

const focusable = () =>
  Array.from(
    dialogRef.value?.querySelectorAll("select, input, vscode-button, button, [tabindex]:not([tabindex='-1'])") ?? []
  ).filter((element) => !element.hasAttribute("disabled"));

// Keeps Tab inside the dialog and closes it with Escape, like a modal.
const handleKeydown = (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    close();
    return;
  }
  if (event.key !== "Tab") {
    return;
  }
  const elements = focusable();
  if (elements.length === 0) {
    event.preventDefault();
    return;
  }
  const first = elements[0];
  const last = elements[elements.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.value)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
};

let focusedBefore = null;

onMounted(() => {
  focusedBefore = document.activeElement;
  window.addEventListener("message", handleMessage);
  send("vaults");
  nextTick(() => dialogRef.value?.focus());
});

onUnmounted(() => {
  clearTimeout(waitTimer);
  window.removeEventListener("message", handleMessage);
  focusedBefore?.focus?.();
});
</script>

<style scoped>
#move-to-vault-dialog {
  z-index: 1000;
}
</style>
