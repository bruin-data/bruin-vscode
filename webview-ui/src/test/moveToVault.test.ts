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
const other = { id: "3", name: "events_pg", environment: "dev", type: "postgres" };
const vault = "op://acme_dev";
const project = "/work/analytics";

enableAutoUnmount(afterEach);

type Setting = { name: string; secret: boolean; file?: string };

const planFor = (
  name: string,
  moves: Setting[] = [
    { name: "host", secret: false },
    { name: "password", secret: true },
  ]
) => ({
  environment: "dev",
  name,
  type: "postgres",
  bruin_external_vault: `op://acme_dev/dev_${name}`,
  moves,
  stays: [{ name: "port", secret: false, reason: "it reads an environment variable" }],
  warnings: [],
});

const plan = planFor("analytics_pg", [
  { name: "host", secret: false },
  { name: "password", secret: true },
  { name: "private_key_path", secret: false, file: "keys/analytics.p8" },
]);

// Read component state directly (DOM queries are unreliable in this harness).
const setup = (wrapper: any) => (wrapper.vm as any).$.setupState;

const sent = () => (vscode.postMessage as any).mock.calls.map(([message]: any[]) => message.payload);

// lastRequest is the latest request sent for a step and connection, whose reply the dialog is waiting for.
const lastRequest = (step: string, name = "") =>
  [...sent()].reverse().find((payload: any) => payload.step === step && (step === "vaults" || payload.name === name));

const reply = async (payload: Record<string, unknown>, requestId?: string) => {
  const id = requestId ?? lastRequest(payload.step as string, payload.name as string)?.requestId;
  window.dispatchEvent(new MessageEvent("message", { data: { command: "vault-move-message", payload: { requestId: id, ...payload } } }));
  await nextTick();
};

const withoutId = ({ requestId, ...payload }: any) => payload;
const sentSteps = () => sent().map(withoutId);

const listVaults = (uris = [vault]) =>
  reply({ step: "vaults", status: "success", project, data: uris.map((uri) => ({ id: uri, name: uri, uri })) });

describe("Move to 1Password dialog, one connection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists the vaults, plans the move in the only vault, and moves on confirm", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection] } });
    expect(sentSteps()).toEqual([{ step: "vaults", environment: "dev", name: "", vault: "", project: "" }]);

    await listVaults();
    expect(sentSteps()[1]).toEqual({ step: "plan", environment: "dev", name: "analytics_pg", vault, project });

    await reply({ step: "plan", name: "analytics_pg", status: "success", data: plan });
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
      name: "analytics_pg",
      status: "success",
      data: { status: "success", bruin_external_vault: plan.bruin_external_vault, attached: ["keys/analytics.p8"], warnings: [] },
    });
    const done = wrapper.element.querySelector("#vault-move-done")!.textContent;
    expect(done).toContain("Moved to 1Password");
    expect(done).toContain("op://acme_dev/dev_analytics_pg");
    expect(done).toContain("Attached");
    expect(done).toContain("analytics.p8");
    expect(done).not.toContain("keys/analytics.p8");
    expect(done).toContain("no longer read the local file");
  });

  it("waits for a vault to be picked when there are several", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection] } });
    await listVaults([vault, "op://Private"]);

    expect(sentSteps()).toHaveLength(1);
    expect(setup(wrapper).canMove).toBe(false);
  });

  it("shows why it can't move, such as an older CLI, and offers no move", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection] } });
    await reply({ step: "vaults", status: "unsupported", message: "Update it with \"bruin upgrade\"." });

    expect(wrapper.element.querySelector("#vault-move-error")!.textContent).toContain("bruin upgrade");
    expect(setup(wrapper).canMove).toBe(false);
  });

  it("keeps the plan after a failed move, so it can be tried again", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection] } });
    await listVaults();
    await reply({ step: "plan", name: "analytics_pg", status: "success", data: plan });

    setup(wrapper).move();
    await reply({ step: "move", name: "analytics_pg", status: "error", message: "1Password CLI is not signed in" });

    expect(setup(wrapper).done).toBe(false);
    expect(wrapper.element.querySelector("#vault-move-plan")!.textContent).toContain("1Password CLI is not signed in");
    expect(setup(wrapper).canMove).toBe(true);
  });

  it("only takes the reply to the latest request, so an older plan never replaces a newer one", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection] } });
    await listVaults([vault, "op://Private"]);
    const state = setup(wrapper);

    state.selectedVault = vault;
    state.planSelected();
    const first = lastRequest("plan", "analytics_pg").requestId;
    state.selectedVault = "op://Private";
    state.planSelected();
    state.selectedVault = vault;
    state.planSelected();

    await reply({ step: "plan", name: "analytics_pg", status: "success", data: plan }, first);
    await reply({ step: "plan", name: "analytics_pg", status: "success", data: plan }, "from-a-closed-dialog");
    expect(state.rows.analytics_pg.plan).toBeNull();
    expect(state.planning).toBe(true);

    await reply({ step: "plan", name: "analytics_pg", status: "error", message: "connection 'analytics_pg' is already linked" });
    expect(state.rows.analytics_pg.error).toBe("connection 'analytics_pg' is already linked");
    expect(state.planning).toBe(false);
    expect(state.canMove).toBe(false);
  });

  it("is a modal: focused on open, Escape closes it, but not while moving", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection] }, attachTo: document.body });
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

