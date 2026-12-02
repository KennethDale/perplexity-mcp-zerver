import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The picker lives behind real Radix markup, so these tests drive a fake page
 * that mirrors the shape captured by src/scripts/inspectComposer.ts:
 *   - the picker button's label tracks the current selection
 *   - selectable entries are role="menuitemradio", locked ones role="menuitem"
 *   - the menu does not close on its own after a selection
 */

vi.mock("../../utils/logging.js", () => ({
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("../../utils/puppeteer.js", () => ({
  retryOperation: vi.fn().mockImplementation(async (_ctx: unknown, fn: () => unknown) => fn()),
}));

const readCatalogMock = vi.fn();
const writeCatalogMock = vi.fn();
const updateCatalogModelsMock = vi.fn();
vi.mock("../../utils/modelCatalog.js", () => ({
  readCatalog: () => readCatalogMock(),
  writeCatalog: (models: unknown, modes: unknown) => writeCatalogMock(models, modes),
  updateCatalogModels: (models: unknown) => updateCatalogModelsMock(models),
}));

interface FakeEntry {
  label: string;
  badges?: string[];
  description?: string;
  locked?: boolean;
}

/**
 * Minimal stand-in for the composer. Tracks which entry is selected per picker
 * and which menu is currently open, so click-to-select can be asserted.
 */
class FakeComposer {
  public menuOpened = 0;
  public openPicker: "model" | "mode" | null = null;

  constructor(
    public models: FakeEntry[],
    public modes: FakeEntry[],
    public selected: { model: string; mode: string },
    public missingPickers: ("model" | "mode")[] = [],
  ) {}

  entriesFor(picker: "model" | "mode"): FakeEntry[] {
    return picker === "model" ? this.models : this.modes;
  }

  /** The model button reads "Model" while the default is active. */
  buttonLabel(picker: "model" | "mode"): string {
    const current = this.selected[picker];
    if (picker === "model" && current === "Best") return "Model";
    return current;
  }
}

function makeHandle(composer: FakeComposer, picker: "model" | "mode") {
  return {
    evaluate: vi.fn(async (fn: (el: unknown) => unknown) => {
      // Two distinct evaluate() shapes are used against the button: a
      // visibility probe, a state probe, and a label read. Emulate the DOM
      // surface each of them touches.
      const el = {
        getBoundingClientRect: () => ({ width: 100, height: 30 }),
        offsetParent: {},
        innerText: composer.buttonLabel(picker),
        getAttribute: (name: string) => {
          if (name === "data-state") return composer.openPicker === picker ? "open" : "closed";
          if (name === "aria-expanded") return composer.openPicker === picker ? "true" : "false";
          if (name === "aria-label") return composer.buttonLabel(picker);
          return null;
        },
      };
      return fn(el);
    }),
    click: vi.fn(async () => {
      composer.openPicker = picker;
      composer.menuOpened += 1;
    }),
    dispose: vi.fn(async () => undefined),
  };
}

/**
 * A composer button that looks like the model picker (visible, aria-haspopup,
 * no aria-pressed) but opens a menu with no radio entries - i.e. attach or
 * "Project options".
 */
function makeDecoyHandle() {
  return {
    evaluate: vi.fn(async (fn: (el: unknown) => unknown) => {
      const el = {
        getBoundingClientRect: () => ({ width: 100, height: 30 }),
        offsetParent: {},
        innerText: "Project options",
        getAttribute: (name: string) => (name === "aria-label" ? "Project options" : "closed"),
      };
      return fn(el);
    }),
    // Clicking the decoy opens nothing the selector recognises: openPicker
    // stays null, so the radio probe reports false.
    click: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
  };
}

function makePage(composer: FakeComposer) {
  const page = {
    $$: vi.fn(async (selector: string) => {
      // The real selectors differ only in how they treat aria-pressed: the mode
      // button has it, the model button is explicitly :not() it.
      const resolved: "model" | "mode" = selector.includes(":not([aria-pressed])")
        ? "model"
        : selector.includes("[aria-pressed]")
          ? "mode"
          : "model";
      if (composer.missingPickers.includes(resolved)) return [];
      return [makeHandle(composer, resolved)];
    }),
    $: vi.fn(async (selector: string) => {
      // Used for the tagged click target during selection.
      const match = /data-pplx-target="([^"]+)"/.exec(selector);
      if (!match) return null;
      const pending = pendingTarget;
      if (!pending) return null;
      return {
        click: vi.fn(async () => {
          composer.selected[pending.picker] = pending.label;
        }),
        evaluate: vi.fn(async () => undefined),
        dispose: vi.fn(async () => undefined),
      };
    }),
    evaluate: vi.fn(async (fn: unknown, ...args: unknown[]) => {
      // The three page-level evaluate() calls are told apart by arity:
      //   1 arg  -> "does this menu contain radio entries?" (button probe)
      //   2 args -> read all entries
      //   4 args -> tag the click target
      const picker = composer.openPicker;
      if (!picker) return args.length === 1 ? false : null;
      const entries = composer.entriesFor(picker);
      if (args.length === 1) {
        return entries.some((entry) => !entry.locked);
      }
      if (args.length === 4) {
        const wanted = args[2] as string;
        const found = entries.find((entry) => entry.label === wanted);
        if (!found) return false;
        pendingTarget = { picker, label: found.label };
        return true;
      }
      return entries.map((entry) => ({
        text: [entry.label, ...(entry.badges ?? []), entry.description ?? ""]
          .filter(Boolean)
          .join("\n"),
        role: entry.locked ? "menuitem" : "menuitemradio",
        checked: composer.selected[picker] === entry.label,
      }));
    }),
    keyboard: {
      press: vi.fn(async () => {
        composer.openPicker = null;
      }),
    },
  };
  return page;
}

/**
 * Modes are driven by ModeController (its own tests cover the DOM); here a
 * stand-in tracks the composer's mode so model behaviour can be asserted.
 */
function makeModeController(composer: FakeComposer) {
  return {
    apply: vi.fn(async (_page: unknown, requested: string | undefined, explicit: boolean) => {
      const target = requested ?? "Search";
      if (composer.missingPickers.includes("mode")) {
        if (explicit) throw new Error("Could not find Perplexity's mode controls. Run `bun run login`.");
        return target;
      }
      composer.selected.mode = target;
      return target;
    }),
    readModes: vi.fn(async () =>
      composer.modes.map((m) => ({
        label: m.label,
        badges: [],
        selected: composer.selected.mode === m.label,
        available: true,
      })),
    ),
  };
}

let pendingTarget: { picker: "model" | "mode"; label: string } | null = null;

function makeBrowserManager(page: unknown) {
  return {
    initialize: vi.fn(async () => undefined),
    navigateToPerplexity: vi.fn(async () => undefined),
    waitForSearchInput: vi.fn(async () => "[role=textbox]"),
    checkForCaptcha: vi.fn(async () => false),
    performRecovery: vi.fn(async () => undefined),
    isReady: vi.fn(() => true),
    cleanup: vi.fn(async () => undefined),
    getPage: vi.fn(() => page),
    getBrowser: vi.fn(() => null),
    resetIdleTimeout: vi.fn(),
    getPuppeteerContext: vi.fn(() => ({}) as never),
  };
}

const DEFAULT_MODELS: FakeEntry[] = [
  { label: "Best", description: "Selects the best available model" },
  { label: "Claude Sonnet 5" },
  { label: "Claude Opus 5", badges: ["Max"], locked: true },
  { label: "Grok 4.5" },
];

const DEFAULT_MODES: FakeEntry[] = [
  { label: "Search" },
  { label: "Deep research" },
  { label: "Learn step by step" },
];

/** The real waits exist for Radix's open/close animation; nothing animates here. */
const NO_WAIT = { menuAnimationMs: 0, menuCloseMs: 0 };

async function loadModelSelector() {
  const { ModelSelector } = await import("../../server/modules/ModelSelector.js");
  return ModelSelector;
}

describe("ModelSelector", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pendingTarget = null;
    readCatalogMock.mockReturnValue(null);
  });

  describe("applySelection", () => {
    it("does not open the menu when both pickers already match the defaults", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await selector.applySelection({});

      expect(composer.menuOpened).toBe(0);
      expect(composer.selected.model).toBe("Best");
    });

    it("resets to Best when no model is requested but another is selected", async () => {
      // Perplexity persists the model across restarts, so an unspecified
      // request must actively reset rather than inherit.
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Grok 4.5",
        mode: "Search",
      });
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await selector.applySelection({});

      expect(composer.selected.model).toBe("Best");
      expect(composer.menuOpened).toBeGreaterThan(0);
    });

    it("selects a requested model, matching case and punctuation loosely", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await selector.applySelection({ model: "claude-sonnet-5" });

      expect(composer.selected.model).toBe("Claude Sonnet 5");
    });

    it("closes the menu after selecting, since Perplexity leaves it open", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await selector.applySelection({ model: "Grok 4.5" });

      expect(page.keyboard.press).toHaveBeenCalledWith("Escape");
      expect(composer.openPicker).toBeNull();
    });

    it("errors with the available names when the model is unknown", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await expect(selector.applySelection({ model: "gpt-9" })).rejects.toThrow(
        /Unknown model.*Claude Sonnet 5/s,
      );
    });

    it("errors when the model exists but is locked to a higher tier", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await expect(selector.applySelection({ model: "Claude Opus 5" })).rejects.toThrow(
        /not available on this Perplexity account.*Max/s,
      );
      expect(composer.selected.model).toBe("Best");
    });

    it("mentions picker-less modes, not just the login, when only the model picker is absent", async () => {
      // "Learn step by step" renders no model button at all; telling the caller
      // to sign in would send them fixing the wrong thing.
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Learn step by step",
      });
      composer.missingPickers = ["model"];
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await expect(
        selector.applySelection({ model: "Grok 4.5", mode: "Learn step by step" }),
      ).rejects.toThrow(/Learn Step by Step.*cannot be set there/s);
    });

    it("points at the login script when no picker at all is present", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      composer.missingPickers = ["model", "mode"];
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await expect(selector.applySelection({ model: "Grok 4.5" })).rejects.toThrow(/bun run login/);
    });

    it("ignores look-alike popup buttons whose menu has no selectable entries", async () => {
      // Regression: the composer renders other aria-haspopup buttons with the
      // same shape (attach, "Project options") and their labels change with the
      // active mode, so a lone candidate was being driven on trust - switching
      // the wrong menu and leaving the model untouched.
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Grok 4.5",
        mode: "Search",
      });
      const page = makePage(composer);
      // Decoy resolves first; only the real picker exposes menuitemradio.
      page.$$ = vi.fn(async (selector: string) => {
        if (selector.includes("[aria-pressed]") && !selector.includes(":not(")) {
          return [makeHandle(composer, "mode")];
        }
        // Decoy last on purpose: "take the last visible match" was the old
        // heuristic, so this ordering is what it got wrong.
        return [makeHandle(composer, "model"), makeDecoyHandle()];
      }) as never;

      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await selector.applySelection({});

      expect(composer.selected.model).toBe("Best");
    });

    it("does not break an ordinary search when the picker is missing", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      composer.missingPickers = ["model", "mode"];
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await expect(selector.applySelection({})).resolves.toBeUndefined();
    });
  });

  describe("listOptions", () => {
    it("reports availability from the entry role and caches the result", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      const catalog = await selector.listOptions();

      expect(catalog.stale).toBe(false);
      expect(catalog.models.map((m) => m.label)).toContain("Claude Sonnet 5");
      const locked = catalog.models.find((m) => m.label === "Claude Opus 5");
      expect(locked?.available).toBe(false);
      expect(locked?.badges).toEqual(["Max"]);
      expect(catalog.models.find((m) => m.label === "Best")?.selected).toBe(true);
      expect(writeCatalogMock).toHaveBeenCalled();
    });

    it("falls back to the cached catalog when the picker cannot be read", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      composer.missingPickers = ["model", "mode"];
      readCatalogMock.mockReturnValue({
        version: 1,
        capturedAt: "2026-01-01T00:00:00.000Z",
        models: [{ label: "Best", badges: [], selected: true, available: true }],
        modes: [{ label: "Search", badges: [], selected: true, available: true }],
      });
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      const catalog = await selector.listOptions();

      expect(catalog.stale).toBe(true);
      expect(catalog.models[0]?.label).toBe("Best");
    });

    it("points at the login script when there is neither a picker nor a cache", async () => {
      const composer = new FakeComposer(DEFAULT_MODELS, DEFAULT_MODES, {
        model: "Best",
        mode: "Search",
      });
      composer.missingPickers = ["model", "mode"];
      readCatalogMock.mockReturnValue(null);
      const page = makePage(composer);
      const ModelSelector = await loadModelSelector();
      const selector = new ModelSelector(makeBrowserManager(page) as never, NO_WAIT, makeModeController(composer) as never);

      await expect(selector.listOptions()).rejects.toThrow(/bun run login/);
    });
  });
});
