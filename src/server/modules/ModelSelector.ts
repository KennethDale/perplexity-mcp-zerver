/**
 * ModelSelector - drives Perplexity's model and search-mode pickers.
 *
 * Perplexity persists the chosen model to the account: a selection survives
 * browser restarts and leaks into every later query. So a request that does not
 * name a model does not mean "leave the picker alone" - it means "put it back to
 * Best". Both pickers are therefore always reconciled against a target label.
 *
 * Selector rationale lives with the constants in utils/puppeteer-logic.ts;
 * src/scripts/inspectComposer.ts regenerates the evidence behind them.
 */
import type { ElementHandle, Page } from "puppeteer";
import type {
  IBrowserManager,
  IModelSelector,
  ModeOption,
  ModelOption,
  PickerCatalog,
  PickerOption,
  SearchOptions,
} from "../../types/index.js";
import { logInfo, logWarn } from "../../utils/logging.js";
import { readCatalog, updateCatalogModels, writeCatalog } from "../../utils/modelCatalog.js";
import { retryOperation } from "../../utils/puppeteer.js";
import {
  buttonLabelMatchesTarget,
  getModeButtonSelectors,
  getModelButtonSelectors,
  getPickerItemSelector,
  getPickerMenuSelectors,
  matchPickerLabel,
  NonRetryableError,
  normalizePickerLabel,
  parsePickerItemText,
  stripButtonBadges,
} from "../../utils/puppeteer-logic.js";
import { CONFIG } from "../config.js";
import { type IModeController, ModeController } from "./ModeController.js";

const MENU_ANIMATION_MS = 700;
const MENU_CLOSE_MS = 300;
const LIST_MAX_RETRIES = 3;
// Signed-out sessions still render a picker (with every entry locked), so a
// picker that is missing entirely usually means the composer failed to load or
// Perplexity changed its markup - sign-in is the likeliest fix, not the only one.
const LOGIN_HINT =
  "If you are not signed in, run `bun run login`; otherwise Perplexity's composer may have changed or failed to load.";

type Picker = "model" | "mode";

/** Waits around the picker's open/close animation. Overridable so tests don't sleep. */
export interface ModelSelectorTiming {
  menuAnimationMs: number;
  menuCloseMs: number;
}

export class ModelSelector implements IModelSelector {
  private readonly timing: ModelSelectorTiming;
  private readonly modeController: IModeController;

  constructor(
    private readonly browserManager: IBrowserManager,
    timing?: Partial<ModelSelectorTiming>,
    modeController?: IModeController,
  ) {
    this.timing = {
      menuAnimationMs: timing?.menuAnimationMs ?? MENU_ANIMATION_MS,
      menuCloseMs: timing?.menuCloseMs ?? MENU_CLOSE_MS,
    };
    this.modeController = modeController ?? new ModeController(this.timing);
  }

  // ─── Public API ─────────────────────────────────────────────────────

  async listOptions(): Promise<PickerCatalog> {
    if (!this.browserManager.isReady()) {
      await this.browserManager.initialize();
    }
    this.browserManager.resetIdleTimeout();

    try {
      // Same retry treatment a search gets: the first navigation after a cold
      // headless launch regularly needs a second attempt.
      const ctx = this.browserManager.getPuppeteerContext();
      const { models, modes } = await retryOperation(
        ctx,
        async () => {
          await this.browserManager.navigateToPerplexity();
          const page = this.browserManager.getPage();
          if (!page) throw new Error("Page not initialized");
          // The model list differs per mode (Computer shows its own), so read
          // it from plain Search - which is also the state every request resets to.
          await this.modeController.apply(page, undefined, false);
          return {
            models: await this.readPicker(page, "model"),
            modes: await this.modeController.readModes(page),
          };
        },
        LIST_MAX_RETRIES,
      );
      writeCatalog(models, modes);
      return { models, modes, stale: false, capturedAt: new Date().toISOString() };
    } catch (error) {
      const cached = readCatalog();
      if (cached) {
        logWarn("Falling back to cached model catalog:", {
          error: error instanceof Error ? error.message : String(error),
        });
        return {
          models: cached.models,
          modes: cached.modes,
          stale: true,
          capturedAt: cached.capturedAt,
        };
      }
      throw new Error(
        `Could not read Perplexity's model picker and no cached catalog is available. ${LOGIN_HINT} (cause: ${
          error instanceof Error ? error.message : String(error)
        })`,
      );
    }
  }

