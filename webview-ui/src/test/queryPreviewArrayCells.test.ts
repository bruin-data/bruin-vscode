import { describe, it, expect, vi, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";

vi.mock("@/utilities/vscode", () => ({
  vscode: {
    postMessage: vi.fn(),
    getState: vi.fn(() => ({})),
    setState: vi.fn(),
  },
}));

vi.mock("@/store/bruinStore", () => ({
  useConnectionsStore: vi.fn(() => ({
    setDefaultEnvironment: vi.fn(),
    getDefaultEnvironment: vi.fn(() => "dev"),
  })),
}));

import QueryPreview from "@/components/query-output/QueryPreview.vue";

const jobs = [
  { job_id: "1001", job_title: "Data Analyst", job_url: "https://example.com/jobs/1001" },
  { job_id: "1002", job_title: "Data Engineer", job_url: "https://example.com/jobs/1002" },
];

let wrapper: any;

const mountWithRows = async (rows: any[][]) => {
  wrapper = mount(QueryPreview, {
    props: {
      output: null,
      error: null,
      isLoading: false,
      environment: "dev",
      environments: ["dev"],
      connectionName: "",
      isExportLoading: false,
      exportOutput: null,
      exportError: null,
    },
  });
  window.dispatchEvent(
    new MessageEvent("message", {
      data: {
        command: "query-output-message",
        payload: {
          tabId: "tab-1",
          status: "success",
          message: { columns: [{ name: "id" }, { name: "jobs" }], rows },
        },
      },
    })
  );
  await flushPromises();
  return wrapper;
};

const cell = (): HTMLElement => wrapper.element.querySelectorAll("td")[2];

describe("Query preview array cells", () => {
  afterEach(() => wrapper?.unmount());

  it("collapses a list of structs to one line of compact JSON", async () => {
    await mountWithRows([[1, jobs]]);

    const arrayCell = cell().querySelector(".array-cell")!;
    expect(arrayCell.children).toHaveLength(1);
    expect(arrayCell.textContent?.trim()).toBe(`[${JSON.stringify(jobs[0])}, ${JSON.stringify(jobs[1])}]`);
    expect(arrayCell.classList).toContain("max-h-6");
  });

  it("offers the expand arrow for short lists too", async () => {
    await mountWithRows([[1, ["a", "b"]]]);

    expect(cell().querySelector('vscode-button[title="Expand"]')).not.toBeNull();
  });

  it("shows every item when the cell is expanded", async () => {
    const tags = Array.from({ length: 12 }, (_, i) => `tag-${i}`);
    await mountWithRows([[1, tags]]);
    expect(cell().querySelector(".array-cell")!.textContent?.trim()).toBe(`[${tags.slice(0, 10).join(", ")}, …]`);

    cell().querySelector('vscode-button[title="Expand"]')!.dispatchEvent(new MouseEvent("click"));
    await flushPromises();

    const items = Array.from(cell().querySelectorAll(".array-item")).map((i) => i.textContent?.trim());
    expect(items).toEqual(tags);
    expect(cell().querySelector(".array-cell")!.classList).not.toContain("max-h-6");
  });
});
