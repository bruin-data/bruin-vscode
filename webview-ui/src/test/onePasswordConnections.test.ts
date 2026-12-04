import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount, shallowMount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import ConnectionsForm from "@/components/connections/ConnectionsForm.vue";
import ConnectionList from "@/components/connections/ConnectionList.vue";
import BruinSettings from "@/components/bruin-settings/BruinSettings.vue";
import { generateConnectionConfig } from "@/components/connections/connectionUtility";
import { useConnectionsStore } from "@/store/bruinStore";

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

    expect(wrapper.text()).not.toContain("1Password");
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