  /**
   * Reconcile both pickers with the request. Called before every search.
   *
   * Mode is applied first: switching it re-renders the model list. Outside
   * plain Search (Computer, Deep Research...) the picker offers a different
   * list headed "Default", so the model is only touched there when asked for.
   */
  async applySelection(options: SearchOptions = {}): Promise<void> {
    const page = this.browserManager.getPage();
    if (!page) throw new Error("Page not initialized");

    const mode = await this.modeController.apply(page, options.mode, !!options.mode);
    const plainSearch = normalizePickerLabel(mode) === normalizePickerLabel(CONFIG.DEFAULT_MODE_LABEL);
    if (plainSearch || options.model) {
      await this.reconcile(
        page,
        "model",
        options.model,
        plainSearch ? CONFIG.DEFAULT_MODEL_LABEL : "Default",
        !!options.model,
      );
    }
    if (options.thinking !== undefined) {
      await this.applyThinking(page, options.thinking);
    }
  }

  /**
   * Set the "Thinking" switch in the current model's submenu.
   *
   * Every named model has a submenu holding a Thinking menuitemcheckbox; "Best"
   * has none. Unlike the model, the switch does not survive a new thread (it
   * reads "on" again after navigation), so it is applied on every request
   * that asks for it.
   */
  private async applyThinking(page: Page, wanted: boolean): Promise<void> {
    const button = await this.findPickerButton(page, "model");
    if (!button) throw new NonRetryableError(`Could not find Perplexity's model picker. ${LOGIN_HINT}`);
    try {
      await button.click();
      await this.delay(this.timing.menuAnimationMs);
      const id = `pplx-current-${Date.now()}`;
      const tagged = await page.evaluate((tag: string) => {
        const current = Array.from(document.querySelectorAll('[role="menu"] [role="menuitemradio"]')).find(
          (item) => item.getAttribute("aria-checked") === "true",
        );
        if (!current || current.getAttribute("aria-haspopup") !== "menu") return false;
        current.setAttribute("data-pplx-target", tag);
        return true;
      }, id);
      if (!tagged) {
        throw new NonRetryableError(
          "The current model has no Thinking switch (\"Best\" never does). Pass a specific model with 'thinking'.",
        );
      }
      const item = await page.$(`[data-pplx-target="${id}"]`);
      await item?.hover();
      await item?.dispose();
      await this.delay(this.timing.menuAnimationMs);

      const switchId = `pplx-thinking-${Date.now()}`;
      const state = await page.evaluate((tag: string) => {
        const toggle = Array.from(document.querySelectorAll('[role="menuitemcheckbox"]')).find((el) =>
          ((el as HTMLElement).innerText ?? "").trim().toLowerCase().startsWith("thinking"),
        );
        if (!toggle) return null;
        toggle.setAttribute("data-pplx-target", tag);
        return toggle.getAttribute("aria-checked") === "true";
      }, switchId);
      if (state === null) throw new NonRetryableError("This model does not offer a Thinking switch.");
      if (state !== wanted) {
        const handle = await page.$(`[data-pplx-target="${switchId}"]`);
        await handle?.click();
        await handle?.dispose();
        await this.delay(this.timing.menuAnimationMs);
        const now = await page.evaluate((tag: string) => {
          const el = document.querySelector(`[data-pplx-target="${tag}"]`);
          return el ? el.getAttribute("aria-checked") === "true" : null;
        }, switchId);
        if (now !== null && now !== wanted) {
          throw new Error(`Tried to switch Thinking ${wanted ? "on" : "off"} but it did not change`);
        }
        logInfo(`Thinking switched ${wanted ? "on" : "off"} (verified: ${now === null ? "menu closed" : "yes"})`);
      }
    } finally {
      await this.closeMenu(page);
      await this.closeMenu(page);
      await button.dispose();
    }
  }

