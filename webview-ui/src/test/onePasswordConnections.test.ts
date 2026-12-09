import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount, shallowMount } from "@vue/test-utils";
import { nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import ConnectionsForm from "@/components/connections/ConnectionsForm.vue";
import ConnectionList from "@/components/connections/ConnectionList.vue";
import BruinSettings from "@/components/bruin-settings/BruinSettings.vue";
import { generateConnectionConfig } from "@/components/connections/connectionUtility";
import { useConnectionsStore } from "@/store/bruinStore";
import { vscode } from "@/utilities/vscode";

vi.mock("@/utilities/vscode", () => ({
  vscode: { postMessage: vi.fn(), getState: vi.fn(), setState: vi.fn() },
}));

const schema = {
  $defs: {
    Connections: { properties: { postgres: { items: { $ref: "#/$defs/PostgresConnection" } } } },
    PostgresConnection: {
      properties: {
        name: { type: "string" },
        host: { type: "string" },
        password: { type: "string" },
        port: { type: "integer" },
        bruin_external_vault: { type: "string" },
      },
      required: ["name", "host", "password"],
    },
  },
};

const link = "op://acme_dev/dev_analytics_pg";

// Read component state directly (DOM queries are unreliable in this harness).
const setup = (wrapper: any) => (wrapper.vm as any).$.setupState;

const mountForm = (credentials: Record<string, unknown>) =>
  mount(ConnectionsForm, {
    props: {
      connection: { name: "analytics_pg", type: "postgres", environment: "dev", credentials },
      isEditing: true,
      environments: ["dev"],
    },
  });

describe("1Password-linked connections", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useConnectionsStore().updateConnectionsSchema(schema);
    vi.clearAllMocks();
  });

  it("never offers the link as a field to type into", () => {
    const { connectionConfig } = generateConnectionConfig(schema) as { connectionConfig: Record<string, any[]> };
    expect(connectionConfig.postgres.map((field) => field.id)).toEqual(["host", "password", "port"]);
  });

  it("shows the link, doesn't require settings the item holds, and passes the link back on save", () => {
    const wrapper = mountForm({ host: "db.internal", bruin_external_vault: link });

    const linkLine = wrapper.element.querySelector("#connection-vault-link")!;
    expect(linkLine.textContent).toContain(link);
    expect(linkLine.querySelector(".codicon-info")!.getAttribute("title")).toContain("read from this 1Password item");
    setup(wrapper).submitForm();

    expect(setup(wrapper).validationErrors).toEqual({});
    const password = setup(wrapper).formFields.find((field: any) => field.id === "password");
    expect(password.required).toBe(false);
    const [submitted] = wrapper.emitted("submit")![0] as any[];
    expect(submitted.credentials).toMatchObject({ host: "db.internal", bruin_external_vault: link });
  });

  it("still requires settings for a connection without a link", () => {
    const wrapper = mountForm({ host: "db.internal" });

    expect(wrapper.element.querySelector("#connection-vault-link")).toBeNull();
    expect(wrapper.element.querySelector("#vault-link-add")).not.toBeNull();
    setup(wrapper).submitForm();

    expect(setup(wrapper).validationErrors.password).toBe("This field is required");
    expect(wrapper.emitted("submit")).toBeUndefined();
  });

  it("marks linked connections in the list", () => {
    const wrapper = mount(ConnectionList, {
      props: {
        environments: ["dev"],
        connections: [
          { id: "1", name: "analytics_pg", type: "postgres", environment: "dev", bruin_external_vault: link },
          { id: "2", name: "plain_pg", type: "postgres", environment: "dev" },
        ],
      },
    });

    const badges = Array.from(wrapper.element.querySelectorAll("span") as NodeListOf<HTMLSpanElement>).filter(
      (span) => span.textContent?.trim() === "1Password"
    );
    expect(badges).toHaveLength(1);
    expect(badges[0].getAttribute("title")).toBe(`Reads its settings from ${link}`);
  });

  it("sends the row's id with a delete, so the row can be removed", () => {
    const wrapper = mount(ConnectionList, {
      props: {
        environments: ["dev"],
        connections: [{ id: "row-1", name: "analytics_pg", type: "postgres", environment: "dev" }],
      },
    });

    const remove = wrapper.element.querySelector('button[title="Delete"]') as HTMLButtonElement;
    remove.click();

    expect(wrapper.emitted("delete-connection")![0]).toEqual([{ id: "row-1", name: "analytics_pg", environment: "dev" }]);
  });
});

describe("deleting connections", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("only removes the connection the reply names, and keeps another pending confirmation open", async () => {
    const store = useConnectionsStore();
    const first = { id: "1", name: "first_pg", environment: "dev", type: "postgres" };
    const second = { id: "2", name: "second_pg", environment: "dev", type: "postgres" };
    const sameNameElsewhere = { id: "3", name: "first_pg", environment: "prod", type: "postgres" };
    store.connections = [first, second, sameNameElsewhere];

    const wrapper = shallowMount(BruinSettings, { props: { settingsOnlyMode: true } });
    const state = setup(wrapper);
    state.connectionToDelete = second;
    state.showDeleteAlert = true;

    await state.handleConnectionDeleted({ status: "success", message: "deleted", name: "first_pg", environment: "dev" });

    expect(store.connections.map((conn: any) => conn.id)).toEqual(["2", "3"]);
    expect(state.connectionToDelete).toEqual(second);
    expect(state.showDeleteAlert).toBe(true);

    await state.handleConnectionDeleted({ status: "success", message: "deleted", name: "second_pg", environment: "dev" });

    expect(store.connections.map((conn: any) => conn.id)).toEqual(["3"]);
    expect(state.connectionToDelete).toBeNull();
    expect(state.showDeleteAlert).toBe(false);
  });
});

