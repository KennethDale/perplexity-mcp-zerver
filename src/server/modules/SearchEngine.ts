/**
 * SearchEngine - Handles search operations and answer extraction
 * Focused, testable module for Perplexity search functionality
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Page } from "puppeteer";
import type {
  GeneratedImage,
  ImageGenerationOptions,
  ImageGenerationResult,
  IBrowserManager,
  IModelSelector,
  ModeProfile,
  ISearchEngine,
  SearchOptions,
} from "../../types/index.js";
import { logError, logInfo, logWarn } from "../../utils/logging.js";
import { retryOperation } from "../../utils/puppeteer.js";
import { isNonRetryableError, resolveModeProfile } from "../../utils/puppeteer-logic.js";
import { CONFIG } from "../config.js";

export class SearchEngine implements ISearchEngine {
  constructor(
    private readonly browserManager: IBrowserManager,
    private readonly modelSelector?: IModelSelector,
  ) {}

  async performSearch(query: string, options: SearchOptions = {}): Promise<string> {
    // Timing is derived from the requested mode: deep research runs for minutes
    // and would otherwise trip the timeouts tuned for a plain search.
    const profile = resolveModeProfile(options.mode);

    // Set a global timeout for the entire operation with buffer for MCP
    const operationTimeout = setTimeout(() => {
      logError("Global operation timeout reached, initiating recovery...");
      this.browserManager.performRecovery().catch((err: unknown) => {
        logError("Recovery after timeout failed:", {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, profile.operationTimeoutMs);

    try {
      // Ensure browser is ready
      if (!this.browserManager.isReady()) {
        logInfo("Browser not ready, initializing...");
        await this.browserManager.initialize();
      }

      // Reset idle timeout
      this.browserManager.resetIdleTimeout();

      // Use retry operation for the entire search process with increased retries
      const ctx = this.browserManager.getPuppeteerContext();
      
      return await retryOperation(ctx, async () => {
        logInfo(`Navigating to Perplexity for query: "${query.substring(0, 30)}${query.length > 30 ? '...' : ''}"`);
        await this.browserManager.navigateToPerplexity();

        // Validate main frame is attached
        const page = this.browserManager.getPage();
        if (!page || page.mainFrame().isDetached()) {
          logError("Main frame is detached, will retry with new browser instance");
          throw new Error("Main frame is detached");
        }

        logInfo("Waiting for search input...");
        const selector = await this.browserManager.waitForSearchInput();
        if (!selector) {
          logError("Search input not found, taking screenshot for debugging");
          if (page) {
            await page.screenshot({ path: "debug_search_input_not_found.png", fullPage: true });
          }
          throw new Error("Search input not found");
        }

        logInfo(`Found search input with selector: ${selector}`);

        // Reconcile the model/mode pickers before typing. This always runs:
        // Perplexity persists the model to the account, so an unspecified
        // request has to be reset to the default rather than inheriting
        // whatever a previous request selected.
        if (this.modelSelector) {
          await this.modelSelector.applySelection(options);
        }

        // Perform the search
        await this.executeSearch(page, selector, query);

        // Wait for and extract the answer
        const answer = await this.waitForCompleteAnswer(page, profile);
        return answer;
      }, profile.maxRetries);
    } catch (error) {
      logError("Search operation failed after all retries:", {
        error: error instanceof Error ? error.message : String(error),
      });

      // A rejected model or mode is the caller's to fix, not a transient
      // failure - return it verbatim instead of burying it in retry advice.
      if (isNonRetryableError(error)) {
        return error instanceof Error ? error.message : String(error);
      }

      // Handle specific error cases with user-friendly messages
      if (error instanceof Error) {
        if (error.message.includes("detached") || error.message.includes("Detached")) {
          logError("Frame detachment detected, attempting recovery...");
          await this.browserManager.performRecovery();
          return "The search operation encountered a technical issue. Please try again with a more specific query.";
        }

        if (error.message.includes("timeout") || error.message.includes("Timed out")) {
          logError("Timeout detected, attempting recovery...");
          await this.browserManager.performRecovery();
          return "The search operation is taking longer than expected. This might be due to high server load. Your query has been submitted and we're waiting for results. Please try again with a more specific query if needed.";
        }

        if (error.message.includes("navigation") || error.message.includes("Navigation")) {
          logError("Navigation error detected, attempting recovery...");
          await this.browserManager.performRecovery();
          return "The search operation encountered a navigation issue. This might be due to network connectivity problems. Please try again later.";
        }
      }

      // For any other errors, return a user-friendly message
      return `The search operation could not be completed. Error: ${error instanceof Error ? error.message : 'Unknown error'}. Please try again later with a more specific query.`;
    } finally {
      clearTimeout(operationTimeout);
    }
  }

  /**
   * Ask Perplexity to generate an image and save the result to disk.
   *
   * Image generation runs through the ordinary composer: Perplexity routes an
   * image request to its image model and renders the result as an <img
   * alt="generated-image.png"> served from a signed S3 URL that expires within
   * about half an hour, so every image is downloaded immediately. Never retried
   * after submission: a retry would generate (and bill) a second image.
   */
  async generateImage(prompt: string, options: ImageGenerationOptions = {}): Promise<ImageGenerationResult> {
    if (!this.browserManager.isReady()) {
      await this.browserManager.initialize();
    }
    this.browserManager.resetIdleTimeout();

    // Everything up to submission is safe to retry; nothing after it is.
    const { page, selector } = await retryOperation(
      this.browserManager.getPuppeteerContext(),
      async () => {
        await this.browserManager.navigateToPerplexity();
        const current = this.browserManager.getPage();
        if (!current || current.mainFrame().isDetached()) throw new Error("Page not initialized");
        const input = await this.browserManager.waitForSearchInput();
        if (!input) throw new Error("Search input not found");
        if (this.modelSelector) {
          await this.modelSelector.applySelection(options.model ? { model: options.model } : {});
        }
        return { page: current, selector: input };
      },
      3,
    );
    await this.executeSearch(page, selector, prompt);

    const found = await this.waitForGeneratedImages(page, CONFIG.IMAGE_WAIT_MS);
    const sessionUrl = page.url();
    if (found.urls.length === 0) {
      return { images: [], text: found.text || "Perplexity returned no image.", sessionUrl };
    }

    const dir = resolveOutputDir(options.outputDir);
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const slug = prompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "image";

    const images: GeneratedImage[] = [];
    for (const [index, image] of found.urls.entries()) {
      const response = await fetch(image.url);
      if (!response.ok) throw new Error(`Downloading generated image failed: HTTP ${response.status}`);
      const mimeType = (response.headers.get("content-type") ?? "image/png").split(";")[0]?.trim() || "image/png";
      const ext = mimeType.includes("jpeg") ? "jpg" : (mimeType.split("/")[1] ?? "png");
      const buffer = Buffer.from(await response.arrayBuffer());
      const path = join(dir, `${stamp}-${slug}-${index + 1}.${ext}`);
      writeFileSync(path, buffer);
      images.push({ path, mimeType, bytes: buffer.length, width: image.width, height: image.height });
      logInfo(`Saved generated image to ${path}`);
    }
    return { images, text: found.text, sessionUrl };
  }

  /** Poll until generated images have loaded and stopped changing, or text-only output settles. */
  private async waitForGeneratedImages(
    page: Page,
    timeoutMs: number,
  ): Promise<{ urls: { url: string; width: number; height: number }[]; text: string }> {
    const started = Date.now();
    let lastKey = "";
    let stable = 0;
    let latest: { urls: { url: string; width: number; height: number }[]; text: string; finished: boolean } = {
      urls: [],
      text: "",
      finished: false,
    };
    while (Date.now() - started < timeoutMs) {
      await new Promise((r) => setTimeout(r, 1500));
      latest = await page.evaluate(() => {
        const seen = new Set<string>();
        const urls = Array.from(document.querySelectorAll("img"))
          .filter((img) => {
            const src = img.currentSrc || img.src;
            return (img.alt || "").startsWith("generated-image") || /user-gen-media-assets/.test(src);
          })
          .filter((img) => img.complete && img.naturalWidth > 0)
          .map((img) => ({ url: img.currentSrc || img.src, width: img.naturalWidth, height: img.naturalHeight }))
          .filter((img) => {
            const key = img.url.split("?")[0] ?? img.url;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        const text = Array.from(document.querySelectorAll(".prose"))
          .map((el) => (el as HTMLElement).innerText.trim())
          .filter(Boolean)
          .join("\n\n");
        const finished = /\bFinished\b/.test((document.querySelector("main") as HTMLElement | null)?.innerText ?? "");
        return { urls, text, finished };
      });
      const key = `${latest.urls.length}:${latest.text.length}:${latest.finished}`;
      stable = key === lastKey ? stable + 1 : 0;
      lastKey = key;
      if (latest.urls.length > 0 && stable >= 2) return latest;
      if (latest.urls.length === 0 && latest.finished && latest.text.length > 0 && stable >= 4) return latest;
    }
    if (latest.urls.length > 0) return latest;
    throw new Error("Timed out waiting for Perplexity to generate the image");
  }

  private async executeSearch(page: Page, selector: string, query: string): Promise<void> {
    logInfo(`Executing search for: "${query.substring(0, 50)}${query.length > 50 ? "..." : ""}"`);

    // Clear any existing text
    try {
      await page.evaluate((sel) => {
        const input = document.querySelector(sel) as HTMLTextAreaElement;
        if (input) input.value = "";
      }, selector);

      await page.click(selector, { clickCount: 3 });
      await page.keyboard.press("Backspace");
    } catch (clearError) {
      logWarn("Error clearing input field:", {
        error: clearError instanceof Error ? clearError.message : String(clearError),
      });
    }

    // Type the query with human-like delay for Cloudflare bypass
    // Note: Math.random() is safe here - only used for anti-detection timing, not security
    const typeDelay = Math.floor(Math.random() * 20) + 20; // 20-40ms delay (restored for better anti-detection)
    await page.type(selector, query, { delay: typeDelay });
    await page.keyboard.press("Enter");

    logInfo("Search query submitted successfully");
  }

  private async waitForCompleteAnswer(page: Page, profile: ModeProfile): Promise<string> {
    logInfo("Waiting for search response...");

    // First, wait for any response elements to appear
    const proseSelectors = [".prose", '[class*="prose"]', '[class*="answer"]', '[class*="result"]'];

    let selectorFound = false;
    for (const proseSelector of proseSelectors) {
      try {
        await page.waitForSelector(proseSelector, {
          timeout: CONFIG.SELECTOR_TIMEOUT,
          visible: true,
        });
        logInfo(`Found response with selector: ${proseSelector}`);
        selectorFound = true;
        break;
      } catch (selectorError) {
        logWarn(`Selector ${proseSelector} not found, trying next...`);
      }
    }

    if (!selectorFound) {
      logError("No response selectors found, checking page state...");
      // Check if page is still valid before throwing
      if (!page || page.mainFrame().isDetached()) {
        throw new Error("Page became invalid while waiting for response");
      }
      // Take a screenshot for debugging
      await page.screenshot({ path: "debug_prose_not_found.png", fullPage: true });

      // Check if there's any visible text content that might contain an answer
      const pageText = await page.evaluate(() => document.body.innerText);
      if (pageText && pageText.length > 200) {
        logInfo("Found text content on page, attempting to extract answer...");
        // Try to extract meaningful content
        return await this.extractFallbackAnswer(page);
      }

      throw new Error("Timed out waiting for response from Perplexity");
    }

    // Now wait for the complete answer using the sophisticated algorithm
    const answer = await this.extractCompleteAnswer(page, profile);
    logInfo(`Answer received (${answer.length} characters)`);

    return answer;
  }

  private async extractCompleteAnswer(page: Page, profile: ModeProfile): Promise<string> {
    // Set a timeout to ensure we don't wait indefinitely, but make it much longer
    const timeoutPromise = new Promise<string>((_, reject) => {
      setTimeout(() => {
        reject(new Error('Waiting for complete answer timed out'));
      }, profile.answerWaitMs); // Mode-derived; `default` keeps the historical value
    });

    const answerPromise = page.evaluate(async (timing: {
      maxAttempts: number;
      checkInterval: number;
      stabilityScale: number;
    }) => {
      // Security: URL scheme blocklist for preventing code injection attacks
      const BLOCKED_URL_SCHEMES = [
        "java" + "script:", // Prevents eval-like code execution
        "data:", // Prevents data URI attacks
        "vbs" + "cript:", // Prevents VBScript execution
        "#", // Prevents anchor-only URLs
      ];

      const isSafeUrl = (href: string): boolean => {
        if (!href) return false;
        for (const blockedScheme of BLOCKED_URL_SCHEMES) {
          if (href.startsWith(blockedScheme)) {
            return false;
          }
        }
        return true;
      };

      const getAnswer = () => {
        const elements = Array.from(document.querySelectorAll(".prose"));
        const answerText = elements.map((el) => (el as HTMLElement).innerText.trim()).join("\n\n");

        // Extract all URLs from the answer
        const links = Array.from(document.querySelectorAll(".prose a[href]"));
        const urls = links.map(link => (link as HTMLAnchorElement).href)
          .filter(isSafeUrl)
          .map(href => href.trim());

        // Combine text and URLs
        if (urls.length > 0) {
          return `${answerText}\n\nURLs:\n${urls.map(url => `- ${url}`).join('\n')}`;
        }
        return answerText;
      };

      let lastAnswer = '';
      let lastLength = 0;
      let stabilityCounter = 0;
      let noChangeCounter = 0;
      const { maxAttempts, checkInterval, stabilityScale } = timing;
      // Long modes stream intermediate content that briefly looks settled;
      // scaling the stability thresholds stops extraction ending on a partial.
      const scale = (n: number) => Math.max(1, Math.round(n * stabilityScale));

      for (let i = 0; i < maxAttempts; i++) {
        await new Promise((resolve) => setTimeout(resolve, checkInterval));
        const currentAnswer = getAnswer();
        const currentLength = currentAnswer.length;

        if (currentLength > 0) {
          if (currentLength > lastLength) {
            lastLength = currentLength;
            stabilityCounter = 0;
            noChangeCounter = 0;
          } else if (currentAnswer === lastAnswer) {
            stabilityCounter++;
            noChangeCounter++;

            if (currentLength > 1000 && stabilityCounter >= scale(3)) {
              console.log('Long answer stabilized, exiting early');
              break;
            } else if (currentLength > 500 && stabilityCounter >= scale(4)) {
              console.log('Medium answer stabilized, exiting');
              break;
            } else if (stabilityCounter >= scale(5)) {
              console.log('Short answer stabilized, exiting');
              break;
            }
          } else {
            noChangeCounter++;
            stabilityCounter = 0;
          }
          lastAnswer = currentAnswer;

          if (noChangeCounter >= scale(10) && currentLength > 200) {
            console.log('Content stopped growing but has sufficient information');
            break;
          }
        }

        const lastProse = document.querySelector('.prose:last-child');
        const isComplete = lastProse?.textContent?.includes('.') ||
          lastProse?.textContent?.includes('?') ||
          lastProse?.textContent?.includes('!');

        if (isComplete && stabilityCounter >= scale(2) && currentLength > 100) {
          console.log('Completion indicators found, exiting');
          break;
        }
      }
      return lastAnswer || 'No answer content found. The website may be experiencing issues.';
    }, {
      maxAttempts: profile.pollAttempts,
      checkInterval: profile.pollIntervalMs,
      stabilityScale: profile.stabilityScale,
    });

    try {
      // Race between the answer generation and the timeout
      return await Promise.race([answerPromise, timeoutPromise]);
    } catch (error) {
      logError("Error waiting for complete answer:", {
        error: error instanceof Error ? error.message : String(error),
      });
      // Return partial answer if available
      try {
        // Make multiple attempts to get partial content
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const partialAnswer = await page.evaluate(() => {
              const elements = Array.from(document.querySelectorAll('.prose'));
              return elements.map((el) => (el as HTMLElement).innerText.trim()).join('\n\n');
            });

            if (partialAnswer && partialAnswer.length > 50) {
              return partialAnswer + '\n\n[Note: Answer retrieval was interrupted. This is a partial response.]';
            }

            // Wait briefly before trying again
            await new Promise(resolve => setTimeout(resolve, 1000));
          } catch (evalError) {
            logError(`Attempt ${attempt + 1} to get partial answer failed:`, {
              error: evalError instanceof Error ? evalError.message : String(evalError),
            });
            // Wait before retrying
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
        }

        return 'Answer retrieval timed out. The service might be experiencing high load. Please try again with a more specific query.';
      } catch (e) {
        logError("Failed to retrieve partial answer:", {
          error: e instanceof Error ? e.message : String(e),
        });
        return 'Answer retrieval timed out. Please try again later.';
      }
    }
  }

  // Helper method to extract answer when normal selectors fail
  private async extractFallbackAnswer(page: Page): Promise<string> {
    try {
      return await page.evaluate(() => {
        // Try various ways to find content
        const contentSelectors = [
          // Common content containers
          'main', 'article', '.content', '.answer', '.result',
          // Text containers
          'p', 'div > p', '.text', '[class*="text"]',
          // Any large text block
          'div:not(:empty)'
        ];

        for (const selector of contentSelectors) {
          const elements = Array.from(document.querySelectorAll(selector));
          // Filter to elements with substantial text
          const textElements = elements.filter(el => {
            const text = (el as HTMLElement).innerText.trim();
            return text.length > 100; // Only consider elements with substantial text
          });

          if (textElements.length > 0) {
            // Sort by text length to find the most substantial content
            textElements.sort((a, b) => {
              return (b as HTMLElement).innerText.length - (a as HTMLElement).innerText.length;
            });

            // Get the top 3 elements with the most text
            const topElements = textElements.slice(0, 3);
            return topElements.map(el => (el as HTMLElement).innerText.trim()).join('\n\n');
          }
        }

        // Last resort: get any visible text
        return document.body.innerText.substring(0, 2000) + '\n\n[Note: Content extraction used fallback method due to page structure changes]';
      });
    } catch (error) {
      logError("Error in fallback answer extraction:", {
        error: error instanceof Error ? error.message : String(error),
      });
      return 'Unable to extract answer content. The website structure may have changed.';
    }
  }

  private generateErrorResponse(error: unknown): string {
    const errorMessage = error instanceof Error ? error.message : String(error);

    if (errorMessage.includes("timeout") || errorMessage.includes("Timed out")) {
      return "The search operation is taking longer than expected. This might be due to high server load. Please try again with a more specific query.";
    }

    if (errorMessage.includes("navigation") || errorMessage.includes("Navigation")) {
      return "The search operation encountered a navigation issue. This might be due to network connectivity problems. Please try again later.";
    }

    if (errorMessage.includes("detached") || errorMessage.includes("Detached")) {
      return "The search operation encountered a technical issue. Please try again with a more specific query.";
    }

    return `The search operation could not be completed. Error: ${errorMessage}. Please try again later with a more specific query.`;
  }
}

function resolveOutputDir(dir?: string): string {
  if (!dir) return CONFIG.IMAGE_OUTPUT_DIR;
  if (dir === "~" || dir.startsWith("~/")) return join(homedir(), dir.slice(1));
  return resolve(dir);
}
