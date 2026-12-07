import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import MoveToVaultDialog from "@/components/connections/MoveToVaultDialog.vue";
import ConnectionList from "@/components/connections/ConnectionList.vue";
import { vscode } from "@/utilities/vscode";

vi.mock("@/utilities/vscode", () => ({
  vscode: { postMessage: vi.fn(), getState: vi.fn(), setState: vi.fn() },
}));

const connection = { id: "1", name: "analytics_pg", environment: "dev", type: "postgres" };
const vault = "op://acme_dev";
const project = "/work/analytics";

enableAutoUnmount(afterEach);

const plan = {
  environment: "dev",
  name: "analytics_pg",
  type: "postgres",
  bruin_external_vault: "op://acme_dev/dev_analytics_pg",
  moves: [
    { name: "host", secret: false },
    { name: "password", secret: true },
    { name: "private_key_path", secret: false, file: "keys/analytics.p8" },
  ],
  stays: [{ name: "port", secret: false, reason: "it reads an environment variable" }],
  warnings: [],
};

// Read component state directly (DOM queries are unreliable in this harness).
const setup = (wrapper: any) => (wrapper.vm as any).$.setupState;

const sent = () => (vscode.postMessage as any).mock.calls.map(([message]: any[]) => message.payload);

// lastRequest is the latest request sent for a step, whose reply the dialog is waiting for.
const lastRequest = (step: string) => [...sent()].reverse().find((payload: any) => payload.step === step);

const reply = async (payload: Record<string, unknown>, requestId = lastRequest(payload.step as string)?.requestId) => {
  window.dispatchEvent(new MessageEvent("message", { data: { command: "vault-move-message", payload: { requestId, ...payload } } }));
  await nextTick();
};

const withoutId = ({ requestId, ...payload }: any) => payload;
const sentSteps = () => sent().map(withoutId);

describe("Move to 1Password dialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists the vaults, plans the move in the only vault, and moves on confirm", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connection } });
    expect(sentSteps()).toEqual([{ step: "vaults", environment: "dev", name: "analytics_pg", vault: "", project: "" }]);

    await reply({ step: "vaults", status: "success", project, data: [{ id: "q2w3e4", name: "acme_dev", uri: vault }] });
    expect(sentSteps()[1]).toEqual({ step: "plan", environment: "dev", name: "analytics_pg", vault, project });

    await reply({ step: "plan", status: "success", data: plan });
    const planText = wrapper.element.querySelector("#vault-move-plan")!.textContent;
    expect(planText).toContain("op://acme_dev/dev_analytics_pg");
    expect(planText).toContain("attaches keys/analytics.p8");
    expect(planText).toContain("port: it reads an environment variable");
    expect(setup(wrapper).canMove).toBe(true);

    setup(wrapper).move();
    expect(sentSteps()[2]).toEqual({ step: "move", environment: "dev", name: "analytics_pg", vault, project });
    expect(setup(wrapper).canMove).toBe(false);

    await reply({
      step: "move",
      status: "success",
      data: { status: "success", bruin_external_vault: plan.bruin_external_vault, attached: ["keys/analytics.p8"], warnings: [] },
    });
    const done = wrapper.element.querySelector("#vault-move-done")!.textContent;
    expect(done).toContain("op://acme_dev/dev_analytics_pg");
    expect(done).toContain("Attached");
    expect(done).toContain("analytics.p8");
    expect(done).not.toContain("keys/analytics.p8");
    expect(done).toContain("no longer reads the local file");
  });

  it("waits for a vault to be picked when there are several", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connection } });
    await reply({
      step: "vaults",
      status: "success",
      project,
      data: [
        { id: "a", name: "acme_dev", uri: vault },
        { id: "b", name: "Private", uri: "op://Private" },
      ],
    });

    expect(sentSteps()).toHaveLength(1);
    expect(setup(wrapper).canMove).toBe(false);
  });

  it("shows why it can't move, such as an older CLI, and offers no move", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connection } });
    await reply({ step: "vaults", status: "unsupported", message: "Update it with \"bruin upgrade\"." });

    expect(wrapper.element.querySelector("#vault-move-error")!.textContent).toContain("bruin upgrade");
    expect(setup(wrapper).canMove).toBe(false);
  });

  it("only takes the reply to the latest request, so an older plan never replaces a newer one", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connection } });
    await reply({
      step: "vaults",
      status: "success",
      project,
      data: [
        { id: "a", name: "acme_dev", uri: vault },
        { id: "b", name: "Private", uri: "op://Private" },
      ],
    });
    const state = setup(wrapper);

    state.selectedVault = vault;
    state.planMove();
    const first = lastRequest("plan").requestId;
    state.selectedVault = "op://Private";
    state.planMove();
    state.selectedVault = vault;
    state.planMove();

    await reply({ step: "plan", status: "success", data: plan }, first);
    await reply({ step: "plan", status: "success", data: plan }, "from-a-closed-dialog");
    expect(state.plan).toBeNull();
    expect(state.planning).toBe(true);

    await reply({ step: "plan", status: "error", message: "connection 'analytics_pg' is already linked" });
    expect(state.errorMessage).toBe("connection 'analytics_pg' is already linked");
    expect(state.planning).toBe(false);
    expect(state.canMove).toBe(false);
  });

  it("is a modal: focused on open, Escape closes it, but not while moving", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connection }, attachTo: document.body });
    await nextTick();
    const dialog = wrapper.element.querySelector("[role='dialog']") as HTMLElement;
    expect(dialog.getAttribute("aria-labelledby")).toBe("move-to-vault-title");
    expect(document.activeElement).toBe(dialog);

    setup(wrapper).moving = true;
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(wrapper.emitted("close")).toBeUndefined();

    setup(wrapper).moving = false;
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(wrapper.emitted("close")).toHaveLength(1);
  });
});

describe("Move to 1Password menu item", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("is offered only for connections that aren't linked yet", async () => {
    const linked = { ...connection, id: "2", name: "linked_pg", bruin_external_vault: "op://acme_dev/dev_linked_pg" };
    const wrapper = mount(ConnectionList, { props: { connections: [connection, linked], environments: ["dev"] } });
    const state = setup(wrapper);
    state.collapsedEnvironments = new Set();

    state.activeMenu = "analytics_pg";
    await nextTick();
    const item = wrapper.element.querySelector("#move-to-vault-analytics_pg") as HTMLElement;
    expect(item).not.toBeNull();
    item.click();
    expect(wrapper.emitted("move-to-vault")![0]).toEqual([connection]);

    state.activeMenu = "linked_pg";
    await nextTick();
    expect(wrapper.element.querySelector("#move-to-vault-linked_pg")).toBeNull();
  });
});
