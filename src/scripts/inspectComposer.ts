#!/usr/bin/env node
/**
 * Composer DOM discovery script
 *
 * Perplexity's model picker and mode switcher only render for a logged-in
 * account, so their markup can't be checked into this repo or asserted in the
 * mocked unit tests. This script drives the real persistent profile and dumps
 * the composer's structure so the selector constants in puppeteer-logic.ts can
 * be written against actual markup instead of guesses.
 *
 * Usage: bun run inspect [--out <path>] [--headless]
 *
 * The dump can contain account identifiers - it is written outside the repo by
 * default and must not be committed.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import puppeteer from "puppeteer";
import { CONFIG } from "../server/config.js";
import { describeBrowserLaunchFailure, getSearchInputSelectors } from "../utils/puppeteer-logic.js";

const PERPLEXITY_URL = "https://www.perplexity.ai";

/** Serialisable snapshot of one element, enough to author a selector from. */
interface ElementSnapshot {
  tag: string;
  text: string;
  attributes: Record<string, string>;
  ariaHasPopup: string | null;
  ariaExpanded: string | null;
  ariaChecked: string | null;
  dataState: string | null;
  testId: string | null;
}

interface MenuSnapshot {
  openedBy: string;
  menuSelector: string | null;
  menuHtml: string;
  items: ElementSnapshot[];
}

interface Dump {
  capturedAt: string;
  url: string;
  loggedIn: boolean | null;
  composerSelector: string | null;
  composerHtml: string;
  toolbarButtons: ElementSnapshot[];
  menus: MenuSnapshot[];
}

declare global {
  interface Window {
    __pplxInspect: {
      snapshot: (el: Element) => ElementSnapshot;
      tag: (el: Element, id: number) => string;
      isVisible: (el: Element) => boolean;
    };
  }
}

function parseArgs(argv: string[]): {
  out: string;
  headless: boolean;
  select: string | null;
  setMode: string | null;
} {
  const outIndex = argv.indexOf("--out");
  const out =
    outIndex !== -1 && argv[outIndex + 1]
      ? (argv[outIndex + 1] as string)
      : join(tmpdir(), "perplexity-composer-dump.json");
  const selectIndex = argv.indexOf("--select");
  const select = selectIndex !== -1 ? (argv[selectIndex + 1] ?? null) : null;
  const setModeIndex = argv.indexOf("--set-mode");
  const setMode = setModeIndex !== -1 ? (argv[setModeIndex + 1] ?? null) : null;
  return { out, headless: argv.includes("--headless"), select, setMode };
}

/**
 * Everything below runs inside the page. Kept as a single injected function so
 * the snapshot logic lives in one place rather than being split across
 * evaluate() calls.
 */
const PAGE_HELPERS = `
  (() => {
    if (window.__pplxInspect) return;
    const snapshot = (el) => {
      const attributes = {};
      for (const attr of Array.from(el.attributes)) attributes[attr.name] = attr.value;
      return {
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.textContent || "").trim().slice(0, 200),
        attributes,
        ariaHasPopup: el.getAttribute("aria-haspopup"),
        ariaExpanded: el.getAttribute("aria-expanded"),
        ariaChecked: el.getAttribute("aria-checked"),
        dataState: el.getAttribute("data-state"),
        testId: el.getAttribute("data-testid"),
      };
    };
    // Tagging the element beats computing a path: React re-renders shuffle the
    // tree, but the attribute rides along with the element it was set on.
    const tag = (el, id) => {
      el.setAttribute("data-pplx-probe", String(id));
      return String(id);
    };
    const isVisible = (el) => {
      const rect = el.getBoundingClientRect();
      return !!el.offsetParent && rect.width > 0 && rect.height > 0;
    };
    window.__pplxInspect = { snapshot, tag, isVisible };
  })();
`;

