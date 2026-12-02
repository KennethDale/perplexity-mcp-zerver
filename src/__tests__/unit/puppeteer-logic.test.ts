import { describe, expect, it } from "vitest";

describe("Puppeteer Logic Utilities", () => {
  describe("Error Analysis Functions", () => {
    it("should detect timeout errors", async () => {
      const { analyzeError } = await import("../../utils/puppeteer-logic.js");

      const timeoutError = new Error("Navigation timeout of 30000 ms exceeded");
      const analysis = analyzeError(timeoutError);

      expect(analysis.isTimeout).toBe(true);
    });

    it("should detect navigation errors", async () => {
      const { analyzeError } = await import("../../utils/puppeteer-logic.js");

      const navError = new Error("net::ERR_NAME_NOT_RESOLVED");
      const analysis = analyzeError(navError);

      expect(analysis.isConnection).toBe(true);
    });

    it("should detect connection errors", async () => {
      const { analyzeError } = await import("../../utils/puppeteer-logic.js");

      const connError = new Error("net::ERR_CONNECTION_REFUSED");
      const analysis = analyzeError(connError);

      expect(analysis.isConnection).toBe(true);
    });

    it("should detect detached frame errors", async () => {
      const { analyzeError } = await import("../../utils/puppeteer-logic.js");

      const frameError = new Error("Execution context was destroyed, detached frame");
      const analysis = analyzeError(frameError);

      expect(analysis.isDetachedFrame).toBe(true);
    });

    it("should detect CAPTCHA errors", async () => {
      const { analyzeError } = await import("../../utils/puppeteer-logic.js");

      const captchaError = new Error("CAPTCHA challenge detected");
      const analysis = analyzeError(captchaError);

      expect(analysis.isCaptcha).toBe(true);
    });

    it("should handle string errors", async () => {
      const { analyzeError } = await import("../../utils/puppeteer-logic.js");

      const analysis = analyzeError("Random error message");

      // Should have all boolean properties
      expect(typeof analysis.isTimeout).toBe("boolean");
      expect(typeof analysis.isNavigation).toBe("boolean");
      expect(typeof analysis.isConnection).toBe("boolean");
      expect(typeof analysis.isDetachedFrame).toBe("boolean");
      expect(typeof analysis.isCaptcha).toBe("boolean");
    });
  });

  describe("Browser Launch Failure Diagnosis", () => {
    it("should detect a partially extracted Chrome bundle", async () => {
      const { describeBrowserLaunchFailure } = await import("../../utils/puppeteer-logic.js");

      const dlopenError = new Error(
        "dlopen /Users/x/.cache/puppeteer/chrome/mac_arm-137.0.7151.70/chrome-mac-arm64/Google Chrome for Testing.app/Contents/Frameworks/Google Chrome for Testing Framework.framework/Versions/137.0.7151.70/Google Chrome for Testing Framework (no such file)",
      );
      const guidance = describeBrowserLaunchFailure(dlopenError);

      expect(guidance).toContain("./node_modules/.bin/puppeteer browsers install chrome");
      expect(guidance).toContain(dlopenError.message);
    });

    it("should detect a browser that was never downloaded", async () => {
      const { describeBrowserLaunchFailure } = await import("../../utils/puppeteer-logic.js");

      const missingError = new Error("Could not find Chrome (ver. 137.0.7151.70)");

      expect(describeBrowserLaunchFailure(missingError)).toContain("browsers install chrome");
    });

    it("should warn against the unpinned npx command", async () => {
      const { describeBrowserLaunchFailure } = await import("../../utils/puppeteer-logic.js");

      const guidance = describeBrowserLaunchFailure(
        new Error("Failed to launch the browser process"),
      );

      expect(guidance).toContain("npx puppeteer");
    });

    it("should return null for unrelated errors", async () => {
      const { describeBrowserLaunchFailure } = await import("../../utils/puppeteer-logic.js");

      expect(
        describeBrowserLaunchFailure(new Error("Navigation timeout of 30000 ms exceeded")),
      ).toBeNull();
      expect(describeBrowserLaunchFailure(new Error("net::ERR_CONNECTION_REFUSED"))).toBeNull();
      expect(describeBrowserLaunchFailure("Attached frame detached")).toBeNull();
    });
  });

  describe("Recovery Level Determination", () => {
    it("should determine level 1 recovery for minor errors", async () => {
      const { determineRecoveryLevel } = await import("../../utils/puppeteer-logic.js");

      const error = new Error("Minor error");
      const context = {
        hasValidPage: true,
        hasBrowser: true,
        isBrowserConnected: true,
        operationCount: 0,
        consecutiveTimeouts: 0,
        consecutiveNavigationErrors: 0,
      };
      const level = determineRecoveryLevel(error, context);

      expect(level).toBe(1);
    });

    it("should determine level 2 recovery for page issues", async () => {
      const { determineRecoveryLevel } = await import("../../utils/puppeteer-logic.js");

      const error = new Error("Page error");
      const context = {
        hasValidPage: false,
        hasBrowser: true,
        isBrowserConnected: true,
        operationCount: 0,
        consecutiveTimeouts: 0,
        consecutiveNavigationErrors: 0,
      };
      const level = determineRecoveryLevel(error, context);

      expect(level).toBe(2);
    });

    it("should determine level 3 recovery for critical errors", async () => {
      const { determineRecoveryLevel } = await import("../../utils/puppeteer-logic.js");

      const error = new Error("Frame detached error");
      const level = determineRecoveryLevel(error);

      expect(level).toBe(3);
    });

    it("should determine recovery level based on context", async () => {
      const { determineRecoveryLevel } = await import("../../utils/puppeteer-logic.js");

      const context = {
        hasValidPage: false,
        hasBrowser: true,
        isBrowserConnected: true,
        operationCount: 5,
        consecutiveTimeouts: 0,
        consecutiveNavigationErrors: 0,
      };

      const level = determineRecoveryLevel(undefined, context);

      // Should determine based on context when no error provided
      expect(typeof level).toBe("number");
      expect(level).toBeGreaterThanOrEqual(1);
      expect(level).toBeLessThanOrEqual(3);
    });
  });

  describe("Retry Delay Calculation", () => {
    it("should calculate basic retry delay", async () => {
      const { calculateRetryDelay } = await import("../../utils/puppeteer-logic.js");

      const errorAnalysis = {
        isTimeout: false,
        isNavigation: false,
        isConnection: false,
        isDetachedFrame: false,
        isCaptcha: false,
        consecutiveTimeouts: 0,
        consecutiveNavigationErrors: 0,
      };

      const delay = calculateRetryDelay(1, errorAnalysis);

      expect(typeof delay).toBe("number");
      expect(delay).toBeGreaterThan(0);
    });

    it("should calculate increased delay for consecutive timeouts", async () => {
      const { calculateRetryDelay } = await import("../../utils/puppeteer-logic.js");

      const errorAnalysis1 = {
        isTimeout: false,
        isNavigation: false,
        isConnection: false,
        isDetachedFrame: false,
        isCaptcha: false,
        consecutiveTimeouts: 0,
        consecutiveNavigationErrors: 0,
      };

      const errorAnalysis2 = {
        isTimeout: true,
        isNavigation: false,
        isConnection: false,
        isDetachedFrame: false,
        isCaptcha: false,
        consecutiveTimeouts: 1,
        consecutiveNavigationErrors: 0,
      };

      const delay1 = calculateRetryDelay(1, errorAnalysis1);
      const delay2 = calculateRetryDelay(1, errorAnalysis2);

      expect(delay2).toBeGreaterThan(delay1);
    });

    it("should increase delay with attempt number", async () => {
      const { calculateRetryDelay } = await import("../../utils/puppeteer-logic.js");

      const errorAnalysis = {
        isTimeout: false,
        isNavigation: false,
        isConnection: false,
        isDetachedFrame: false,
        isCaptcha: false,
        consecutiveTimeouts: 0,
        consecutiveNavigationErrors: 0,
      };

      const delay1 = calculateRetryDelay(1, errorAnalysis);
      const delay3 = calculateRetryDelay(3, errorAnalysis);

      expect(delay3).toBeGreaterThan(delay1);
    });
  });

  describe("Browser Argument Generation", () => {
    it("should generate browser arguments with user agent", async () => {
      const { generateBrowserArgs } = await import("../../utils/puppeteer-logic.js");

      const userAgent = "test-user-agent";
      const args = generateBrowserArgs(userAgent);

      expect(Array.isArray(args)).toBe(true);
      expect(args.length).toBeGreaterThan(0);
      expect(args).toContain(`--user-agent=${userAgent}`);
    });

    it("should include essential browser arguments", async () => {
      const { generateBrowserArgs } = await import("../../utils/puppeteer-logic.js");

      const args = generateBrowserArgs("test-agent");

      expect(args).toContain("--no-sandbox");
      expect(args).toContain("--disable-setuid-sandbox");
      expect(args).toContain("--disable-dev-shm-usage");
    });
  });

  describe("URL Validation", () => {
    it("should validate navigation URLs", async () => {
      const { validateNavigationUrl } = await import("../../utils/puppeteer-logic.js");

      expect(validateNavigationUrl("https://www.perplexity.ai/")).toBe(true);
      expect(validateNavigationUrl("https://perplexity.ai/")).toBe(true);
      expect(validateNavigationUrl("http://example.com")).toBe(true);
    });

    it("should reject invalid URLs", async () => {
      const { validateNavigationUrl } = await import("../../utils/puppeteer-logic.js");

      expect(validateNavigationUrl("")).toBe(false);
      expect(validateNavigationUrl("invalid-url")).toBe(false);
      expect(validateNavigationUrl("javascript:alert(1)")).toBe(false);
    });

    it("should validate navigation failures", async () => {
      const { isNavigationFailure } = await import("../../utils/puppeteer-logic.js");

      expect(isNavigationFailure("https://www.perplexity.ai/", "https://www.perplexity.ai/")).toBe(
        false,
      );
      expect(isNavigationFailure("https://www.perplexity.ai/", "https://wrong-domain.com/")).toBe(
        true,
      );
    });
  });

  describe("Selector Functions", () => {
    it("should provide search input selectors", async () => {
      const { getSearchInputSelectors } = await import("../../utils/puppeteer-logic.js");

      const selectors = getSearchInputSelectors();

      expect(Array.isArray(selectors)).toBe(true);
      expect(selectors.length).toBeGreaterThan(0);
      expect(typeof selectors[0]).toBe("string");
    });

    it("should provide CAPTCHA selectors", async () => {
      const { getCaptchaSelectors } = await import("../../utils/puppeteer-logic.js");

      const selectors = getCaptchaSelectors();

      expect(Array.isArray(selectors)).toBe(true);
      expect(typeof selectors[0]).toBe("string");
    });

    it("should distinguish the model picker from the mode picker", async () => {
      const { getModelButtonSelectors, getModeButtonSelectors } = await import(
        "../../utils/puppeteer-logic.js"
      );

      // The mode button is the only composer popup button carrying
      // aria-pressed, so the two selector sets must not overlap on it.
      expect(getModelButtonSelectors()[0]).toContain(":not([aria-pressed])");
      expect(getModeButtonSelectors()[0]).toContain("[aria-pressed]");
      expect(getModeButtonSelectors()[0]).not.toContain(":not(");
    });
  });

  describe("Picker label parsing", () => {
    it("splits badges onto their own fields", async () => {
      const { parsePickerItemText } = await import("../../utils/puppeteer-logic.js");

      expect(parsePickerItemText("Kimi K3\nNew\nThinking")).toEqual({
        label: "Kimi K3",
        badges: ["New", "Thinking"],
      });
    });

    it("treats a sentence as a description rather than a badge", async () => {
      const { parsePickerItemText } = await import("../../utils/puppeteer-logic.js");

      expect(parsePickerItemText("Best\nSelects the best available model")).toEqual({
        label: "Best",
        badges: [],
        description: "Selects the best available model",
      });
    });

    it("handles a bare label", async () => {
      const { parsePickerItemText } = await import("../../utils/puppeteer-logic.js");

      expect(parsePickerItemText("Grok 4.5")).toEqual({ label: "Grok 4.5", badges: [] });
    });

    it("normalizes away case, spacing and punctuation", async () => {
      const { normalizePickerLabel } = await import("../../utils/puppeteer-logic.js");

      const expected = "claudesonnet5";
      expect(normalizePickerLabel("Claude Sonnet 5")).toBe(expected);
      expect(normalizePickerLabel("claude-sonnet-5")).toBe(expected);
      expect(normalizePickerLabel("  CLAUDE_SONNET_5 ")).toBe(expected);
    });
  });

  describe("Picker label matching", () => {
    const options = [
      { label: "Best" },
      { label: "GPT-5.6 Terra" },
      { label: "GPT-5.6 Sol" },
      { label: "Claude Sonnet 5" },
      { label: "Grok 4.5" },
    ];

    it("matches exactly", async () => {
      const { matchPickerLabel } = await import("../../utils/puppeteer-logic.js");

      const result = matchPickerLabel("Grok 4.5", options);
      expect(result.status).toBe("ok");
      expect(result.status === "ok" && result.option.label).toBe("Grok 4.5");
    });

    it("matches ignoring case and punctuation", async () => {
      const { matchPickerLabel } = await import("../../utils/puppeteer-logic.js");

      const result = matchPickerLabel("claude-sonnet-5", options);
      expect(result.status === "ok" && result.option.label).toBe("Claude Sonnet 5");
    });

    it("matches a unique prefix", async () => {
      const { matchPickerLabel } = await import("../../utils/puppeteer-logic.js");

      const result = matchPickerLabel("grok", options);
      expect(result.status === "ok" && result.option.label).toBe("Grok 4.5");
    });

    it("reports ambiguity rather than guessing", async () => {
      const { matchPickerLabel } = await import("../../utils/puppeteer-logic.js");

      // "gpt-5.6" prefixes both Terra and Sol - picking one silently would run
      // the query on the wrong model.
      const result = matchPickerLabel("gpt-5.6", options);
      expect(result.status).toBe("ambiguous");
      expect(result.status === "ambiguous" && result.labels).toEqual([
        "GPT-5.6 Terra",
        "GPT-5.6 Sol",
      ]);
    });

    it("reports the available labels when nothing matches", async () => {
      const { matchPickerLabel } = await import("../../utils/puppeteer-logic.js");

      const result = matchPickerLabel("llama", options);
      expect(result.status).toBe("not_found");
      expect(result.status === "not_found" && result.labels).toContain("Best");
    });

    it("treats an empty request as not found", async () => {
      const { matchPickerLabel } = await import("../../utils/puppeteer-logic.js");

      expect(matchPickerLabel("   ", options).status).toBe("not_found");
    });
  });

  describe("Button label comparison", () => {
    it("treats the 'Model' placeholder as the default selection", async () => {
      const { buttonLabelMatchesTarget } = await import("../../utils/puppeteer-logic.js");

      // Perplexity labels the button "Model" while Best is active.
      expect(buttonLabelMatchesTarget("Model", "Best", "Best")).toBe(true);
      expect(buttonLabelMatchesTarget("Grok 4.5", "Best", "Best")).toBe(false);
      expect(buttonLabelMatchesTarget("Grok 4.5", "grok-4.5", "Best")).toBe(true);
    });
  });

  describe("Mode timing profiles", () => {
    it("leaves an ordinary search on the historical values", async () => {
      const { resolveModeProfile } = await import("../../utils/puppeteer-logic.js");

      const profile = resolveModeProfile();
      expect(profile.answerWaitMs).toBe(120000);
      expect(profile.pollAttempts).toBe(60);
      expect(profile.pollIntervalMs).toBe(600);
      expect(profile.stabilityScale).toBe(1);
      expect(profile.maxRetries).toBe(10);
    });

    it("gives deep research a much longer budget and fewer retries", async () => {
      const { resolveModeProfile } = await import("../../utils/puppeteer-logic.js");

      const search = resolveModeProfile("Search");
      const deep = resolveModeProfile("Deep research");

      // The polling loop, not the answer timeout, is the real ceiling.
      expect(deep.pollAttempts * deep.pollIntervalMs).toBeGreaterThan(
        search.pollAttempts * search.pollIntervalMs,
      );
      expect(deep.answerWaitMs).toBeGreaterThan(search.answerWaitMs);
      expect(deep.maxRetries).toBeLessThan(search.maxRetries);
      expect(deep.stabilityScale).toBeGreaterThan(1);
    });

    it("falls back to the default for an unknown mode", async () => {
      const { resolveModeProfile } = await import("../../utils/puppeteer-logic.js");

      expect(resolveModeProfile("no-such-mode")).toEqual(resolveModeProfile());
    });
  });
});

describe("stripButtonBadges", () => {
  it("treats a Thinking-suffixed button label as the plain model", async () => {
    const { buttonLabelMatchesTarget, stripButtonBadges } = await import("../../utils/puppeteer-logic.js");
    expect(stripButtonBadges("Kimi K3 Thinking")).toBe("Kimi K3");
    expect(buttonLabelMatchesTarget("Kimi K3 Thinking", "Kimi K3", "Best")).toBe(true);
    expect(buttonLabelMatchesTarget("Default", "Default", "Default")).toBe(true);
    expect(buttonLabelMatchesTarget("Grok 4.7", "Kimi K3", "Best")).toBe(false);
  });
});