  // ─── Reconciliation ─────────────────────────────────────────────────

  private async reconcile(
    page: Page,
    picker: Picker,
    requested: string | undefined,
    defaultLabel: string,
    explicit: boolean,
  ): Promise<void> {
    const target = requested?.trim() || defaultLabel;

    const button = await this.findPickerButton(page, picker);
    if (!button) {
      // A missing picker must not break an ordinary search - but it must be
      // loud when the caller actually asked for something specific.
      if (explicit) {
        throw new NonRetryableError(await this.describeMissingPicker(page, picker));
      }
      logWarn(`${picker} picker not found; leaving Perplexity's current selection alone`);
      return;
    }

    const currentLabel = await this.readButtonLabel(page, button);
    if (currentLabel && buttonLabelMatchesTarget(currentLabel, target, defaultLabel)) {
      logInfo(`${picker} already set to "${currentLabel}"`);
      await button.dispose();
      return;
    }

    logInfo(`Switching ${picker} from "${currentLabel ?? "unknown"}" to "${target}"`);
    await this.selectFromPicker(page, button, picker, target, explicit);
    await button.dispose();
  }

  /**
   * Explain a missing picker accurately.
   *
   * Not every mode has a model picker - "Learn step by step" renders no model
   * button at all - so blaming a missing sign-in would send the caller off
   * fixing the wrong thing. If the mode picker is present we are demonstrably
   * signed in, and the mode is the reason.
   */
  private async describeMissingPicker(page: Page, picker: Picker): Promise<string> {
    if (picker === "mode") {
      return `Could not find Perplexity's mode picker. ${LOGIN_HINT}`;
    }

    const state = await this.modeController.apply(page, undefined, false).catch(() => null);
    if (!state) {
      return `Could not find Perplexity's model picker. ${LOGIN_HINT}`;
    }
    return `Could not find Perplexity's model picker. Some modes (for example "Learn Step by Step") have none, so 'model' cannot be set there; use "Search" or omit 'model'. ${LOGIN_HINT}`;
  }

  private async selectFromPicker(
    page: Page,
    button: ElementHandle<Element>,
    picker: Picker,
    target: string,
    explicit: boolean,
  ): Promise<void> {
    const options = await this.openAndRead(page, button);
    if (picker === "model") updateCatalogModels(options);
    const match = matchPickerLabel(target, options);

    if (match.status !== "ok") {
      await this.closeMenu(page);
      const available = options
        .filter((option) => option.available)
        .map((option) => option.label)
        .join(", ");
      if (match.status === "ambiguous") {
        throw new NonRetryableError(
          `"${target}" matches more than one ${picker}: ${match.labels.join(", ")}. Use the full name.`,
        );
      }
      // Resetting to the default is best-effort; if the default itself is gone
      // the page has changed shape and there is nothing safe to click.
      if (!explicit) {
        logWarn(`Default ${picker} "${target}" not present in picker; leaving selection as-is`);
        return;
      }
      throw new NonRetryableError(`Unknown ${picker} "${target}". Available: ${available || "(none found)"}`);
    }

    if (!match.option.available) {
      await this.closeMenu(page);
      throw new NonRetryableError(
        `"${match.option.label}" is not available on this Perplexity account${
          match.option.badges.length ? ` (requires ${match.option.badges.join("/")})` : ""
        }. Available: ${options
          .filter((option) => option.available)
          .map((option) => option.label)
          .join(", ")}`,
      );
    }

    const clicked = await this.clickItemByLabel(page, match.option.label);
    if (!clicked) {
      await this.closeMenu(page);
      throw new Error(`Could not click ${picker} entry "${match.option.label}"`);
    }

    await this.delay(this.timing.menuAnimationMs);
    // The menu stays open after a selection, so close it before anything tries
    // to type into the composer underneath.
    await this.closeMenu(page);

    const confirmed = await this.readButtonLabel(page, await this.findPickerButton(page, picker));
    if (
      confirmed &&
      !buttonLabelMatchesTarget(
        confirmed,
        match.option.label,
        picker === "model" ? CONFIG.DEFAULT_MODEL_LABEL : CONFIG.DEFAULT_MODE_LABEL,
      )
    ) {
      throw new Error(
        `Tried to select ${picker} "${match.option.label}" but the picker still reads "${confirmed}"`,
      );
    }
    logInfo(`${picker} set to "${match.option.label}"`);
  }

