import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../utils/logging.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

let dataDir: string;

vi.mock("../../server/config.js", () => ({
  CONFIG: {
    get BROWSER_DATA_DIR() {
      return dataDir;
    },
    MODEL_CATALOG_FILE: "model-catalog.json",
  },
}));

const MODELS = [{ label: "Best", badges: [], selected: true, available: true }];
const MODES = [{ label: "Search", badges: [], selected: true, available: true }];

describe("model catalog cache", () => {
  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "pplx-catalog-"));
  });

  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("round-trips models and modes", async () => {
    const { readCatalog, writeCatalog } = await import("../../utils/modelCatalog.js");

    writeCatalog(MODELS, MODES);
    const read = readCatalog();

    expect(read?.models).toEqual(MODELS);
    expect(read?.modes).toEqual(MODES);
    expect(read?.capturedAt).toBeTruthy();
  });

  it("returns null when no cache exists yet", async () => {
    const { readCatalog } = await import("../../utils/modelCatalog.js");

    expect(readCatalog()).toBeNull();
  });

  it("returns null for a corrupt file rather than throwing", async () => {
    const { readCatalog, getCatalogPath } = await import("../../utils/modelCatalog.js");

    // A bad cache must never break a search.
    writeFileSync(getCatalogPath(), "{not json", "utf-8");

    expect(readCatalog()).toBeNull();
  });

  it("rejects a cache written by a different schema version", async () => {
    const { readCatalog, getCatalogPath } = await import("../../utils/modelCatalog.js");

    writeFileSync(
      getCatalogPath(),
      JSON.stringify({ version: 99, capturedAt: "", models: MODELS, modes: MODES }),
      "utf-8",
    );

    expect(readCatalog()).toBeNull();
  });

  it("rejects a cache whose entries are the wrong shape", async () => {
    const { readCatalog, getCatalogPath } = await import("../../utils/modelCatalog.js");

    writeFileSync(
      getCatalogPath(),
      JSON.stringify({ version: 1, capturedAt: "", models: ["Best"], modes: MODES }),
      "utf-8",
    );

    expect(readCatalog()).toBeNull();
  });
});
