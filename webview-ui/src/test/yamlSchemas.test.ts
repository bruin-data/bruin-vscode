import { describe, test, expect } from "vitest";
import Ajv from "ajv";
import assetSchema from "../../../schemas/yaml-assets-schema.json";
import pipelineSchema from "../../../schemas/pipeline-schema.json";

const ajv = new Ajv({ strict: false });
const validateAsset = ajv.compile(assetSchema);
const validatePipeline = ajv.compile(pipelineSchema);

const asset = (extra: Record<string, unknown>) => ({ name: "s.t", type: "bq.sql", ...extra });
const checks = (...cs: Record<string, unknown>[]) => asset({ columns: [{ name: "id", checks: cs }] });

describe("asset schema", () => {
  test.each([
    ["integer", 0],
    ["float", 0.5],
    ["string", "x"],
    ["boolean", true],
    ["int array", [0, 1]],
    ["string array", ["a", "b"]],
  ])("accepts %s check values", (_, value) => {
    expect(validateAsset(checks({ name: "accepted_values", value }))).toBe(true);
  });

  test("accepts asset, uri and string dependencies", () => {
    const depends = ["plain", { asset: "a", mode: "symbolic", columns: ["x", { name: "y", usage: "join" }] }, { uri: "bq://x.y" }];
    expect(validateAsset(asset({ depends }))).toBe(true);
  });

  test.each([
    ["both asset and uri", { asset: "a", uri: "b" }],
    ["neither asset nor uri", { mode: "full" }],
  ])("rejects a dependency with %s", (_, dep) => {
    expect(validateAsset(asset({ depends: [dep] }))).toBe(false);
  });

  test("accepts fields the CLI reads", () => {
    const doc = asset({
      enabled: "{{ var.on }}",
      tier: 1,
      retries: 2,
      timeout: "30m",
      hooks: { pre: [{ query: "select 1" }] },
      bigquery: { require_partition_filter: true },
      snowflake: { external_volume: "v" },
      materialization: { type: "table", strategy: "datavault_hub" },
      custom_checks: [{ name: "c", query: "select 1", value: 0.5 }],
      full_refresh_restricted: true,
    });
    expect(validateAsset(doc)).toBe(true);
  });

  test("rejects unknown top-level fields", () => {
    expect(validateAsset(asset({ retrys: 2 }))).toBe(false);
  });
});

describe("pipeline schema", () => {
  test.each([true, false, "active", "all"])("accepts catchup: %s", (catchup) => {
    expect(validatePipeline({ name: "p", catchup })).toBe(true);
  });

  test("rejects unknown catchup modes", () => {
    expect(validatePipeline({ name: "p", catchup: "sometimes" })).toBe(false);
  });

  test("accepts name and legacy id together", () => {
    expect(validatePipeline({ name: "p", id: "p" })).toBe(true);
  });

  test("requires name or id", () => {
    expect(validatePipeline({ schedule: "daily" })).toBe(false);
  });
});
