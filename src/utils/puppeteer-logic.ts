/**
 * Pure business logic extracted from puppeteer utilities
 * These functions can be tested without mocking Puppeteer
 */

import { CONFIG } from "../server/config.js";
import type { ErrorAnalysis, ModeProfile, RecoveryContext } from "../types/index.js";

/**
 * Determine recovery level based on error and context
 */
export function determineRecoveryLevel(error?: Error, context?: RecoveryContext): number {
  if (!error) return 1;

  const errorMsg = error.message.toLowerCase();

  // Critical errors require full restart
  if (
    errorMsg.includes("frame") ||
    errorMsg.includes("detached") ||
    errorMsg.includes("session closed") ||
    errorMsg.includes("target closed") ||
    errorMsg.includes("protocol error")
  ) {
    return 3; // Full restart
  }

  // Browser connectivity issues
  if (!context?.hasBrowser || !context?.isBrowserConnected) {
    return 3; // Full restart
  }

  // Page issues
  if (!context?.hasValidPage) {
    return 2; // New page
  }

  // Default to page refresh
  return 1;
}

/**
 * Analyze error characteristics
 */
export function analyzeError(error: Error | string): ErrorAnalysis {
  const errorMsg = typeof error === "string" ? error : error.message;
  const lowerMsg = errorMsg.toLowerCase();

  return {
    isTimeout: lowerMsg.includes("timeout") || lowerMsg.includes("timed out"),
    isNavigation: lowerMsg.includes("navigation") || lowerMsg.includes("Navigation"),
    isConnection:
      lowerMsg.includes("net::") || lowerMsg.includes("connection") || lowerMsg.includes("network"),
    isDetachedFrame:
      lowerMsg.includes("frame") ||
      lowerMsg.includes("detached") ||
      lowerMsg.includes("session closed"),
    isCaptcha: lowerMsg.includes("captcha") || lowerMsg.includes("challenge"),
    consecutiveTimeouts: 0, // This would be tracked externally
    consecutiveNavigationErrors: 0, // This would be tracked externally
  };
}

/**
 * Recognise a failure caused by a missing or incompletely extracted Chrome for
 * Testing download, and return actionable repair instructions.
 *
 * A partial extraction is the nastier case: the launcher stub still exists, so
 * puppeteer.executablePath() reports the browser as installed and launch() dies
 * with an opaque dlopen error about the missing Framework bundle.
 *
 * Returns null for anything else so unrelated errors propagate untouched.
 */
export function describeBrowserLaunchFailure(error: unknown): string | null {
  const errorMsg = error instanceof Error ? error.message : String(error);
  const lowerMsg = errorMsg.toLowerCase();

  const mentionsBrowser =
    lowerMsg.includes("chrome") || lowerMsg.includes("chromium") || lowerMsg.includes("puppeteer");

  const isBrokenInstall =
    // Partially extracted .app bundle - the Framework never made it to disk
    lowerMsg.includes("dlopen") ||
    lowerMsg.includes(".framework") ||
    // Puppeteer's own "browser was never downloaded" messages
    lowerMsg.includes("could not find chrome") ||
    lowerMsg.includes("could not find browser") ||
    lowerMsg.includes("failed to launch the browser process") ||
    // Executable path resolves to nothing
    (lowerMsg.includes("enoent") && mentionsBrowser);

  if (!isBrokenInstall) return null;

  return [
    "Chrome for Testing is missing or was only partially extracted.",
    "",
    "This project never uses your system browser - Puppeteer downloads its own",
    "Chrome for Testing into ~/.cache/puppeteer. Reinstall it with the CLI pinned",
    "to this project's Puppeteer version:",
    "",
    "  ./node_modules/.bin/puppeteer browsers install chrome",
    "",
    "Avoid `npx puppeteer browsers install chrome` - that fetches the latest",
    "Puppeteer and installs a Chrome build this project will ignore.",
    "",
    `Original error: ${errorMsg}`,
  ].join("\n");
}

/**
 * Generate non-cryptographic jitter for retry delays
 * Note: Math.random() is safe here - only used for timing distribution, not security
 */
function generateRetryJitter(maxJitter: number): number {
  return Math.random() * maxJitter;
}

/**
 * Generate variable delay for connection errors to distribute load
 * Note: Math.random() is safe here - only used for timing distribution, not security
 */
function generateConnectionDelay(): number {
  return 15000 + Math.random() * 10000; // 15-25 seconds
}

