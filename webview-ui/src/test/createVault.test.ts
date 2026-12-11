import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import MoveToVaultDialog from "@/components/connections/MoveToVaultDialog.vue";
import VaultLinkField from "@/components/connections/VaultLinkField.vue";
import NewVaultForm, { NEW_VAULT } from "@/components/connections/NewVaultForm.vue";
import { vscode } from "@/utilities/vscode";

vi.mock("@/utilities/vscode", () => ({
  vscode: { postMessage: vi.fn(), getState: vi.fn(), setState: vi.fn() },
}));

enableAutoUnmount(afterEach);

const connection = { id: "1", name: "analytics_pg", environment: "dev", type: "postgres" };

// Read component state directly (DOM queries are unreliable in this harness).
const setup = (wrapper: any) => (wrapper.vm as any).$.setupState;

const sent = (command: string) =>
  (vscode.postMessage as any).mock.calls.map(([m]: any[]) => m).filter((m: any) => m.command === command).map((m: any) => m.payload);

const post = async (command: string, payload: Record<string, unknown>) => {
  window.dispatchEvent(new MessageEvent("message", { data: { command, payload } }));
  await nextTick();
};

describe("creating a vault", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a vault from the Move dialog's list, selects it and plans the move there", async () => {
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection] } });
    const dialog = setup(wrapper);
    const [vaults] = sent("bruin.moveToVault");
    await post("vault-move-message", {
      step: "vaults",
      requestId: vaults.requestId,
      status: "success",
      project: "/work/analytics",
      data: [{ id: "a1", name: "Private", uri: "op://Private" }],
    });

    const select = wrapper.element.querySelector("#vault-select") as HTMLSelectElement;
    select.value = NEW_VAULT;
    select.dispatchEvent(new Event("change"));
    await nextTick();
    expect(dialog.creatingVault).toBe(true);
    expect(dialog.selectedVault).toBe("op://Private");

    const form = setup(wrapper.findComponent(NewVaultForm));
    form.name = "Bruin Demo";
    await nextTick();
    form.create();
    const [request] = sent("bruin.createVault");
    expect(request).toMatchObject({ name: "Bruin Demo", project: "/work/analytics" });

    await post("vault-created-message", {
      requestId: request.requestId,
      status: "success",
      data: { id: "n3w", name: "Bruin Demo", uri: "op://Bruin Demo" },
    });
    expect(dialog.creatingVault).toBe(false);
    expect(dialog.selectedVault).toBe("op://Bruin Demo");
    expect(sent("bruin.moveToVault").at(-1)).toMatchObject({ step: "plan", vault: "op://Bruin Demo" });
    expect(wrapper.element.textContent).toContain("Only you can open this vault for now");
  });

  it("refuses names a link can't use or another vault has, before asking 1Password", async () => {
    const wrapper = mount(NewVaultForm, { props: { existing: ["Private"] } });
    const form = setup(wrapper);

    for (const [name, message] of [
      ["private", 'A vault called "private" already exists.'],
      ["Team/Data", "can't contain"],
      ["-x", "can't contain"],
    ]) {
      form.name = name;
      await nextTick();
      expect(form.canCreate).toBe(false);
      expect(wrapper.element.textContent).toContain(message);
    }
    form.create();
    expect(sent("bruin.createVault")).toHaveLength(0);
  });

  it("shows why a vault couldn't be created, such as an older CLI, and stays open", async () => {
    const wrapper = mount(NewVaultForm, { props: { existing: [] } });
    const form = setup(wrapper);
    form.name = "Bruin Demo";
    await nextTick();
    form.create();

    await post("vault-created-message", {
      requestId: sent("bruin.createVault")[0].requestId,
      status: "unsupported",
      message: 'Creating vaults needs a newer Bruin CLI. Update it with "bruin upgrade", or create the vault in 1Password.',
    });
    expect(wrapper.element.querySelector("#new-vault-error")!.textContent).toContain("bruin upgrade");
    expect(wrapper.emitted("created")).toBeUndefined();
    expect(form.canCreate).toBe(true);
  });
});

describe("creating a vault while other work runs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("can't start a move while the new-vault form is open, and a batch keeps its vault", async () => {
    const other = { id: "2", name: "events_pg", environment: "dev", type: "postgres" };
    const wrapper = mount(MoveToVaultDialog, { props: { connections: [connection, other] } });
    const dialog = setup(wrapper);
    const [vaults] = sent("bruin.moveToVault");
    await post("vault-move-message", {
      step: "vaults",
      requestId: vaults.requestId,
      status: "success",
      project: "/work/analytics",
      data: [{ id: "a1", name: "Private", uri: "op://Private" }],
    });
    for (const name of ["analytics_pg", "events_pg"]) {
      const plan = sent("bruin.moveToVault").filter((p: any) => p.step === "plan" && p.name === name).at(-1);
      await post("vault-move-message", {
        step: "plan",
        requestId: plan.requestId,
        status: "success",
        data: { bruin_external_vault: `op://Private/dev_${name}`, moves: [{ name: "host", secret: false }], stays: [], warnings: [] },
      });
    }
    expect(dialog.canMove).toBe(true);

    dialog.creatingVault = true;
    await nextTick();
    expect(dialog.canMove).toBe(false);

    dialog.creatingVault = false;
    dialog.move();
    dialog.selectedVault = "op://Bruin Demo";
    const first = sent("bruin.moveToVault").filter((p: any) => p.step === "move").at(-1);
    await post("vault-move-message", { step: "move", requestId: first.requestId, status: "error", message: "failed" });

    const moves = sent("bruin.moveToVault").filter((p: any) => p.step === "move");
    expect(moves.map((p: any) => p.vault)).toEqual(["op://Private", "op://Private"]);
  });

  it("keeps the link editor open while a vault is being created", async () => {
    const wrapper = mount(VaultLinkField, { props: { modelValue: "", environment: "dev", name: "analytics_pg" } });
    const field = setup(wrapper);
    field.startEditing();
    const [vaults] = sent("bruin.moveToVault");
    await post("vault-move-message", {
      step: "vaults",
      requestId: vaults.requestId,
      status: "success",
      data: [{ id: "a1", name: "Private", uri: "op://Private" }],
    });
    field.item = "analytics db";
    field.creatingVault = true;
    await nextTick();
    // vscode-button isn't registered here, so Vue writes disabled as text: "false" when enabled.
    const disabled = (id: string) => {
      const value = wrapper.element.querySelector(id)!.getAttribute("disabled");
      return value !== null && value !== "false";
    };
    expect(disabled("#vault-link-cancel")).toBe(false);

    wrapper.findComponent(NewVaultForm).vm.$emit("busy", true);
    await nextTick();
    expect(disabled("#vault-link-cancel")).toBe(true);
    expect(disabled("#vault-link-apply")).toBe(true);

    field.closeEditor();
    (wrapper.element.querySelector("#vault-link-item") as HTMLElement).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter" })
    );
    await nextTick();
    expect(field.editing).toBe(true);
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();

    wrapper.findComponent(NewVaultForm).vm.$emit("busy", false);
    await nextTick();
    expect(disabled("#vault-link-cancel")).toBe(false);
    field.closeEditor();
    expect(field.editing).toBe(false);
  });
});
