import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import FormField from "@/components/connections/FormField.vue";
import ConnectionsForm from "@/components/connections/ConnectionsForm.vue";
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
        read_only: { type: "boolean" },
        ssl: { type: "boolean" },
      },
      required: ["name", "host", "ssl"],
    },
  },
};

// Read component state directly (DOM queries are unreliable in this harness).
const setup = (wrapper: any) => (wrapper.vm as any).$.setupState;

const mountForm = (credentials: Record<string, unknown>, isEditing = true) =>
  mount(ConnectionsForm, {
    props: {
      connection: { name: "pg", type: "postgres", environment: "dev", credentials },
      isEditing,
      environments: ["dev"],
    },
  });

const submitted = (wrapper: any) => (wrapper.emitted("submit")![0] as any[])[0];

describe("true/false connection settings", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useConnectionsStore().updateConnectionsSchema(schema);
    vi.clearAllMocks();
  });

  it("draws a checkbox with the label beside it", () => {
    const wrapper = mount(FormField, {
      props: { id: "read_only", label: "Read Only", type: "boolean", modelValue: true },
    });

    const checkbox = wrapper.element.querySelector("vscode-checkbox")!;
    expect(checkbox).not.toBeNull();
    expect(checkbox.textContent).toContain("Read Only");
    expect(wrapper.element.querySelector("label")).toBeNull();
    expect(setup(wrapper).isChecked).toBe(true);
  });

  it("sends false when the box is unticked", async () => {
    const wrapper = mount(FormField, {
      props: { id: "read_only", label: "Read Only", type: "boolean", modelValue: true },
    });

    const checkbox = wrapper.element.querySelector("vscode-checkbox") as any;
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event("change"));

    expect(wrapper.emitted("update:modelValue")!.at(-1)).toEqual([false]);
    expect(setup(wrapper).isChecked).toBe(false);
  });

  it("reads a value written as text", () => {
    const wrapper = mount(FormField, {
      props: { id: "ssl", label: "Ssl", type: "boolean", modelValue: "true" },
    });
    expect(setup(wrapper).isChecked).toBe(true);
  });

  it("saves the setting as true or false when editing", () => {
    const wrapper = mountForm({ host: "db", read_only: true, ssl: true });

    setup(wrapper).updateField("read_only", false);
    setup(wrapper).submitForm();

    expect(submitted(wrapper).credentials).toMatchObject({ host: "db", read_only: false, ssl: true });
  });

  it("doesn't treat an unticked required setting as missing", () => {
    const wrapper = mountForm({ host: "db", ssl: false });

    setup(wrapper).submitForm();

    expect(setup(wrapper).validationErrors).toEqual({});
    expect(submitted(wrapper).credentials.ssl).toBe(false);
  });
});