  // ─── Page interaction ───────────────────────────────────────────────

  private async readPicker(page: Page, picker: Picker): Promise<PickerOption[]> {
    const button = await this.findPickerButton(page, picker);
    if (!button) throw new Error(`Could not find the ${picker} picker button`);
    try {
      return await this.openAndRead(page, button);
    } finally {
      await this.closeMenu(page);
      await button.dispose();
    }
  }

  private async findPickerButton(
    page: Page,
    picker: Picker,
  ): Promise<ElementHandle<Element> | null> {
    const selectors = picker === "model" ? getModelButtonSelectors() : getModeButtonSelectors();
    for (const selector of selectors) {
      const visible = await this.visibleMatches(page, selector);
      if (visible.length === 0) continue;

      // The mode button is unambiguous - it is the only popup button carrying
      // aria-pressed. The model button is not: attach and "Project options"
      // have the identical shape, and which of them exists changes with the
      // current mode. So every model candidate is validated, including a lone
      // one; taking a single match on trust is exactly how the wrong button
      // gets driven.
      const chosen =
        picker === "model"
          ? await this.disambiguateModelButton(page, visible)
          : (visible.pop() as ElementHandle<Element>);

      for (const extra of visible) {
        if (extra !== chosen) await extra.dispose();
      }
      if (chosen) return chosen;
    }
    return null;
  }