describe("Move to 1Password dialog, several connections", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("plans each connection, moves them one after another, and keeps going after a failure", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection, other] } });
    const state = setup(wrapper);
    await listVaults();

    expect(sentSteps().filter((payload: any) => payload.step === "plan").map((payload: any) => payload.name)).toEqual([
      "analytics_pg",
      "events_pg",
    ]);
    await reply({ step: "plan", name: "analytics_pg", status: "success", data: plan });
    expect(state.canMove).toBe(false);
    await reply({ step: "plan", name: "events_pg", status: "success", data: planFor("events_pg") });
    expect(state.ready).toEqual(["analytics_pg", "events_pg"]);
    expect(state.canMove).toBe(true);

    state.move();
    const moves = () => sentSteps().filter((payload: any) => payload.step === "move");
    expect(moves().map((payload: any) => payload.name)).toEqual(["analytics_pg"]);

    await reply({ step: "move", name: "analytics_pg", status: "error", message: "1Password CLI is not signed in" });
    expect(moves().map((payload: any) => payload.name)).toEqual(["analytics_pg", "events_pg"]);
    expect(state.moving).toBe(true);

    await reply({
      step: "move",
      name: "events_pg",
      status: "success",
      data: { status: "success", bruin_external_vault: "op://acme_dev/dev_events_pg", attached: [], warnings: [] },
    });
    expect(state.moving).toBe(false);
    const done = wrapper.element.querySelector("#vault-move-done")!.textContent;
    expect(done).toContain("Moved 1 of 2 connections to 1Password");
    expect(done).toContain("op://acme_dev/dev_events_pg");
    expect(done).toContain("analytics_pg");
    expect(done).toContain("1Password CLI is not signed in");
  });

  it("counts each connection once when a batch that all failed is tried again", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection, other] } });
    const state = setup(wrapper);
    await listVaults();
    await reply({ step: "plan", name: "analytics_pg", status: "success", data: plan });
    await reply({ step: "plan", name: "events_pg", status: "success", data: planFor("events_pg") });

    state.move();
    await reply({ step: "move", name: "analytics_pg", status: "error", message: "1Password CLI is not signed in" });
    await reply({ step: "move", name: "events_pg", status: "error", message: "1Password CLI is not signed in" });
    expect(state.done).toBe(false);

    state.move();
    for (const name of ["analytics_pg", "events_pg"]) {
      await reply({
        step: "move",
        name,
        status: "success",
        data: { status: "success", bruin_external_vault: `op://acme_dev/dev_${name}`, attached: [], warnings: [] },
      });
    }
    expect(state.attempted).toEqual(["analytics_pg", "events_pg"]);
    expect(wrapper.element.querySelector("#vault-move-done")!.textContent).toContain("Moved 2 of 2 connections");
  });

  it("lists a checked connection whose plan failed in the summary", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection, other] } });
    const state = setup(wrapper);
    await listVaults();
    await reply({ step: "plan", name: "analytics_pg", status: "error", message: "connection 'analytics_pg' is already linked" });
    await reply({ step: "plan", name: "events_pg", status: "success", data: planFor("events_pg") });

    state.move();
    await reply({
      step: "move",
      name: "events_pg",
      status: "success",
      data: { status: "success", bruin_external_vault: "op://acme_dev/dev_events_pg", attached: [], warnings: [] },
    });

    const done = wrapper.element.querySelector("#vault-move-done")!.textContent;
    expect(done).toContain("Moved 1 of 2 connections");
    expect(done).toContain("connection 'analytics_pg' is already linked");
  });

  it("keeps each connection's plan folded until its row is opened", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection, other] } });
    const state = setup(wrapper);
    await listVaults();
    await reply({ step: "plan", name: "analytics_pg", status: "success", data: plan });
    await reply({ step: "plan", name: "events_pg", status: "success", data: planFor("events_pg") });

    const planText = () => wrapper.element.querySelector("#vault-move-plan")!.textContent;
    expect(planText()).toContain("3 moving, 1 staying");
    expect(planText()).not.toContain("Moves to the item");
    expect(wrapper.element.querySelector("vscode-checkbox#move-select-analytics_pg")).not.toBeNull();

    (wrapper.element.querySelector("#move-details-analytics_pg") as HTMLElement).click();
    await nextTick();
    expect(planText()).toContain("op://acme_dev/dev_analytics_pg");
    expect(planText()).not.toContain("op://acme_dev/dev_events_pg");
    expect(state.canMove).toBe(true);
  });

  it("moves only the checked connections, and plans one when it is checked again", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection, other] } });
    const state = setup(wrapper);
    await listVaults();
    await reply({ step: "plan", name: "analytics_pg", status: "success", data: plan });
    await reply({ step: "plan", name: "events_pg", status: "success", data: planFor("events_pg") });

    state.toggle("events_pg");
    expect(state.ready).toEqual(["analytics_pg"]);

    state.toggle("events_pg");
    expect(state.rows.events_pg.planning).toBe(true);
    expect(state.canMove).toBe(false);
  });
});

