import { describe, expect, it, vi } from "vitest";

vi.mock("../../utils/logging.js", () => ({ logInfo: vi.fn(), logWarn: vi.fn(), logError: vi.fn() }));

/**
 * Fake composer mirroring the 2026-12 layout: a Search/Computer toggle, a "+"
 * listbox with Deep Research etc., and a removable chip for the chosen + mode.
 */
class FakeModes {
  pressed = "Search";
  chip: string | null = null;
  plusOpen = false;
  offered = ["Add images and files", "Deep Research", "Model Council", "Learn Step by Step", "Settings"];
  clicks: string[] = [];
}

function makePage(state: FakeModes) {
  let tagged: string | null = null;
  const click = (selector: string) => {
    state.clicks.push(selector);
    if (selector.includes("Add files")) state.plusOpen = true;
    const remove = /aria-label="Remove ([^"]+)"/.exec(selector);
    if (remove) state.chip = null;
    const toggle = /aria-pressed\]\[aria-label="([^"]+)"/.exec(selector);
    if (toggle?.[1]) state.pressed = toggle[1];
    if (selector.includes("data-pplx-target") && tagged) {
      state.chip = tagged;
      if (tagged === "Deep Research") state.pressed = "Computer";
      state.plusOpen = false;
    }
  };
  return {
    $: vi.fn(async (selector: string) => ({
      click: vi.fn(async () => click(selector)),
      dispose: vi.fn(async () => undefined),
    })),
    evaluate: vi.fn(async (_fn: unknown, ...args: unknown[]) => {
      if (Array.isArray(args[0]) && Array.isArray(args[1])) {
        return {
          toggles: ["Search", "Computer"].map((label) => ({ label, pressed: state.pressed === label })),
          chip: state.chip,
        };
      }
      if (Array.isArray(args[0])) {
        const wanted = args[0] as string[];
        return state.plusOpen ? state.offered.filter((o) => wanted.includes(o)) : [];
      }
      const label = args[0] as string;
      if (!state.plusOpen || !state.offered.includes(label)) return false;
      tagged = label;
      return true;
    }),
    keyboard: { press: vi.fn(async () => { state.plusOpen = false; }) },
  };
}

async function load() {
  const { ModeController } = await import("../../server/modules/ModeController.js");
  return new ModeController({ menuAnimationMs: 0, menuCloseMs: 0 });
}

describe("ModeController", () => {
  it("leaves plain Search alone", async () => {
    const state = new FakeModes();
    const controller = await load();
    await expect(controller.apply(makePage(state) as never, undefined, false)).resolves.toBe("Search");
    expect(state.clicks).toEqual([]);
  });

  it("adds a + menu mode as a chip, matching the name loosely", async () => {
    const state = new FakeModes();
    const controller = await load();
    await expect(controller.apply(makePage(state) as never, "deep research", true)).resolves.toBe("Deep Research");
    expect(state.chip).toBe("Deep Research");
  });

  it("removes a leftover chip and restores the Search toggle when no mode is asked for", async () => {
    const state = new FakeModes();
    state.chip = "Deep Research";
    state.pressed = "Computer";
    const controller = await load();
    await controller.apply(makePage(state) as never, undefined, false);
    expect(state.chip).toBeNull();
    expect(state.pressed).toBe("Search");
  });

  it("switches the toggle to Computer", async () => {
    const state = new FakeModes();
    const controller = await load();
    await controller.apply(makePage(state) as never, "Computer", true);
    expect(state.pressed).toBe("Computer");
  });

  it("rejects unknown modes with the list of valid ones", async () => {
    const controller = await load();
    await expect(controller.apply(makePage(new FakeModes()) as never, "Labs", true)).rejects.toThrow(
      /Unknown mode "Labs".*Deep Research/,
    );
  });

  it("lists toggles and + modes, flagging Computer as credit-billed", async () => {
    const state = new FakeModes();
    const controller = await load();
    const modes = await controller.readModes(makePage(state) as never);
    expect(modes.map((m) => m.label)).toEqual(["Search", "Computer", "Deep Research", "Model Council", "Learn Step by Step"]);
    expect(modes.find((m) => m.label === "Computer")?.badges).toEqual(["Credits"]);
    expect(modes.find((m) => m.label === "Search")?.selected).toBe(true);
  });
});
