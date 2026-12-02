/**
 * PerplexityServer - Modular, testable architecture
 * Uses dependency injection and focused modules for better testability
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type {
  ChatPerplexityArgs,
  GenerateImageArgs,
  IBrowserManager,
  IDatabaseManager,
  IModelSelector,
  ISearchEngine,
  ListPerplexityModelsArgs,
  SearchArgs,
  ServerDependencies,
  ToolContentResult,
} from "../types/index.js";
import { readFileSync } from "node:fs";
import { logError, logInfo } from "../utils/logging.js";
import { readCatalog } from "../utils/modelCatalog.js";
import { BrowserManager } from "./modules/BrowserManager.js";
import { DatabaseManager } from "./modules/DatabaseManager.js";
import { ModelSelector } from "./modules/ModelSelector.js";
import { SearchEngine } from "./modules/SearchEngine.js";
import { createToolHandlersRegistry, setupToolHandlers } from "./toolHandlerSetup.js";

// Import modular tool implementations
import chatPerplexity from "../tools/chatPerplexity.js";
import extractUrlContent from "../tools/extractUrlContent.js";

export class PerplexityServer {
  private readonly server: Server;
  private readonly browserManager: IBrowserManager;
  private readonly searchEngine: ISearchEngine;
  private readonly databaseManager: IDatabaseManager;
  private readonly modelSelector: IModelSelector;

  constructor(dependencies?: ServerDependencies) {
    try {
      // Initialize MCP Server
      this.server = new Server(
        { name: "perplexity-server", version: "0.4.0" },
        {
          capabilities: {
            tools: {
              listChanged: true,
            },
          },
        },
      );

      // Initialize modules with dependency injection
      this.databaseManager = dependencies?.databaseManager ?? new DatabaseManager();
      this.browserManager = dependencies?.browserManager ?? new BrowserManager();
      this.modelSelector = dependencies?.modelSelector ?? new ModelSelector(this.browserManager);
      this.searchEngine =
        dependencies?.searchEngine ?? new SearchEngine(this.browserManager, this.modelSelector);

      // Initialize database
      this.databaseManager.initialize();

      // Setup tool handlers
      this.setupToolHandlers();

      // Setup graceful shutdown (only if not in MCP mode and not in test mode)
      // biome-ignore lint/complexity/useLiteralKeys: Environment variable access
      if (!process.env["MCP_MODE"] && !process.env["VITEST"]) {
        this.setupShutdownHandler();
      }

      logInfo("PerplexityServer initialized successfully");
    } catch (error) {
      logError("Error in PerplexityServer constructor:", {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      throw error;
    }
  }

  private setupShutdownHandler(): void {
    process.on("SIGINT", async () => {
      logInfo("SIGINT received, shutting down gracefully...");
      try {
        await this.cleanup();
        await this.server.close();
        process.exit(0);
      } catch (error) {
        logError("Error during shutdown:", {
          error: error instanceof Error ? error.message : String(error),
        });
        process.exit(1);
      }
    });
  }

  private async cleanup(): Promise<void> {
    try {
      await this.browserManager.cleanup();
      this.databaseManager.close();
      logInfo("Server cleanup completed");
    } catch (error) {
      logError("Error during cleanup:", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Tool handler implementations
  private async handleChatPerplexity(args: Record<string, unknown>): Promise<string> {
    const typedArgs = args as unknown as ChatPerplexityArgs;

    // Use modular search engine
    const searchResult = await this.searchEngine.performSearch(typedArgs.message, {
      ...(typedArgs.model ? { model: typedArgs.model } : {}),
      ...(typedArgs.mode ? { mode: typedArgs.mode } : {}),
      ...(typeof typedArgs.thinking === "boolean" ? { thinking: typedArgs.thinking } : {}),
    });

    // Use modular database manager
    const getChatHistoryFn = (chatId: string) => this.databaseManager.getChatHistory(chatId);
    const saveChatMessageFn = (
      chatId: string,
      message: { role: "user" | "assistant"; content: string },
    ) => this.databaseManager.saveChatMessage(chatId, message.role, message.content);

    // Call the original tool implementation with injected dependencies
    return await chatPerplexity(
      typedArgs,
      {} as never, // Context not needed with modular approach
      () => Promise.resolve(searchResult),
      getChatHistoryFn,
      saveChatMessageFn,
    );
  }

  private async handleGetDocumentation(args: Record<string, unknown>): Promise<string> {
    const typedArgs = args as { query: string; context?: string };
    const searchResult = await this.searchEngine.performSearch(
      `Documentation for ${typedArgs.query}: ${typedArgs.context || ""}`,
    );
    return searchResult;
  }

  private async handleFindApis(args: Record<string, unknown>): Promise<string> {
    const typedArgs = args as { requirement: string; context?: string };
    const searchResult = await this.searchEngine.performSearch(
      `Find APIs for ${typedArgs.requirement}: ${typedArgs.context || ""}`,
    );
    return searchResult;
  }

  private async handleCheckDeprecatedCode(args: Record<string, unknown>): Promise<string> {
    const typedArgs = args as { code: string; technology?: string };
    const searchResult = await this.searchEngine.performSearch(
      `Check if this ${typedArgs.technology || "code"} is deprecated: ${typedArgs.code}`,
    );
    return searchResult;
  }

  private async handleSearch(args: Record<string, unknown>): Promise<string> {
    const typedArgs = args as unknown as SearchArgs;

    return await this.searchEngine.performSearch(typedArgs.query, {
      ...(typedArgs.model ? { model: typedArgs.model } : {}),
      ...(typedArgs.mode ? { mode: typedArgs.mode } : {}),
      ...(typeof typedArgs.thinking === "boolean" ? { thinking: typedArgs.thinking } : {}),
    });
  }

  /**
   * Generate an image through Perplexity and save it locally. Returns the file
   * paths as JSON text, plus the images themselves when include_image is set.
   */
  private async handleGenerateImage(args: Record<string, unknown>): Promise<ToolContentResult> {
    const typedArgs = args as unknown as GenerateImageArgs;
    if (!typedArgs.prompt || typeof typedArgs.prompt !== "string") {
      throw new Error("'prompt' is required");
    }
    if (!this.searchEngine.generateImage) {
      throw new Error("Image generation is not supported by this search engine");
    }
    const result = await this.searchEngine.generateImage(typedArgs.prompt, {
      ...(typedArgs.model ? { model: typedArgs.model } : {}),
      ...(typedArgs.output_dir ? { outputDir: typedArgs.output_dir } : {}),
    });
    const content: ToolContentResult["content"] = [{ type: "text", text: JSON.stringify(result, null, 2) }];
    if (typedArgs.include_image) {
      for (const image of result.images) {
        content.push({ type: "image", data: readFileSync(image.path).toString("base64"), mimeType: image.mimeType });
      }
    }
    return { content };
  }

  /**
   * Report the models and modes this account can actually use.
   *
   * Reads the live pickers by default; `refresh: false` answers from the cached
   * catalog when one exists, which avoids launching a browser just to list.
   */
  private async handleListPerplexityModels(args: Record<string, unknown>): Promise<string> {
    const typedArgs = args as ListPerplexityModelsArgs;

    if (typedArgs.refresh === false) {
      const cached = readCatalog();
      if (cached) {
        return JSON.stringify(
          { models: cached.models, modes: cached.modes, stale: true, capturedAt: cached.capturedAt },
          null,
          2,
        );
      }
    }

    const catalog = await this.modelSelector.listOptions();
    return JSON.stringify(catalog, null, 2);
  }

  private async handleExtractUrlContent(args: Record<string, unknown>): Promise<string> {
    const typedArgs = args as { url: string; depth?: number };

    // Ensure browser is initialized
    if (!this.browserManager.isReady()) {
      await this.browserManager.initialize();
    }

    // Create PuppeteerContext from BrowserManager
    const ctx = this.createPuppeteerContext();

    return await extractUrlContent(typedArgs, ctx);
  }

  private createPuppeteerContext() {
    const browserManager = this.browserManager as any; // Access the getPuppeteerContext method
    return browserManager.getPuppeteerContext();
  }

  private setupToolHandlers(): void {
    const toolHandlers = createToolHandlersRegistry({
      chat_perplexity: this.handleChatPerplexity.bind(this),
      get_documentation: this.handleGetDocumentation.bind(this),
      find_apis: this.handleFindApis.bind(this),
      check_deprecated_code: this.handleCheckDeprecatedCode.bind(this),
      search: this.handleSearch.bind(this),
      extract_url_content: this.handleExtractUrlContent.bind(this),
      list_perplexity_models: this.handleListPerplexityModels.bind(this),
      generate_image: this.handleGenerateImage.bind(this),
    });

    setupToolHandlers(this.server, toolHandlers);
  }

  async run(): Promise<void> {
    try {
      logInfo("Creating StdioServerTransport...");
      const transport = new StdioServerTransport();

      logInfo("Starting PerplexityServer...");
      logInfo(`Tools registered: ${Object.keys(this.getToolHandlersRegistry()).join(", ")}`);

      logInfo("Attempting to connect server to transport...");
      await this.server.connect(transport);
      logInfo("PerplexityServer connected and ready");
      logInfo("Server is listening for requests...");

      // Keep the process alive
      process.stdin.resume();
    } catch (error) {
      logError("Failed to start server:", {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      process.exit(1);
    }
  }

  private getToolHandlersRegistry() {
    return {
      chat_perplexity: this.handleChatPerplexity.bind(this),
      get_documentation: this.handleGetDocumentation.bind(this),
      find_apis: this.handleFindApis.bind(this),
      check_deprecated_code: this.handleCheckDeprecatedCode.bind(this),
      search: this.handleSearch.bind(this),
      extract_url_content: this.handleExtractUrlContent.bind(this),
      list_perplexity_models: this.handleListPerplexityModels.bind(this),
      generate_image: this.handleGenerateImage.bind(this),
    };
  }

  // Getters for testing
  public getBrowserManager(): IBrowserManager {
    return this.browserManager;
  }

  public getSearchEngine(): ISearchEngine {
    return this.searchEngine;
  }

  public getDatabaseManager(): IDatabaseManager {
    return this.databaseManager;
  }
}
