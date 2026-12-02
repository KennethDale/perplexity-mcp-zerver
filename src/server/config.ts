import { homedir } from "node:os";
import { join } from "node:path";

export const CONFIG = {
  // Browser profile settings for Pro account persistence
  BROWSER_DATA_DIR: process.env["PERPLEXITY_BROWSER_DATA_DIR"] || join(homedir(), ".perplexity-mcp"),
  USE_PERSISTENT_PROFILE: process.env["PERPLEXITY_PERSISTENT_PROFILE"] !== "false",

  SEARCH_COOLDOWN: 5000, // Restored from backup.ts for better Cloudflare handling
  PAGE_TIMEOUT: 180000, // Restored from backup.ts (3 minutes) for Cloudflare challenges
  SELECTOR_TIMEOUT: 90000, // Restored from backup.ts (1.5 minutes) for slow loading
  MAX_RETRIES: 10, // Restored from backup.ts for better resilience
  MCP_TIMEOUT_BUFFER: 60000, // Restored from backup.ts
  ANSWER_WAIT_TIMEOUT: 120000, // Restored from backup.ts (2 minutes)
  RECOVERY_WAIT_TIME: 15000, // Restored from backup.ts
  USER_AGENT:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  TIMEOUT_PROFILES: {
    navigation: 45000, // Restored from backup.ts for Cloudflare navigation
    selector: 15000, // Restored from backup.ts
    content: 120000, // Restored from backup.ts (2 minutes)
    recovery: 30000, // Restored from backup.ts
  },
  DEBUG: {
    CAPTURE_SCREENSHOTS: true, // Enable/disable debug screenshots
    MAX_SCREENSHOTS: 5, // Maximum number of screenshots to keep
    SCREENSHOT_ON_RECOVERY_SUCCESS: false, // Don't screenshot successful recoveries
  },

  // Cached snapshot of the model/mode pickers, kept next to the browser profile
  // (already gitignored) so listing models doesn't require a live menu.
  MODEL_CATALOG_FILE: "model-catalog.json",

  // Where generate_image saves files. Perplexity's image URLs are signed and
  // expire within about half an hour, so images are always downloaded.
  IMAGE_OUTPUT_DIR: process.env["PERPLEXITY_IMAGE_DIR"] || join(homedir(), "perplexity-images"),
  IMAGE_WAIT_MS: 240000,

  // Perplexity's composer shows the current model on the picker button, and the
  // choice persists across browser restarts. An unspecified request must
  // therefore be reset to these rather than inheriting the last selection.
  DEFAULT_MODEL_LABEL: "Best",
  DEFAULT_MODE_LABEL: "Search",

  /**
   * Per-mode timing. `default` reproduces the historical hardcoded values
   * exactly, so plain searches are unaffected by this feature.
   *
   * `stabilityScale` multiplies the answer-stability counters: long-running
   * modes emit intermediate content that would otherwise look "stable" and end
   * extraction early with a partial answer.
   */
  MODE_PROFILES: {
    default: {
      answerWaitMs: 120000,
      operationTimeoutMs: 120000, // PAGE_TIMEOUT - MCP_TIMEOUT_BUFFER
      pollAttempts: 60,
      pollIntervalMs: 600,
      stabilityScale: 1,
      maxRetries: 10,
    },
    deepresearch: {
      answerWaitMs: 900000, // 15 min
      operationTimeoutMs: 900000,
      pollAttempts: 900,
      pollIntervalMs: 1000,
      stabilityScale: 4,
      maxRetries: 2, // retrying a 10-minute query 10 times is pathological
    },
    computer: {
      answerWaitMs: 900000,
      operationTimeoutMs: 900000,
      pollAttempts: 900,
      pollIntervalMs: 1000,
      stabilityScale: 4,
      maxRetries: 1, // Computer spends credits; never resubmit automatically
    },
    modelcouncil: {
      answerWaitMs: 300000,
      operationTimeoutMs: 300000,
      pollAttempts: 300,
      pollIntervalMs: 1000,
      stabilityScale: 3,
      maxRetries: 2,
    },
    learnstepbystep: {
      answerWaitMs: 240000,
      operationTimeoutMs: 240000,
      pollAttempts: 240,
      pollIntervalMs: 600,
      stabilityScale: 2,
      maxRetries: 5,
    },
  },
} as const;

