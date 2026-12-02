/**
 * ModeController - drives Perplexity's search modes (composer layout as of 2026-12).
 *
 * There is no mode dropdown any more. "Search" and "Computer" are a segmented
 * toggle (buttons with aria-pressed); Deep Research, Model Council and Learn
 * Step by Step are picked from the composer's "+" listbox and show up as a chip
 * with a "Remove <name>" button. Both the toggle and the chip persist on the
 * account, so an unspecified request is actively reset to plain "Search".
 *
 * Selector rationale lives with the constants in utils/puppeteer-logic.ts.
 */
import type { ElementHandle, Page } from "puppeteer";
import type { ModeOption } from "../../types/index.js";
import { logInfo, logWarn } from "../../utils/logging.js";
import {
  getPlusButtonSelectors,
  MODE_TOGGLE_LABELS,
  matchPickerLabel,
  NonRetryableError,
  normalizePickerLabel,
  PLUS_MENU_MODES,
} from "../../utils/puppeteer-logic.js";
import { CONFIG } from "../config.js";

export interface ModeState {
  /** Visible toggle buttons and whether each is pressed. */
  toggles: { label: string; pressed: boolean }[];
  /** The "+" mode currently shown as a composer chip, if any. */
  chip: string | null;
}

export interface IModeController {
  /** Make the composer's mode match the request; returns the label now active. */
  apply(page: Page, requested: string | undefined, explicit: boolean): Promise<string>;
  readModes(page: Page): Promise<ModeOption[]>;
}

export interface ModeControllerTiming {
  menuAnimationMs: number;
  menuCloseMs: number;
}

const ALL_MODES: string[] = [...MODE_TOGGLE_LABELS, ...PLUS_MENU_MODES];
const isToggle = (label: string) =>
  (MODE_TOGGLE_LABELS as readonly string[]).some((t) => normalizePickerLabel(t) === normalizePickerLabel(label));

export class ModeController implements IModeController {
  private readonly timing: ModeControllerTiming;

  constructor(timing?: Partial<ModeControllerTiming>) {
    this.timing = { menuAnimationMs: timing?.menuAnimationMs ?? 700, menuCloseMs: timing?.menuCloseMs ?? 300 };
  }

  async readState(page: Page): Promise<ModeState> {
    return page.evaluate(
      (toggleLabels: string[], plusModes: string[]) => {
        const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
        const visible = (el: Element) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const toggles = Array.from(document.querySelectorAll("button[aria-pressed]"))
          .filter(visible)
          .map((b) => ({
            label: b.getAttribute("aria-label") || (b as HTMLElement).innerText.trim(),
            pressed: b.getAttribute("aria-pressed") === "true",
          }))
          .filter((t) => toggleLabels.some((l) => norm(l) === norm(t.label)));
        const chip =
          Array.from(document.querySelectorAll('button[aria-label^="Remove "]'))
            .filter(visible)
            .map((b) => (b.getAttribute("aria-label") ?? "").slice("Remove ".length))
            .find((name) => plusModes.some((m) => norm(m) === norm(name))) ?? null;
        return { toggles, chip };
      },
      [...MODE_TOGGLE_LABELS],
      [...PLUS_MENU_MODES],
    );
  }

  async readModes(page: Page): Promise<ModeOption[]> {
    const state = await this.readState(page);
    const offered = await this.readPlusMenu(page);
    const modes: ModeOption[] = state.toggles.map((t) => ({
      label: t.label,
      badges: normalizePickerLabel(t.label) === "computer" ? ["Credits"] : [],
      selected: t.pressed && !state.chip,
      available: true,
    }));
    for (const label of offered) {
      modes.push({ label, badges: [], selected: state.chip === label, available: true });
    }
    return modes;
  }

