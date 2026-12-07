import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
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

const reply = async (payload: Record<string, unknown>) => {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { command: "vault-move-message", payload: { environment: "dev", name: "analytics_pg", ...payload } },
    })
  );
  await nextTick();
};

const sentSteps = () => (vscode.postMessage as any).mock.calls.map(([message]: any[]) => message.payload);

describe("Move to 1Password dialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists the vaults, plans the move in the only vault, and moves on confirm", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connection } });
    expect(sentSteps()).toEqual([{ step: "vaults", environment: "dev", name: "analytics_pg", vault: "" }]);

    await reply({ step: "vaults", vault: "", status: "success", data: [{ id: "q2w3e4", name: "acme_dev", uri: vault }] });
    expect(sentSteps()[1]).toEqual({ step: "plan", environment: "dev", name: "analytics_pg", vault });

    await reply({ step: "plan", vault, status: "success", data: plan });
    const planText = wrapper.element.querySelector("#vault-move-plan")!.textContent;
    expect(planText).toContain("op://acme_dev/dev_analytics_pg");
    expect(planText).toContain("attaches keys/analytics.p8");
    expect(planText).toContain("port: it reads an environment variable");
    expect(setup(wrapper).canMove).toBe(true);

    setup(wrapper).move();
    expect(sentSteps()[2]).toEqual({ step: "move", environment: "dev", name: "analytics_pg", vault });
    expect(setup(wrapper).canMove).toBe(false);

    await reply({
      step: "move",
      vault,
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
      vault: "",
      status: "success",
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
    await reply({ step: "vaults", vault: "", status: "unsupported", message: "Update it with \"bruin upgrade\"." });

    expect(wrapper.element.querySelector("#vault-move-error")!.textContent).toContain("bruin upgrade");
    expect(setup(wrapper).canMove).toBe(false);
  });

  it("ignores replies for another connection or a vault no longer selected", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connection } });
    await reply({ step: "vaults", vault: "", status: "success", data: [{ id: "a", name: "acme_dev", uri: vault }] });

    await reply({ step: "plan", vault: "op://Private", status: "success", data: plan });
    await reply({ step: "plan", vault, name: "other_pg", status: "success", data: plan });
    expect(setup(wrapper).plan).toBeNull();

    await reply({ step: "plan", vault, status: "error", message: "connection 'analytics_pg' is already linked" });
    expect(setup(wrapper).errorMessage).toBe("connection 'analytics_pg' is already linked");
    expect(setup(wrapper).canMove).toBe(false);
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