  private async visibleMatches(page: Page, selector: string): Promise<ElementHandle<Element>[]> {
    const handles = await page.$$(selector);
    const visible: ElementHandle<Element>[] = [];
    for (const handle of handles) {
      const isVisible = await handle.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return !!(el as HTMLElement).offsetParent && rect.width > 0 && rect.height > 0;
      });
      if (isVisible) visible.push(handle);
      else await handle.dispose();
    }
    return visible;
  }

  /**
   * Pick the real model button out of several look-alike popup buttons.
   *
   * Cheap pass first: the button's label is either the "Model" placeholder or
   * the name of a model we already know about. Falling back to opening each
   * candidate and checking for radio entries - only the model picker offers
   * them, the attach menu is plain menuitems.
   */
  private async disambiguateModelButton(
    page: Page,
    candidates: ElementHandle<Element>[],
  ): Promise<ElementHandle<Element> | null> {
    const known = (readCatalog()?.models ?? []).map((model) => model.label);

    // Later candidates first: the model button sits after the attach button.
    const ordered = [...candidates].reverse();

    for (const candidate of ordered) {
      const label = await this.readButtonLabel(page, candidate);
      if (!label) continue;
      const normalized = normalizePickerLabel(stripButtonBadges(label));
      if (normalized === "model") return candidate;
      if (known.some((entry) => normalizePickerLabel(entry) === normalized)) return candidate;
    }

    for (const candidate of ordered) {
      const opensModelMenu = await this.menuHasRadioEntries(page, candidate);
      await this.closeMenu(page);
      if (opensModelMenu) return candidate;
    }

    // Returning null rather than a guess: driving the wrong menu would silently
    // run the query on the wrong model.
    return null;
  }

  private async menuHasRadioEntries(
    page: Page,
    button: ElementHandle<Element>,
  ): Promise<boolean> {
    try {
      await button.click();
      await this.delay(this.timing.menuAnimationMs);
      return await page.evaluate((menuSelectors: string[]) => {
        const isVisible = (el: Element) => {
          const rect = el.getBoundingClientRect();
          return !!(el as HTMLElement).offsetParent && rect.width > 0 && rect.height > 0;
        };
        for (const menuSelector of menuSelectors) {
          const menu = Array.from(document.querySelectorAll(menuSelector)).find(isVisible);
          if (!menu) continue;
          return !!menu.querySelector('[role="menuitemradio"]');
        }
        return false;
      }, getPickerMenuSelectors());
    } catch {
      return false;
    }
  }

  private async readButtonLabel(
    page: Page,
    button: ElementHandle<Element> | null,
  ): Promise<string | null> {
    if (!button) return null;
    try {
      // aria-label carries the full model name ("Claude Sonnet 5.5"); the
      // visible text is often shortened ("Sonnet 5.5") and never matches.
      return await button.evaluate((el) => {
        const aria = el.getAttribute("aria-label")?.trim();
        if (aria) return aria;
        return (el as HTMLElement).innerText?.trim() ?? "";
      });
    } catch {
      return null;
    }
  }

  /** Open the picker (real mouse input - Radix ignores synthetic clicks) and read its entries. */
  private async openAndRead(
    page: Page,
    button: ElementHandle<Element>,
  ): Promise<PickerOption[]> {
    const alreadyOpen = await button.evaluate(
      (el) => el.getAttribute("data-state") === "open" || el.getAttribute("aria-expanded") === "true",
    );
    if (!alreadyOpen) {
      await button.click();
      await this.delay(this.timing.menuAnimationMs);
    }

    const options = await page.evaluate(
      (menuSelectors: string[], itemSelector: string) => {
        const isVisible = (el: Element) => {
          const rect = el.getBoundingClientRect();
          return !!(el as HTMLElement).offsetParent && rect.width > 0 && rect.height > 0;
        };
        for (const menuSelector of menuSelectors) {
          const menu = Array.from(document.querySelectorAll(menuSelector)).find(isVisible);
          if (!menu) continue;
          return Array.from(menu.querySelectorAll(itemSelector)).map((item) => ({
            text: (item as HTMLElement).innerText ?? "",
            role: item.getAttribute("role") ?? "",
            checked: item.getAttribute("aria-checked") === "true",
          }));
        }
        return null;
      },
      getPickerMenuSelectors(),
      getPickerItemSelector(),
    );

    if (!options) throw new Error("Picker menu did not open");

    return options.map((raw) => {
      const parsed = parsePickerItemText(raw.text);
      const option: PickerOption = {
        label: parsed.label,
        badges: parsed.badges,
        selected: raw.checked,
        // Tier-locked entries render as a plain menuitem with no radio state.
        available: raw.role === "menuitemradio" || raw.role === "option",
      };
      if (parsed.description) option.description = parsed.description;
      return option;
    });
  }

  private async clickItemByLabel(page: Page, label: string): Promise<boolean> {
    const probeId = `pplx-target-${Date.now()}`;
    const tagged = await page.evaluate(
      (menuSelectors: string[], itemSelector: string, wanted: string, id: string) => {
        const isVisible = (el: Element) => {
          const rect = el.getBoundingClientRect();
          return !!(el as HTMLElement).offsetParent && rect.width > 0 && rect.height > 0;
        };
        for (const menuSelector of menuSelectors) {
          const menu = Array.from(document.querySelectorAll(menuSelector)).find(isVisible);
          if (!menu) continue;
          const match = Array.from(menu.querySelectorAll(itemSelector)).find(
            (item) => ((item as HTMLElement).innerText ?? "").split("\n")[0]?.trim() === wanted,
          );
          if (!match) return false;
          match.setAttribute("data-pplx-target", id);
          return true;
        }
        return false;
      },
      getPickerMenuSelectors(),
      getPickerItemSelector(),
      label,
      probeId,
    );

    if (!tagged) return false;

    const handle = await page.$(`[data-pplx-target="${probeId}"]`);
    if (!handle) return false;
    try {
      // Real mouse event: Radix menu items act on pointer events, not on a
      // synthetic HTMLElement.click().
      await handle.click();
      return true;
    } finally {
      await handle.evaluate((el) => el.removeAttribute("data-pplx-target")).catch(() => undefined);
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

export type { ModelOption, ModeOption };