describe("Move to 1Password dialog, waiting for 1Password", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("points to the approval prompt when 1Password takes long to answer", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection] } });
    const hint = () => wrapper.element.textContent!.includes("Check for its approval prompt");

    await vi.advanceTimersByTimeAsync(4000);
    expect(hint()).toBe(false);
    expect(wrapper.element.textContent).not.toContain("returned no vaults");
    await vi.advanceTimersByTimeAsync(2000);
    expect(hint()).toBe(true);

    await listVaults();
    expect(hint()).toBe(false);
  });
});

describe("Move to 1Password entry points", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("offers a connection's menu item only when it isn't linked yet", async () => {
    const linked = { ...connection, id: "2", name: "linked_pg", bruin_external_vault: "op://acme_dev/dev_linked_pg" };
    const wrapper = mount(ConnectionList, { props: { connections: [connection, linked], environments: ["dev"] } });
    const state = setup(wrapper);
    state.collapsedEnvironments = new Set();

    state.activeMenu = "analytics_pg";
    await nextTick();
    const item = wrapper.element.querySelector("#move-to-vault-analytics_pg") as HTMLElement;
    expect(item).not.toBeNull();
    item.click();
    expect(wrapper.emitted("move-to-vault")![0]).toEqual([[connection]]);

    state.activeMenu = "linked_pg";
    await nextTick();
    expect(wrapper.element.querySelector("#move-to-vault-linked_pg")).toBeNull();
  });

  it("offers the environment's unlinked connections from its header", async () => {
    const linked = { ...connection, id: "2", name: "linked_pg", bruin_external_vault: "op://acme_dev/dev_linked_pg" };
    const wrapper = mount(ConnectionList, {
      props: { connections: [connection, linked, other], environments: ["dev"] },
    });

    const button = wrapper.element.querySelector("#move-environment-to-vault-dev") as HTMLElement;
    expect(button).not.toBeNull();
    button.click();
    expect(wrapper.emitted("move-to-vault")![0]).toEqual([[connection, other]]);
  });
});

describe("Move to 1Password dialog, several connections in one run", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const planBoth = async () => {
    await reply({ step: "plan", name: "analytics_pg", status: "success", data: plan });
    await reply({ step: "plan", name: "events_pg", status: "success", data: planFor("events_pg") });
  };

  it("moves the checked connections in one request when the CLI can, and shows each result", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection, other] } });
    const state = setup(wrapper);
    await reply({ step: "vaults", status: "success", project, moveMany: true, data: [{ id: "a", name: "acme_dev", uri: vault }] });
    await planBoth();

    state.move();
    const many = sentSteps().filter((payload: any) => payload.step === "moveMany");
    expect(many).toEqual([
      { step: "moveMany", environment: "dev", name: "", names: ["analytics_pg", "events_pg"], vault, project },
    ]);
    expect(sentSteps().filter((payload: any) => payload.step === "move")).toHaveLength(0);

    await reply({
      step: "moveMany",
      name: "",
      status: "success",
      data: {
        moved: [{ name: "events_pg", status: "success", bruin_external_vault: "op://acme_dev/dev_events_pg" }],
        failed: [{ name: "analytics_pg", status: "error", error: "1Password CLI is not signed in" }],
        skipped: [],
      },
    });
    expect(state.moving).toBe(false);
    const done = wrapper.element.querySelector("#vault-move-done")!.textContent;
    expect(done).toContain("Moved 1 of 2 connections to 1Password");
    expect(done).toContain("op://acme_dev/dev_events_pg");
    expect(done).toContain("1Password CLI is not signed in");
  });

  it("gives every connection the error when the whole run fails", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection, other] } });
    const state = setup(wrapper);
    await reply({ step: "vaults", status: "success", project, moveMany: true, data: [{ id: "a", name: "acme_dev", uri: vault }] });
    await planBoth();

    state.move();
    await reply({ step: "moveMany", name: "", status: "error", message: "op vault list did not finish" });

    expect(state.moving).toBe(false);
    expect(state.rows.analytics_pg.moveError).toBe("op vault list did not finish");
    expect(state.rows.events_pg.moveError).toBe("op vault list did not finish");
    expect(state.canMove).toBe(true);
  });

  it("moves one at a time with a CLI that can't move several in one run", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection, other] } });
    const state = setup(wrapper);
    await reply({ step: "vaults", status: "success", project, moveMany: false, data: [{ id: "a", name: "acme_dev", uri: vault }] });
    await planBoth();

    state.move();
    expect(sentSteps().filter((payload: any) => payload.step === "moveMany")).toHaveLength(0);
    expect(sentSteps().filter((payload: any) => payload.step === "move").map((payload: any) => payload.name)).toEqual([
      "analytics_pg",
    ]);
  });
});
