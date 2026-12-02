/**
 * On-disk cache of Perplexity's model and mode pickers.
 *
 * The pickers only render for a logged-in account, so listing them requires a
 * live browser session. Caching the last successful scrape lets the list survive
 * a logged-out or restructured page. Every failure path here returns null rather
 * than throwing: a bad cache file must never break a search.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG } from "../server/config.js";
import type { ModeOption, ModelOption } from "../types/index.js";
import { logWarn } from "./logging.js";

const CATALOG_VERSION = 1;

export interface CachedCatalog {
  version: number;
  capturedAt: string;
  models: ModelOption[];
  modes: ModeOption[];
}

export function getCatalogPath(): string {
  return join(CONFIG.BROWSER_DATA_DIR, CONFIG.MODEL_CATALOG_FILE);
}

function isOptionArray(value: unknown): value is ModelOption[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        !!item &&
        typeof item === "object" &&
        typeof (item as { label?: unknown }).label === "string",
    )
  );
}

export function readCatalog(): CachedCatalog | null {
  const path = getCatalogPath();
  try {
    if (!existsSync(path)) return null;
    const parsed: unknown = JSON.parse(readFileSync(path, "utf-8"));
    if (!parsed || typeof parsed !== "object") return null;

    const candidate = parsed as Partial<CachedCatalog>;
    if (candidate.version !== CATALOG_VERSION) return null;
    if (!isOptionArray(candidate.models) || !isOptionArray(candidate.modes)) return null;

    return {
      version: CATALOG_VERSION,
      capturedAt: typeof candidate.capturedAt === "string" ? candidate.capturedAt : "",
      models: candidate.models,
      modes: candidate.modes,
    };
  } catch (error) {
    logWarn("Could not read model catalog cache:", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * Refresh just the model list, preserving any cached modes.
 *
 * Called whenever the model menu is read during a selection, so the label
 * fast-path used to identify the picker button stays warm without anyone
 * having to call list_perplexity_models first.
 */
export function updateCatalogModels(models: ModelOption[]): void {
  writeCatalog(models, readCatalog()?.modes ?? []);
}

export function writeCatalog(models: ModelOption[], modes: ModeOption[]): void {
  const path = getCatalogPath();
  try {
    const dir = dirname(path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const payload: CachedCatalog = {
      version: CATALOG_VERSION,
      capturedAt: new Date().toISOString(),
      models,
      modes,
    };
    writeFileSync(path, JSON.stringify(payload, null, 2), "utf-8");
  } catch (error) {
    logWarn("Could not write model catalog cache:", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