/**
 * Generate variable delay for detached frame errors
 * Note: Math.random() is safe here - only used for timing distribution, not security
 */
function generateDetachedFrameDelay(): number {
  return 10000 + Math.random() * 5000; // 10-15 seconds
}

/**
 * Calculate retry delay with exponential backoff and jitter
 */
export function calculateRetryDelay(
  attemptNumber: number,
  errorAnalysis: ErrorAnalysis,
  maxDelay = 30000,
): number {
  let baseDelay: number;

  if (errorAnalysis.isTimeout) {
    baseDelay = Math.min(5000 * (errorAnalysis.consecutiveTimeouts + 1), maxDelay);
  } else if (errorAnalysis.isNavigation) {
    baseDelay = Math.min(8000 * (errorAnalysis.consecutiveNavigationErrors + 1), 40000);
  } else if (errorAnalysis.isConnection) {
    baseDelay = generateConnectionDelay();
  } else if (errorAnalysis.isDetachedFrame) {
    baseDelay = generateDetachedFrameDelay();
  } else {
    // Standard exponential backoff
    baseDelay = Math.min(1000 * 2 ** attemptNumber, maxDelay);
  }

  // Add jitter to prevent thundering herd problems
  const maxJitter = Math.min(1000 * (attemptNumber + 1), 10000);
  const jitter = generateRetryJitter(maxJitter);

  return baseDelay + jitter;
}

/**
 * Generate comprehensive browser launch arguments optimized for Cloudflare bypass
 */
export function generateBrowserArgs(userAgent: string): string[] {
  return [
    // Essential security flags
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    "--disable-web-security",

    // Enhanced anti-detection for Cloudflare
    "--disable-blink-features=AutomationControlled",
    "--disable-features=IsolateOrigins,site-per-process",
    "--disable-infobars",
    "--disable-notifications",
    "--disable-popup-blocking",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-translate",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-client-side-phishing-detection",
    "--disable-component-update",
    "--disable-hang-monitor",
    "--disable-prompt-on-repost",
    "--disable-domain-reliability",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-breakpad",
    "--disable-component-extensions-with-background-pages",
    "--disable-ipc-flooding-protection",
    "--disable-back-forward-cache",
    "--disable-partial-raster",
    "--disable-skia-runtime-opts",
    "--disable-smooth-scrolling",
    "--disable-features=site-per-process,TranslateUI,BlinkGenPropertyTrees",
    "--enable-features=NetworkService,NetworkServiceInProcess",

    // Performance and resource optimizations
    "--disable-accelerated-2d-canvas",
    "--disable-gpu",
    "--force-color-profile=srgb",
    "--metrics-recording-only",
    "--mute-audio",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=0",
    "--use-mock-keychain",

    // Window and viewport settings - optimized for low-end systems while maintaining realistic behavior
    "--window-size=1280,720",

    // User agent
    `--user-agent=${userAgent}`,
  ];
}

/**
 * List of possible search input selectors in priority order
 */
export function getSearchInputSelectors(): string[] {
  return [
    'textarea[placeholder*="Ask"]',
    'textarea[placeholder*="Search"]',
    "textarea.w-full",
    'textarea[rows="1"]',
    '[role="textbox"]',
    "textarea",
  ];
}

/**
 * Comprehensive CAPTCHA and Cloudflare challenge detection selectors
 */
export function getCaptchaSelectors(): string[] {
  return [
    // Generic CAPTCHA selectors
    '[class*="captcha"]',
    '[id*="captcha"]',
    'iframe[src*="captcha"]',
    'iframe[src*="recaptcha"]',

    // Cloudflare Turnstile specific
    'iframe[src*="turnstile"]',
    '[class*="turnstile"]',
    '[id*="turnstile"]',

    // Cloudflare challenge page selectors
    "#challenge-running",
    "#challenge-form",
    ".challenge-running",
    ".challenge-form",
    '[class*="challenge"]',
    '[id*="challenge"]',

    // Cloudflare specific elements
    ".cf-browser-verification",
    ".cf-checking-browser",
    ".cf-under-attack",
    "#cf-wrapper",
    ".cf-im-under-attack",

    // Additional Cloudflare patterns
    "[data-ray]", // Cloudflare Ray ID indicator
    ".ray-id",
    "#cf-error-details",
    ".cf-error-overview",

    // Bot detection indicators
    '[class*="bot-detection"]',
    '[class*="security-check"]',
    '[class*="verification"]',

    // Generic challenge indicators
    'body[class*="challenge"]',
    'html[class*="challenge"]',
  ];
}