  async apply(page: Page, requested: string | undefined, explicit: boolean): Promise<string> {
    const wanted = requested?.trim() || CONFIG.DEFAULT_MODE_LABEL;
    const match = matchPickerLabel(
      wanted,
      ALL_MODES.map((label) => ({ label })),
    );
    if (match.status !== "ok") {
      throw new NonRetryableError(
        match.status === "ambiguous"
          ? `"${wanted}" matches more than one mode: ${match.labels.join(", ")}. Use the full name.`
          : `Unknown mode "${wanted}". Available: ${ALL_MODES.join(", ")}`,
      );
    }
    const target = match.option.label;
    let state = await this.readState(page);

    if (state.toggles.length === 0) {
      if (explicit) {
        throw new NonRetryableError(
          "Could not find Perplexity's mode controls. If you are not signed in, run `bun run login`; otherwise the composer may have changed.",
        );
      }
      logWarn("Mode toggle not found; leaving Perplexity's current mode alone");
      return target;
    }

    // A "+" mode chip from an earlier request blocks everything else.
    if (state.chip && normalizePickerLabel(state.chip) !== normalizePickerLabel(target)) {
      logInfo(`Removing mode chip "${state.chip}"`);
      await this.clickSelector(page, `button[aria-label="Remove ${state.chip}"]`);
      await this.delay(this.timing.menuAnimationMs);
      state = await this.readState(page);
    }

    if (isToggle(target)) {
      const toggle = state.toggles.find((t) => normalizePickerLabel(t.label) === normalizePickerLabel(target));
      if (!toggle) throw new NonRetryableError(`Mode "${target}" is not offered here.`);
      if (!toggle.pressed) {
        logInfo(`Switching mode to "${target}"`);
        await this.clickSelector(page, `button[aria-pressed][aria-label="${toggle.label}"]`);
        await this.delay(this.timing.menuAnimationMs);
        const after = await this.readState(page);
        const now = after.toggles.find((t) => t.label === toggle.label);
        if (!now?.pressed) throw new Error(`Tried to switch mode to "${target}" but it did not take effect`);
      }
      return target;
    }

    if (state.chip && normalizePickerLabel(state.chip) === normalizePickerLabel(target)) return target;

    logInfo(`Adding mode "${target}" from the + menu`);
    const offered = await this.openPlusMenu(page);
    const option = offered.find((label) => normalizePickerLabel(label) === normalizePickerLabel(target));
    if (!option) {
      await this.closeMenu(page);
      throw new NonRetryableError(`"${target}" is not offered in the + menu on this account.`);
    }
    const clicked = await this.clickListboxOption(page, option);
    if (!clicked) {
      await this.closeMenu(page);
      throw new Error(`Could not click "${option}" in the + menu`);
    }
    await this.delay(this.timing.menuAnimationMs);
    const after = await this.readState(page);
    if (!after.chip || normalizePickerLabel(after.chip) !== normalizePickerLabel(target)) {
      await this.closeMenu(page);
      throw new NonRetryableError(
        `Selecting "${target}" did not take effect; it may need a higher plan or an upgrade prompt was shown.`,
      );
    }
    return target;
  }

  // ─── "+" menu ───────────────────────────────────────────────────────

  private async readPlusMenu(page: Page): Promise<string[]> {
    try {
      return await this.openPlusMenu(page);
    } catch (error) {
      logWarn("Could not read the + menu:", { error: error instanceof Error ? error.message : String(error) });
      return [];
    } finally {
      await this.closeMenu(page);
    }
  }

  /** Opens the + listbox and returns the mode entries it offers. */
  private async openPlusMenu(page: Page): Promise<string[]> {
    let button: ElementHandle<Element> | null = null;
    for (const selector of getPlusButtonSelectors()) {
      button = await page.$(selector);
      if (button) break;
    }
    if (!button) throw new Error("Could not find the composer's + button");
    try {
      await button.click();
    } finally {
      await button.dispose();
    }
    await this.delay(this.timing.menuAnimationMs);
    return page.evaluate((plusModes: string[]) => {
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
      const options = Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).map(
        (o) => ((o as HTMLElement).innerText ?? "").split("\n")[0]?.trim() ?? "",
      );
      return options.filter((label) => plusModes.some((m) => norm(m) === norm(label)));
    }, [...PLUS_MENU_MODES]);
  }

  private async clickListboxOption(page: Page, label: string): Promise<boolean> {
    const id = `pplx-mode-${Date.now()}`;
    const tagged = await page.evaluate(
      (wanted: string, tag: string) => {
        const match = Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).find(
          (o) => ((o as HTMLElement).innerText ?? "").split("\n")[0]?.trim() === wanted,
        );
        if (!match) return false;
        match.setAttribute("data-pplx-target", tag);
        return true;
      },
      label,
      id,
    );
    if (!tagged) return false;
    return this.clickSelector(page, `[data-pplx-target="${id}"]`);
  }

  // ─── Helpers ────────────────────────────────────────────────────────

  /** Real mouse click (Radix ignores synthetic clicks). */
  private async clickSelector(page: Page, selector: string): Promise<boolean> {
    const handle = await page.$(selector);
    if (!handle) return false;
    try {
      await handle.click();
      return true;
    } finally {
      await handle.dispose();
    }
  }

  private async closeMenu(page: Page): Promise<void> {
    try {
      await page.keyboard.press("Escape");
      await this.delay(this.timing.menuCloseMs);
    } catch {
      // A closed or navigating page is not a failure worth surfacing here.
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