async function main() {
  const { out, headless, select, setMode } = parseArgs(process.argv.slice(2));
  console.log("🔍 Perplexity composer inspector\n");
  console.log(`📂 Profile: ${CONFIG.BROWSER_DATA_DIR}`);
  console.log(`📝 Dump:    ${out}\n`);

  if (!existsSync(puppeteer.executablePath())) {
    const guidance = describeBrowserLaunchFailure(
      new Error(`Could not find Chrome at ${puppeteer.executablePath()}`),
    );
    console.error(`\n❌ ${guidance ?? "Chrome is not installed."}\n`);
    process.exit(1);
  }

  // Same minimal, UI-safe arg set as login.ts - the server's aggressive flag
  // list is tuned for headless scraping and distorts the composer layout.
  let browser: import("puppeteer").Browser;
  try {
    browser = await puppeteer.launch({
      headless,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-infobars",
        "--window-size=1280,900",
        "--disable-blink-features=AutomationControlled",
        "--disable-web-security",
        "--disable-features=IsolateOrigins,site-per-process",
      ],
      userDataDir: CONFIG.BROWSER_DATA_DIR,
      ignoreDefaultArgs: ["--enable-automation"],
    });
  } catch (err) {
    const guidance = describeBrowserLaunchFailure(err);
    if (guidance) {
      console.error(`\n❌ ${guidance}\n`);
      process.exit(1);
    }
    throw err;
  }

  const pages = await browser.pages();
  const page = pages[0] ?? (await browser.newPage());
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  await page.setUserAgent(CONFIG.USER_AGENT);
  page.setDefaultNavigationTimeout(CONFIG.PAGE_TIMEOUT);

  console.log("📍 Navigating...");
  await page.goto(PERPLEXITY_URL, { waitUntil: "domcontentloaded", timeout: CONFIG.PAGE_TIMEOUT });

  // Give the SPA time to hydrate the composer toolbar - the textarea appears
  // well before the model/mode controls do.
  await new Promise((resolve) => setTimeout(resolve, 8000));

  await page.evaluate(PAGE_HELPERS);

  // Switching mode re-renders the composer toolbar, which is where the model
  // picker was found to go missing. Do it before the snapshot so the dump
  // reflects the post-switch layout.
  if (setMode) {
    console.log(`🔀 Switching mode to "${setMode}" first...\n`);
    const modeBtn = await page.$('button[aria-haspopup="menu"][aria-pressed]');
    if (!modeBtn) {
      console.log("   ⚠️  mode button not found");
    } else {
      await modeBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const tagged = await page.evaluate((wanted: string) => {
        const isVisible = (el: Element) => {
          const rect = el.getBoundingClientRect();
          return !!(el as HTMLElement).offsetParent && rect.width > 0 && rect.height > 0;
        };
        const menu = Array.from(document.querySelectorAll('[role="menu"]')).find(isVisible);
        if (!menu) return false;
        const item = Array.from(
          menu.querySelectorAll('[role="menuitemradio"], [role="menuitem"]'),
        ).find(
          (el) =>
            ((el as HTMLElement).innerText.split("\n")[0] ?? "").trim().toLowerCase() ===
            wanted.toLowerCase(),
        );
        if (!item) return false;
        item.setAttribute("data-pplx-mode-target", "1");
        return true;
      }, setMode);
      if (!tagged) {
        console.log(`   ⚠️  mode "${setMode}" not found in menu`);
      } else {
        const itemHandle = await page.$('[data-pplx-mode-target="1"]');
        await itemHandle?.click();
        await new Promise((resolve) => setTimeout(resolve, 2000));
        await page.keyboard.press("Escape");
        await new Promise((resolve) => setTimeout(resolve, 1000));
        console.log(`   ✅ switched to "${setMode}"\n`);
      }
    }
  }

  const dump: Dump = {
    capturedAt: new Date().toISOString(),
    url: page.url(),
    loggedIn: null,
    composerSelector: null,
    composerHtml: "",
    toolbarButtons: [],
    menus: [],
  };

  dump.loggedIn = await page.evaluate(() => {
    const text = document.body.innerText;
    const hasSignIn = /\bsign\s?up\b|\blog\s?in\b|\bsign\s?in\b/i.test(text);
    const hasAccount = !!document.querySelector(
      '[data-testid*="avatar" i], [aria-label*="account" i], img[alt*="avatar" i]',
    );
    return hasAccount || !hasSignIn;
  });
  console.log(`🔐 Appears logged in: ${dump.loggedIn}`);

  // Resolve the composer the same way the server does, then walk up to the
  // container that holds the toolbar buttons.
  for (const selector of getSearchInputSelectors()) {
    const found = await page.$(selector);
    if (found) {
      dump.composerSelector = selector;
      break;
    }
  }
  if (!dump.composerSelector) {
    console.error("❌ No composer input found - is the page logged in and loaded?");
    await page.screenshot({ path: `${out}.png`, fullPage: true });
    console.error(`   Screenshot: ${out}.png`);
    await browser.close();
    process.exit(1);
  }
  console.log(`✅ Composer input: ${dump.composerSelector}`);

  const composer = await page.evaluate((sel) => {
    const input = document.querySelector(sel);
    if (!input) return { html: "", buttons: [] as unknown[] };
    let container: HTMLElement | null = input.closest("form");
    if (!container) {
      container = input.parentElement;
      for (let i = 0; i < 3 && container?.parentElement; i++) container = container.parentElement;
    }
    if (!container) return { html: "", buttons: [] as unknown[] };
    const inspect = window.__pplxInspect;
    const buttons = Array.from(
      container.querySelectorAll('button, [role="button"], [role="tab"], [role="radio"]'),
    ).map((el, i) => ({
      ...inspect.snapshot(el),
      probeId: inspect.tag(el, i),
      visible: inspect.isVisible(el),
    }));
    return { html: container.outerHTML, buttons };
  }, dump.composerSelector);

  dump.composerHtml = composer.html;
  dump.toolbarButtons = composer.buttons as ElementSnapshot[];
  console.log(`✅ Composer container: ${composer.html.length} chars`);
  console.log(`✅ Toolbar controls: ${dump.toolbarButtons.length}\n`);

  type Probe = ElementSnapshot & { probeId?: string; visible?: boolean };

  for (const button of dump.toolbarButtons as Probe[]) {
    const label = button.text || button.attributes["aria-label"] || button.testId || "(unlabelled)";
    console.log(
      `   • ${button.tag} "${label}" haspopup=${button.ariaHasPopup} visible=${button.visible} pressed=${button.attributes["aria-pressed"] ?? "-"}`,
    );
  }
  console.log("");

  // Click every control that could plausibly open a picker and record whatever
  // popup appears. Buttons that submit or navigate are excluded by requiring a
  // popup affordance or a picker-ish label. Hidden duplicates (the responsive
  // composer renders twice) are skipped - clicking them does nothing.
  const candidates = (dump.toolbarButtons as Probe[]).filter((b) => {
    if (b.visible === false) return false;
    const label = `${b.text} ${b.attributes["aria-label"] ?? ""} ${b.testId ?? ""}`.toLowerCase();
    if (b.ariaHasPopup) return true;
    // biome-ignore lint/complexity/useLiteralKeys: noPropertyAccessFromIndexSignature requires bracket access
    const role = b.attributes["role"];
    if (role === "tab" || role === "radio") return true;
    return /model|best|auto|sonar|gpt|claude|gemini|grok|search|research|labs|mode/.test(label);
  });

  console.log(`🖱  Probing ${candidates.length} candidate control(s)...\n`);

  for (const candidate of candidates) {
    const label =
      candidate.text || candidate.attributes["aria-label"] || candidate.testId || candidate.probeId || "?";
    try {
      // Must be a real CDP mouse event: Radix menus open on pointerdown, which
      // a synthetic HTMLElement.click() never dispatches.
      const handle = await page.$(`[data-pplx-probe="${candidate.probeId}"]`);
      if (!handle) {
        console.log(`   ⚠️  ${label}: element no longer resolvable`);
        continue;
      }
      await handle.click();

      await new Promise((resolve) => setTimeout(resolve, 1200));

      const menu = await page.evaluate(() => {
        const inspect = window.__pplxInspect;
        const menuSelectors = [
          '[role="menu"]',
          '[role="listbox"]',
          "[data-radix-popper-content-wrapper]",
          '[role="dialog"]',
        ];
        for (const sel of menuSelectors) {
          const el = Array.from(document.querySelectorAll(sel)).find((c) => inspect.isVisible(c));
          if (!el) continue;
          const items = Array.from(
            el.querySelectorAll(
              '[role="menuitem"], [role="option"], [role="menuitemradio"], [role="menuitemcheckbox"]',
            ),
          ).map((item) => inspect.snapshot(item));
          // Some menus use plain buttons rather than menuitem roles.
          if (items.length === 0) {
            for (const btn of Array.from(el.querySelectorAll("button"))) {
              items.push(inspect.snapshot(btn));
            }
          }
          return { menuSelector: sel, menuHtml: el.outerHTML, items };
        }
        return null;
      });

      if (menu) {
        dump.menus.push({ openedBy: label, ...menu });
        console.log(`   ✅ ${label}: opened ${menu.menuSelector} with ${menu.items.length} item(s)`);
        for (const item of menu.items.slice(0, 30)) {
          const flags = [
            item.ariaChecked ? `checked=${item.ariaChecked}` : "",
            item.dataState ? `state=${item.dataState}` : "",
          ]
            .filter(Boolean)
            .join(" ");
          console.log(`        - "${item.text.replace(/\n/g, " | ")}" ${flags}`);
        }
      } else {
        console.log(`   ➖ ${label}: no popup detected`);
      }

      await page.keyboard.press("Escape");
      await new Promise((resolve) => setTimeout(resolve, 500));
    } catch (err) {
      console.log(`   ❌ ${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Most model entries are themselves submenu triggers (aria-haspopup + an
  // aria-controls id), and the "Max" ones are plain menuitems with no radio
  // state - meaning they cannot be chosen at the top level at all. Reopen each
  // picker and hover every such entry to capture what is actually selectable.
  for (const triggerLabel of ["Model", "Search"]) {
    const trigger = (dump.toolbarButtons as Probe[]).find(
      (b) => b.attributes["aria-label"] === triggerLabel || b.text === triggerLabel,
    );
    if (!trigger?.probeId) continue;

    console.log(`\n🔬 Submenus under "${triggerLabel}"\n`);
    const handle = await page.$(`[data-pplx-probe="${trigger.probeId}"]`);
    if (!handle) continue;
    await handle.click();
    await new Promise((resolve) => setTimeout(resolve, 1200));

    const items = await page.evaluate(() => {
      const inspect = window.__pplxInspect;
      const menu = Array.from(document.querySelectorAll('[role="menu"]')).find((m) =>
        inspect.isVisible(m),
      );
      if (!menu) return [];
      return Array.from(
        menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]'),
      ).map((el, i) => ({
        label: (el as HTMLElement).innerText.split("\n")[0] ?? "",
        controls: el.getAttribute("aria-controls"),
        probeId: inspect.tag(el, 1000 + i),
      }));
    });

    for (const item of items) {
      if (!item.controls) {
        console.log(`   • "${item.label}" — no submenu (directly selectable)`);
        continue;
      }
      const itemHandle = await page.$(`[data-pplx-probe="${item.probeId}"]`);
      if (!itemHandle) continue;
      await itemHandle.hover();
      await new Promise((resolve) => setTimeout(resolve, 900));

      const sub = await page.evaluate((id) => {
        const inspect = window.__pplxInspect;
        const el = document.getElementById(id);
        if (!el) return null;
        const entries = Array.from(
          el.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"]'),
        ).map((c) => inspect.snapshot(c));
        return { html: el.outerHTML, entries };
      }, item.controls);

      if (!sub) {
        console.log(`   • "${item.label}" — submenu ${item.controls} not rendered`);
        continue;
      }
      console.log(`   • "${item.label}" — submenu with ${sub.entries.length} entry(ies):`);
      for (const entry of sub.entries) {
        // biome-ignore lint/complexity/useLiteralKeys: noPropertyAccessFromIndexSignature requires bracket access
        const entryRole = entry.attributes["role"];
        console.log(
          `        → "${entry.text.replace(/\n/g, " | ")}" role=${entryRole} checked=${entry.ariaChecked}`,
        );
      }
      dump.menus.push({
        openedBy: `${triggerLabel} › ${item.label}`,
        menuSelector: `#${item.controls}`,
        menuHtml: sub.html,
        entries: sub.entries,
      } as MenuSnapshot & { entries: ElementSnapshot[] });
    }

    await page.keyboard.press("Escape");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  // --select proves the interaction actually works end to end: menu items are
  // menuitemradio yet also carry aria-haspopup, so a click could plausibly open
  // the description panel instead of selecting. Verify, don't assume.
  if (select) {
    console.log(`\n🎯 Selecting model "${select}"\n`);
    const modelBtn = (dump.toolbarButtons as Probe[]).find(
      (b) => b.attributes["aria-label"] === "Model",
    );
    const btnHandle = modelBtn?.probeId
      ? await page.$(`[data-pplx-probe="${modelBtn.probeId}"]`)
      : null;
    if (!btnHandle) {
      console.log("   ❌ Model button not resolvable");
    } else {
      await btnHandle.click();
      await new Promise((resolve) => setTimeout(resolve, 1200));

      const target = await page.evaluate((wanted) => {
        const inspect = window.__pplxInspect;
        const menu = Array.from(document.querySelectorAll('[role="menu"]')).find((m) =>
          inspect.isVisible(m),
        );
        if (!menu) return null;
        const items = Array.from(menu.querySelectorAll('[role="menuitemradio"], [role="menuitem"]'));
        const match = items.find(
          (el) =>
            ((el as HTMLElement).innerText.split("\n")[0] ?? "").trim().toLowerCase() ===
            wanted.trim().toLowerCase(),
        );
        if (!match) return null;
        return { probeId: inspect.tag(match, 2000), role: match.getAttribute("role") };
      }, select);

      if (!target) {
        console.log(`   ❌ "${select}" not found in menu`);
      } else {
        console.log(`   found role=${target.role}`);
        const itemHandle = await page.$(`[data-pplx-probe="${target.probeId}"]`);
        await itemHandle?.click();
        await new Promise((resolve) => setTimeout(resolve, 2000));

        const after = await page.evaluate(() => {
          const inspect = window.__pplxInspect;
          const btn = document.querySelector<HTMLElement>('button[aria-label="Model"]');
          const openMenu = Array.from(document.querySelectorAll('[role="menu"]')).find((m) =>
            inspect.isVisible(m),
          );
          return {
            buttonText: btn ? btn.innerText.trim() : null,
            buttonState: btn?.getAttribute("data-state") ?? null,
            menuStillOpen: !!openMenu,
          };
        });
        console.log(`   after click: buttonText=${JSON.stringify(after.buttonText)}`);
        console.log(`   after click: data-state=${after.buttonState} menuOpen=${after.menuStillOpen}`);

        // Reopen and read back which entry is checked - the authoritative proof.
        if (!after.menuStillOpen) {
          const reopen = await page.$('button[aria-label="Model"]');
          await reopen?.click();
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
        const checked = await page.evaluate(() => {
          const inspect = window.__pplxInspect;
          const menu = Array.from(document.querySelectorAll('[role="menu"]')).find((m) =>
            inspect.isVisible(m),
          );
          if (!menu) return null;
          const el = menu.querySelector('[aria-checked="true"]');
          return el ? ((el as HTMLElement).innerText.split("\n")[0] ?? "").trim() : null;
        });
        console.log(`   checked entry is now: ${JSON.stringify(checked)}`);
        await page.keyboard.press("Escape");
      }
    }
  }

  const outDir = dirname(out);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  writeFileSync(out, JSON.stringify(dump, null, 2), "utf-8");
  await page.screenshot({ path: `${out}.png`, fullPage: false });

  console.log(`\n✅ Dump written to ${out}`);
  console.log(`🖼  Screenshot at ${out}.png`);

  await browser.close();
}

main().catch((error) => {
  console.error("❌ Inspection failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