/**
 * An error that retrying cannot fix.
 *
 * Retries exist for flaky navigation, not for bad input: asking for a model
 * that doesn't exist fails identically every time, so retrying it ten times
 * only makes the caller wait minutes for the same message.
 */
export class NonRetryableError extends Error {
  public readonly nonRetryable = true;

  constructor(message: string) {
    super(message);
    this.name = "NonRetryableError";
  }
}

export function isNonRetryableError(error: unknown): boolean {
  return (
    error instanceof NonRetryableError ||
    (!!error && typeof error === "object" && (error as { nonRetryable?: boolean }).nonRetryable === true)
  );
}

// ─── MODEL / MODE PICKER ──────────────────────────────────────────────
//
// Selectors below were captured from the live composer (see
// src/scripts/inspectComposer.ts). Structure as of the last capture:
//
//   button[aria-haspopup="menu"]            → attach ("Add files or tools"),
//                                             mode (also has aria-pressed),
//                                             model
//   [role="menu"][data-state="open"]        → Radix portal menu
//   [role="menuitemradio"]                  → selectable entry
//   [role="menuitem"]                       → tier-locked upsell entry
//   [aria-checked="true"]                   → current selection
//
// The model button's aria-label is NOT stable: it reads "Model" only while
// "Best" is selected and otherwise becomes the model's name. Identify it by
// shape, never by label.

/** Ordered candidates for the model picker button. */
export function getModelButtonSelectors(): string[] {
  return [
    // Deliberately broad: this is a candidate pool, not an identification.
    // Several composer buttons share this exact shape - attach, "Project
    // options", and the model picker - and their labels change with context
    // ("Add files or tools" on a fresh page, "Apps and more" after a mode
    // switch). ModelSelector picks the real one by opening it and looking for
    // radio entries, which only the model picker has.
    'button[aria-haspopup="menu"]:not([aria-pressed])',
    'button[aria-label="Model"]',
  ];
}

/** Ordered candidates for the search-mode button. */
export function getModeButtonSelectors(): string[] {
  return [
    'button[aria-haspopup="menu"][aria-pressed]',
    'button[aria-pressed][aria-haspopup]',
  ];
}

// ─── MODES (composer layout as of 2026-12) ───────────────────────────
//
// The mode dropdown is gone. Modes now come in two shapes:
//   button[aria-pressed][aria-label="Search" | "Computer"]  → segmented toggle
//   "+" button (aria-label "Add files, plugins, and more")  → [role=listbox]
//     whose [role=option] entries include Deep Research, Model Council and
//     Learn Step by Step. Choosing one adds a chip to the composer with a
//     button[aria-label="Remove <name>"], and (for Deep Research) flips the
//     toggle to Computer. The chip persists on the account across reloads, so
//     it must be removed explicitly to get back to a plain search.

/** Modes selected with the composer's segmented toggle. */
export const MODE_TOGGLE_LABELS = ["Search", "Computer"] as const;

/** Modes picked from the "+" menu; they render as a removable composer chip. */
export const PLUS_MENU_MODES = ["Deep Research", "Model Council", "Learn Step by Step"] as const;

/** Ordered candidates for the composer's "+" (attach / tools) button. */
export function getPlusButtonSelectors(): string[] {
  return ['button[aria-label="Add files, plugins, and more"]', 'button[aria-label^="Add files"]'];
}

/** Ordered candidates for the open picker menu (Radix renders into a portal). */
export function getPickerMenuSelectors(): string[] {
  return ['[role="menu"][data-state="open"]', '[role="menu"]', '[role="listbox"]'];
}

/** Selector matching every entry in an open picker, selectable or not. */
export function getPickerItemSelector(): string {
  return '[role="menuitemradio"], [role="menuitem"], [role="option"]';
}

/** Badge words the picker renders on their own line beneath an entry's label. */
const KNOWN_BADGES = new Set(["max", "new", "thinking", "pro", "beta", "reasoning"]);

/**
 * Split a picker entry's innerText into label, badges and description.
 *
 * Entries render as newline-separated lines: the label first, then either short
 * badge words ("Max", "New", "Thinking") or a longer description sentence
 * ("Selects the best available model").
 */
export function parsePickerItemText(text: string): {
  label: string;
  badges: string[];
  description?: string;
} {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const label = lines[0] ?? "";
  const badges: string[] = [];
  const descriptionParts: string[] = [];

  for (const line of lines.slice(1)) {
    if (KNOWN_BADGES.has(line.toLowerCase())) {
      badges.push(line);
    } else {
      descriptionParts.push(line);
    }
  }

  const description = descriptionParts.join(" ");
  return description ? { label, badges, description } : { label, badges };
}

