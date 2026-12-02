/**
 * Tool arguments and results type definitions
 */

// ─── MODEL / MODE SELECTION ───────────────────────────────────────────
/**
 * One entry from Perplexity's model or mode picker.
 *
 * `available` mirrors the item's ARIA role: the picker renders selectable
 * entries as `menuitemradio` and tier-locked upsell entries (Max-only models,
 * Model council) as a plain `menuitem` with no radio state. Those cannot be
 * chosen no matter how many times they're clicked.
 */
export interface PickerOption {
  label: string;
  badges: string[];
  description?: string;
  selected: boolean;
  available: boolean;
}

export type ModelOption = PickerOption;
export type ModeOption = PickerOption;

export interface PickerCatalog {
  models: ModelOption[];
  modes: ModeOption[];
  /** True when the list came from the on-disk cache rather than a live menu. */
  stale: boolean;
  capturedAt?: string;
}

export interface SearchOptions {
  model?: string;
  mode?: string;
  /** Set the selected model's "Thinking" switch. Omit to leave it as it is. */
  thinking?: boolean;
}

/** One image produced by generate_image, saved to disk. */
export interface GeneratedImage {
  path: string;
  mimeType: string;
  bytes: number;
  width: number;
  height: number;
}

export interface ImageGenerationResult {
  images: GeneratedImage[];
  /** Any text Perplexity returned with (or instead of) the image. */
  text: string;
  /** The Perplexity thread, for viewing or iterating in the web UI. */
  sessionUrl: string;
}

export interface ImageGenerationOptions {
  model?: string;
  outputDir?: string;
}

/** An MCP tool result with mixed content (text plus images). */
export interface ToolContentResult {
  content: Array<
    { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
  >;
}

/** Timing profile applied to a search, derived from the requested mode. */
export interface ModeProfile {
  answerWaitMs: number;
  operationTimeoutMs: number;
  pollAttempts: number;
  pollIntervalMs: number;
  stabilityScale: number;
  maxRetries: number;
}

export interface IModelSelector {
  listOptions(): Promise<PickerCatalog>;
  applySelection(options: SearchOptions): Promise<void>;
}

// ─── SEARCH ENGINE INTERFACE ──────────────────────────────────────────
export interface ISearchEngine {
  performSearch(query: string, options?: SearchOptions): Promise<string>;
  generateImage?(prompt: string, options?: ImageGenerationOptions): Promise<ImageGenerationResult>;
}

// ─── TOOL HANDLER TYPES ───────────────────────────────────────────────
export type ToolHandler = (args: Record<string, unknown>) => Promise<string | ToolContentResult>;

export interface ToolHandlersRegistry {
  test_tool?: ToolHandler;
  existing_tool?: ToolHandler;
  failing_tool?: ToolHandler;
  timeout_tool?: ToolHandler;
  chat_perplexity?: ToolHandler;
  get_documentation?: ToolHandler;
  find_apis?: ToolHandler;
  check_deprecated_code?: ToolHandler;
  search?: ToolHandler;
  extract_url_content?: ToolHandler;
  list_perplexity_models?: ToolHandler;
  generate_image?: ToolHandler;
  // Allow additional tools via index signature
  [key: string]: ToolHandler | undefined;
}

// ─── TOOL ARGUMENT TYPES ──────────────────────────────────────────────
export interface ChatPerplexityArgs {
  message: string;
  chat_id?: string;
  model?: string;
  mode?: string;
  thinking?: boolean;
}

export interface ExtractUrlContentArgs {
  url: string;
  depth?: number;
}

export interface GetDocumentationArgs {
  query: string;
  context?: string;
}

export interface FindApisArgs {
  requirement: string;
  context?: string;
}

export interface CheckDeprecatedCodeArgs {
  code: string;
  technology?: string;
}

export interface SearchArgs {
  query: string;
  detail_level?: "brief" | "normal" | "detailed";
  stream?: boolean;
  model?: string;
  mode?: string;
  thinking?: boolean;
}

export interface GenerateImageArgs {
  prompt: string;
  model?: string;
  output_dir?: string;
  include_image?: boolean;
}

export interface ListPerplexityModelsArgs {
  refresh?: boolean;
}

// ─── UNION TYPES ──────────────────────────────────────────────────────
export type ToolArgs =
  | ChatPerplexityArgs
  | ExtractUrlContentArgs
  | GetDocumentationArgs
  | FindApisArgs
  | CheckDeprecatedCodeArgs
  | SearchArgs
  | ListPerplexityModelsArgs
  | GenerateImageArgs;