describe("linking a connection to a 1Password item from the form", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useConnectionsStore().updateConnectionsSchema(schema);
    vi.clearAllMocks();
  });

  const vaultsReply = async (requestId: string, data: unknown[], status = "success", message = "") => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { command: "vault-move-message", payload: { step: "vaults", requestId, status, data, message } },
      })
    );
    await nextTick();
  };
  const vaultsRequest = () =>
    (vscode.postMessage as any).mock.calls
      .map(([m]: any[]) => m)
      .filter((m: any) => m.command === "bruin.moveToVault")
      .pop()?.payload;

  it("links a new connection to an item picked from the vault list, and no longer requires its settings", async () => {
    const wrapper = mountForm({ host: "" });
    const state = setup(wrapper);
    expect(state.formFields.find((field: any) => field.id === "password").required).toBe(true);

    (wrapper.element.querySelector("#vault-link-add") as HTMLElement).click();
    await nextTick();
    expect(vaultsRequest()).toMatchObject({ step: "vaults", environment: "dev", name: "analytics_pg" });

    await vaultsReply(vaultsRequest().requestId, [{ id: "a1", name: "acme_dev", uri: "op://acme_dev" }]);
    const field = wrapper.findComponent({ name: "VaultLinkField" });
    const fieldState = (field.vm as any).$.setupState;
    expect(fieldState.vault).toBe("op://acme_dev");
    fieldState.item = "dev analytics";
    await nextTick();
    fieldState.apply();
    await nextTick();

    expect(state.form.bruin_external_vault).toBe("op://acme_dev/dev analytics");
    expect(wrapper.element.querySelector("#connection-vault-link")!.textContent).toContain("op://acme_dev/dev analytics");
    expect(state.formFields.find((field: any) => field.id === "password").required).toBe(false);

    state.submitForm();
    expect((wrapper.emitted("submit")![0][0] as any).credentials.bruin_external_vault).toBe("op://acme_dev/dev analytics");
  });

  it("starts a change from the current link, and removing it makes the settings required again", async () => {
    const wrapper = mountForm({ host: "db.internal", bruin_external_vault: link });
    const state = setup(wrapper);

    (wrapper.element.querySelector("#vault-link-change") as HTMLElement).click();
    await nextTick();
    const fieldState = (wrapper.findComponent({ name: "VaultLinkField" }).vm as any).$.setupState;
    expect(fieldState.vault).toBe("op://acme_dev");
    expect(fieldState.item).toBe("dev_analytics_pg");

    fieldState.editing = false;
    await nextTick();
    (wrapper.element.querySelector("#vault-link-remove") as HTMLElement).click();
    await nextTick();
    expect(state.form.bruin_external_vault).toBe("");
    expect(state.formFields.find((field: any) => field.id === "password").required).toBe(true);
  });

  it("refuses item names that can't be part of a link, and shows why vaults couldn't load", async () => {
    const wrapper = mountForm({ host: "" });
    (wrapper.element.querySelector("#vault-link-add") as HTMLElement).click();
    await nextTick();
    const fieldState = (wrapper.findComponent({ name: "VaultLinkField" }).vm as any).$.setupState;

    await vaultsReply(vaultsRequest().requestId, [{ id: "a1", name: "acme_dev", uri: "op://acme_dev" }]);
    fieldState.item = "team/analytics";
    await nextTick();
    expect(fieldState.canApply).toBe(false);
    expect(wrapper.element.textContent).toContain("use the item's ID instead");

    fieldState.vaults = [];
    fieldState.errorMessage = "";
    fieldState.startEditing();
    await vaultsReply(vaultsRequest().requestId, [], "unsupported", 'Update it with "bruin upgrade".');
    expect(wrapper.element.querySelector("#vault-link-error")!.textContent).toContain("bruin upgrade");
  });
});

describe("defaults on a new linked connection", () => {
  const withPortDefault = JSON.parse(JSON.stringify(schema));
  withPortDefault.$defs.PostgresConnection.properties.port = { type: "integer", default: 5432 };

  beforeEach(() => {
    setActivePinia(createPinia());
    useConnectionsStore().updateConnectionsSchema(withPortDefault);
  });

  const mountNew = () =>
    mount(ConnectionsForm, {
      props: {
        connection: { name: "analytics_pg", type: "postgres", environment: "dev", credentials: {} },
        isEditing: false,
        environments: ["dev"],
      },
    });

  it("leaves a filled-in default out of a linked connection, and puts it back when unlinked", async () => {
    const wrapper = mountNew();
    const state = setup(wrapper);
    await nextTick();
    expect(state.form.port).toBe(5432);

    state.form.bruin_external_vault = link;
    await nextTick();
    expect(state.form.port).toBe("");
    const portField = state.formFields.find((field: any) => field.id === "port");
    expect(state.getDefaultValue(portField)).toBeUndefined();
    state.submitForm();
    expect((wrapper.emitted("submit")![0][0] as any).credentials).not.toHaveProperty("port");

    state.form.bruin_external_vault = "";
    await nextTick();
    expect(state.form.port).toBe(5432);
    expect(state.getDefaultValue(portField)).toBe(5432);
  });

  it("keeps a value the user typed, even if it equals the default", async () => {
    const wrapper = mountNew();
    const state = setup(wrapper);
    await nextTick();

    state.updateField("port", 6543);
    state.form.bruin_external_vault = link;
    await nextTick();
    expect(state.form.port).toBe(6543);
  });
});