/**
 * Collapse a model or mode name so user input matches the rendered label
 * regardless of spacing, case, or punctuation:
 * "Claude Sonnet 5" / "claude-sonnet-5" / "claudesonnet5" all agree.
 */
export function normalizePickerLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export type PickerMatch<T extends { label: string }> =
  | { status: "ok"; option: T }
  | { status: "not_found"; labels: string[] }
  | { status: "ambiguous"; labels: string[] };

/**
 * Resolve a requested name against the picker's entries.
 *
 * Tries exact, then normalized-exact, then unique normalized-prefix, then
 * unique normalized-substring. A request that matches several entries is
 * reported as ambiguous rather than resolved arbitrarily - silently running on
 * the wrong model is worse than an error.
 */
export function matchPickerLabel<T extends { label: string }>(
  requested: string,
  options: T[],
): PickerMatch<T> {
  const labels = options.map((option) => option.label);
  const wanted = requested.trim();
  if (!wanted) return { status: "not_found", labels };

  const exact = options.find((option) => option.label === wanted);
  if (exact) return { status: "ok", option: exact };

  const normalizedWanted = normalizePickerLabel(wanted);
  if (!normalizedWanted) return { status: "not_found", labels };

  const tiers: ((option: T) => boolean)[] = [
    (option) => normalizePickerLabel(option.label) === normalizedWanted,
    (option) => normalizePickerLabel(option.label).startsWith(normalizedWanted),
    (option) => normalizePickerLabel(option.label).includes(normalizedWanted),
  ];

  for (const predicate of tiers) {
    const matches = options.filter(predicate);
    if (matches.length === 1) return { status: "ok", option: matches[0] as T };
    if (matches.length > 1) {
      return { status: "ambiguous", labels: matches.map((option) => option.label) };
    }
  }

  return { status: "not_found", labels };
}

/**
 * The model button reads "Model" while the default is active, so treat that
 * placeholder as equivalent to the default label.
 */
/**
 * The model button appends state words to the model name - "Kimi K3 Thinking"
 * while the Thinking switch is on - so strip trailing badge words before
 * comparing it with a picker label.
 */
export function stripButtonBadges(label: string): string {
  let result = label.trim();
  for (;;) {
    const next = result.replace(/\s+(thinking|max|new|pro|beta|reasoning)$/i, "");
    if (next === result) return result;
    result = next;
  }
}

export function buttonLabelMatchesTarget(
  buttonLabel: string,
  target: string,
  defaultLabel: string,
): boolean {
  const normalizedButton = normalizePickerLabel(stripButtonBadges(buttonLabel));
  const normalizedTarget = normalizePickerLabel(target);
  if (normalizedButton === normalizedTarget) return true;
  if (
    (normalizedButton === "model" || normalizedButton === "default") &&
    normalizedTarget === normalizePickerLabel(defaultLabel)
  ) {
    return true;
  }
  return false;
}

/**
 * Timing profile for a mode. Unknown and unspecified modes fall back to
 * `default`, which reproduces the historical hardcoded values exactly - a plain
 * search behaves identically to before this feature existed.
 */
export function resolveModeProfile(mode?: string): ModeProfile {
  const profiles = CONFIG.MODE_PROFILES as unknown as Record<string, ModeProfile | undefined>;
  // biome-ignore lint/complexity/useLiteralKeys: noPropertyAccessFromIndexSignature requires bracket access
  const fallback = profiles["default"] as ModeProfile;
  if (!mode) return fallback;
  return profiles[normalizePickerLabel(mode)] ?? fallback;
}

/**
 * Validate URL for navigation
 */
export function validateNavigationUrl(url: string, expectedDomain?: string): boolean {
  try {
    const parsedUrl = new URL(url);

    if (expectedDomain && !parsedUrl.hostname.includes(expectedDomain)) {
      return false;
    }

    return parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Check if error indicates a page navigation failure
 */
export function isNavigationFailure(url: string, expectedUrl?: string): boolean {
  if (!url || url === "N/A") return true;

  if (expectedUrl) {
    try {
      const actual = new URL(url);
      const expected = new URL(expectedUrl);
      return actual.hostname !== expected.hostname;
    } catch {
      return true;
    }
  }

  return false;
}
