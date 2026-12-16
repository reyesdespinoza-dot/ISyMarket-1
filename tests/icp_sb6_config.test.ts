// SB6: opt-in journal configuration. Always on, no VM.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeRuntime, type ModelRef } from "../src/icp/broker";
import { brokerFromEnv } from "../src/icp/config";

const MODEL: ModelRef = { model_id: "fake-tiny-1", model_digest: "sha256:" + "a".repeat(64) };
const rt = () => new FakeRuntime([MODEL], "sha256:" + "c".repeat(64));

describe("SB6 opt-in journal config", () => {
  test("unset => broker without journal (unchanged behaviour)", () => {
    const b = brokerFromEnv({}, rt()) as unknown as { db?: unknown };
    expect(b.db).toBeUndefined();
  });

  test("set => broker with a durable journal file", () => {
    const dir = mkdtempSync(join(tmpdir(), "icp-cfg-"));
    const path = join(dir, "j.sqlite");
    const b = brokerFromEnv({ ISYMARKET_ICP_JOURNAL: path }, rt()) as unknown as { db?: unknown };
    expect(b.db).toBeDefined();
    expect(existsSync(path)).toBe(true);
  });

  test("set but unopenable => throws (no silent fallback to memory)", () => {
    expect(() => brokerFromEnv({ ISYMARKET_ICP_JOURNAL: "/nonexistent-dir-icp/x/j.sqlite" }, rt())).toThrow();
  });

  test("empty journal value and bad tenant cap are rejected", () => {
    expect(() => brokerFromEnv({ ISYMARKET_ICP_JOURNAL: "  " }, rt())).toThrow("empty");
    expect(() => brokerFromEnv({ ISYMARKET_ICP_TENANT_CAP: "0" }, rt())).toThrow("ISYMARKET_ICP_TENANT_CAP");
    expect(() => brokerFromEnv({ ISYMARKET_ICP_TENANT_CAP: "x" }, rt())).toThrow("ISYMARKET_ICP_TENANT_CAP");
  });
});
