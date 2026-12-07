import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import ConnectionsForm from "@/components/connections/ConnectionsForm.vue";
import { useConnectionsStore } from "@/store/bruinStore";

vi.mock("@/utilities/vscode", () => ({
  vscode: { postMessage: vi.fn(), getState: vi.fn(), setState: vi.fn() },
}));

const schema = {
  $defs: {
    Connections: { properties: { snowflake: { items: { $ref: "#/$defs/SnowflakeConnection" } } } },
    SnowflakeConnection: {
      properties: {
        name: { type: "string" },
        account: { type: "string" },
        username: { type: "string" },
        warehouse: { type: "string" },
        private_key: { type: "string" },
      },
      required: ["name", "account", "username"],
    },
  },
};

// Read component state directly (DOM queries are unreliable in this harness).
const setup = (wrapper: any) => (wrapper.vm as any).$.setupState;

describe("editing a connection listed as written", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useConnectionsStore().updateConnectionsSchema(schema);
  });

  it("saves an unrelated change and keeps a private key that is a ${VAR} reference", async () => {
    const credentials = { account: "acme-xy12345", username: "svc", warehouse: "WH", private_key: "${SF_PRIVATE_KEY}" };
    const wrapper = mount(ConnectionsForm, {
      props: {
        connection: { name: "sf", type: "snowflake", environment: "dev", credentials },
        isEditing: true,
        environments: ["dev"],
      },
    });
    await nextTick();
    const state = setup(wrapper);

    state.form.warehouse = "WH2";
    state.submitForm();

    expect(state.validationErrors.private_key).toBeUndefined();
    const saved = (wrapper.emitted("submit")![0][0] as any).credentials;
    expect(saved.private_key).toBe("${SF_PRIVATE_KEY}");
    expect(saved.warehouse).toBe("WH2");
  });

  it("still refuses a private key that is neither PEM nor a reference", async () => {
    const credentials = { account: "acme-xy12345", username: "svc", private_key: "not-a-key" };
    const wrapper = mount(ConnectionsForm, {
      props: {
        connection: { name: "sf", type: "snowflake", environment: "dev", credentials },
        isEditing: true,
        environments: ["dev"],
      },
    });
    await nextTick();
    setup(wrapper).submitForm();

    expect(wrapper.emitted("submit")).toBeUndefined();
    expect(setup(wrapper).validationErrors.private_key).toContain("PEM");
  });
});
