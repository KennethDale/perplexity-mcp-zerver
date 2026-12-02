/**
 * MCP Tool Schema Definitions
 * Comprehensive schemas for all available tools including descriptions, input/output schemas, examples, and metadata
 */

export const TOOL_SCHEMAS = [
  {
    name: "chat_perplexity",
    description:
      "Automatically call this tool for interactive, conversational queries. This tool leverages Perplexitys web search capabilities to provide real-time information and maintains conversation history using an optional chat ID for contextual follow-ups.",
    category: "Conversation",
    keywords: ["chat", "conversation", "dialog", "discussion", "advice", "brainstorm", "debug"],
    use_cases: [
      "Continuing multi-turn conversations",
      "Context-aware question answering",
      "Follow-up questions",
    ],
    inputSchema: {
      type: "object",
      properties: {
        message: {
          type: "string",
          description: "The message to send to Perplexity AI for web search",
          examples: [
            "Explain quantum computing",
            "Continue our previous discussion about AI safety",
          ],
        },
        chat_id: {
          type: "string",
          description:
            "Optional: ID of an existing chat to continue. If not provided, a new chat will be created.",
          examples: ["123e4567-e89b-12d3-a456-426614174000"],
        },
        model: {
          type: "string",
          description:
            "Optional: the Perplexity model to answer with, e.g. 'Claude Sonnet 5.5'. Call list_perplexity_models for the names this account can use. Omit to use the default 'Best' model.",
          examples: ["Best", "Claude Sonnet 5.5"],
        },
        mode: {
          type: "string",
          description:
            "Optional: the Perplexity mode. 'Search' (default), 'Computer' (agentic tasks; spends Perplexity credits), or a + menu mode: 'Deep Research' (runs for many minutes and uses Computer), 'Model Council' (several models compare answers) or 'Learn Step by Step'. Call list_perplexity_models for what this account offers. Omit to use 'Search': Perplexity remembers the last mode, so omitting this actively resets it.",
          examples: ["Search", "Deep Research"],
        },
        thinking: {
          type: "boolean",
          description:
            "Optional: turn the selected model's 'Thinking' (extended reasoning) switch on or off. Requires a specific 'model'; 'Best' has no switch. Perplexity remembers the setting per model. Omit to leave it unchanged.",
          examples: [true, false],
        },
      },
      required: ["message"],
    },
    examples: [
      {
        description: "Simple question",
        input: { message: "Explain quantum computing basics" },
        output: {
          chat_id: "new-chat-id",
          response: "Quantum computing uses qubits that can exist in superposition...",
        },
      },
      {
        description: "Continuing conversation",
        input: {
          message: "How does that compare to classical computing?",
          chat_id: "existing-chat-id",
        },
        output: {
          chat_id: "existing-chat-id",
          response: "Classical computers use bits that are either 0 or 1, while quantum...",
        },
      },
    ],
    related_tools: ["search", "get_documentation"],
  },
  {
    name: "extract_url_content",
    description:
      "Uses browser automation (Puppeteer) and Mozilla's Readability library to extract the main article text content from a given URL. Handles dynamic JavaScript rendering and includes fallback logic. For GitHub repository URLs, it attempts to fetch structured content via gitingest.com. Performs a pre-check for non-HTML content types and checks HTTP status after navigation. Ideal for getting clean text from articles/blog posts. **Note: May struggle to isolate only core content on complex homepages or dashboards, potentially including UI elements.**",
    category: "Information Extraction",
    keywords: [
      "extract",
      "url",
      "website",
      "content",
      "scrape",
      "summarize",
      "webpage",
      "fetch",
      "readability",
      "article",
      "dom",
      "puppeteer",
      "github",
      "gitingest",
      "repository",
    ],
    use_cases: [
      "Getting the main text of a news article or blog post.",
      "Summarizing web page content.",
      "Extracting documentation text.",
      "Providing website context to other models.",
    ],
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "The URL of the website to extract content from.",
          examples: ["https://www.example.com/article"],
        },
        depth: {
          type: "number",
          description:
            "Optional: Maximum depth for recursive link exploration (1-5). Default is 1 (no recursion).",
          minimum: 1,
          maximum: 5,
          default: 1,
          examples: [1, 3],
        },
      },
      required: ["url"],
    },
    examples: [
      {
        description: "Successful extraction from an article",
        input: { url: "https://example-article-url.com" },
        output: {
          status: "Success",
          rootUrl: "https://example-article-url.com",
          explorationDepth: 1,
          pagesExplored: 1,
          content: [
            {
              url: "https://example-article-url.com",
              title: "Example Article Title",
              textContent: "The main body text of the article...",
            },
          ],
        },
      },
    ],
    related_tools: ["search", "get_documentation"],
  },
  {
    name: "get_documentation",
    description:
      'Automatically call this tool when working with unfamiliar APIs/libraries, needing usage examples, or checking version specifics as this can access web. Example: When adding a payment gateway, ask "Get Stripe API documentation for creating charges".',
    category: "Technical Reference",
    keywords: ["docs", "documentation", "api", "reference", "examples", "usage", "version"],
    use_cases: ["Learning new technologies", "API integration", "Troubleshooting code"],
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The technology, library, or API to get documentation for",
          examples: ["React hooks", "Python pandas", "REST API best practices"],
        },
        context: {
          type: "string",
          description: "Additional context or specific aspects to focus on",
          examples: ["focus on performance optimization", "include TypeScript examples"],
        },
      },
      required: ["query"],
    },
    examples: [
      {
        description: "Basic documentation request",
        input: { query: "React useEffect hook" },
        output: {
          response: "The useEffect hook lets you perform side effects in function components...",
        },
      },
    ],
    related_tools: ["search", "check_deprecated_code"],
  },
  {
    name: "find_apis",
    description:
      'Automatically call this tool when needing external services or real time current data (like API info, latest versions, etc.) from web. Compares options based on requirements. Example: When building a shopping site, ask "Find product image APIs with free tiers".',
    category: "API Discovery",
    keywords: ["api", "integration", "services", "endpoints", "sdk", "data", "external"],
    use_cases: [
      "Finding APIs for specific functionality",
      "Comparing API alternatives",
      "Evaluating API suitability",
    ],
    inputSchema: {
      type: "object",
      properties: {
        requirement: {
          type: "string",
          description: "The functionality or requirement you are looking to fulfill",
          examples: ["image recognition", "payment processing", "geolocation services"],
        },
        context: {
          type: "string",
          description: "Additional context about the project or specific needs",
          examples: ["prefer free tier options", "must support Python SDK"],
        },
      },
      required: ["requirement"],
    },
    examples: [
      {
        description: "Finding payment APIs",
        input: {
          requirement: "payment processing",
          context: "needs Stripe alternative",
        },
        output: {
          response: "PayPal offers global payment processing with 2.9% + $0.30 per transaction...",
        },
      },
    ],
    related_tools: ["get_documentation", "search"],
  },
  {
    name: "check_deprecated_code",
    description:
      "Automatically call this tool when reviewing legacy code, planning upgrades, or encountering warnings with real time web access. Helps identify technical debt. Example: During code reviews or before upgrading dependencies.",
    category: "Code Analysis",
    keywords: ["deprecation", "migration", "upgrade", "compatibility", "linting", "legacy", "debt"],
    use_cases: [
      "Preparing for technology upgrades",
      "Maintaining backward compatibility",
      "Identifying technical debt",
    ],
    inputSchema: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description: "The code snippet or dependency to check",
          examples: ["componentWillMount()", "var instead of let/const"],
        },
        technology: {
          type: "string",
          description: 'The technology or framework context (e.g., "React", "Node.js")',
          examples: ["React 16", "Python 2.7", "Node.js 12"],
        },
      },
      required: ["code"],
    },
    examples: [
      {
        description: "React lifecycle method deprecation",
        input: {
          code: "componentWillMount() {\n  // initialization code\n}",
          technology: "React",
        },
        output: {
          response:
            "componentWillMount is deprecated in React 17+. Use constructor or componentDidMount instead...",
        },
      },
    ],
    related_tools: ["get_documentation", "search"],
  },
  {
    name: "search",
    description:
      "Performs a web search using Perplexity AI based on the provided query and desired detail level. Useful for general knowledge questions, finding information, or getting different perspectives. To create images use generate_image instead.",
    category: "Web Search",
    keywords: ["search", "web", "internet", "query", "find", "information", "lookup", "perplexity"],
    use_cases: [
      "Answering general knowledge questions.",
      "Finding specific information online.",
      "Getting quick summaries or detailed explanations.",
      "Researching topics.",
    ],
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The search query or question to ask Perplexity.",
          examples: ["What is the capital of France?", "Explain black holes"],
        },
        detail_level: {
          type: "string",
          enum: ["brief", "normal", "detailed"],
          description: "Optional: Controls the level of detail in the response (default: normal).",
          examples: ["brief", "detailed"],
        },
        stream: {
          type: "boolean",
          description:
            "Optional: Enable streaming response for large documentation queries (default: false).",
          examples: [true, false],
        },
        model: {
          type: "string",
          description:
            "Optional: the Perplexity model to answer with, e.g. 'Claude Sonnet 5.5' or 'Grok 4.7'. Call list_perplexity_models for the names this account can use. Matching ignores case and punctuation. An unrecognised or tier-locked name returns an error rather than silently falling back. Omit to use the default 'Best' model - because Perplexity remembers the last model chosen, omitting this actively resets the picker instead of inheriting a previous request's choice.",
          examples: ["Best", "Claude Sonnet 5.5", "grok-4.7"],
        },
        mode: {
          type: "string",
          description:
            "Optional: the Perplexity mode. 'Search' (default), 'Computer' (agentic tasks; spends Perplexity credits), or a + menu mode: 'Deep Research' (runs for many minutes and uses Computer), 'Model Council' (several models compare answers) or 'Learn Step by Step'. Call list_perplexity_models for what this account offers. Omit to use 'Search': Perplexity remembers the last mode, so omitting this actively resets it.",
          examples: ["Search", "Deep Research"],
        },
        thinking: {
          type: "boolean",
          description:
            "Optional: turn the selected model's 'Thinking' (extended reasoning) switch on or off. Requires a specific 'model'; 'Best' has no switch. Perplexity remembers the setting per model. Omit to leave it unchanged.",
          examples: [true, false],
        },
      },
      required: ["query"],
    },
    examples: [
      {
        description: "Simple search query",
        input: { query: "What is the weather in London?" },
        output: { response: "The weather in London is currently..." },
      },
      {
        description: "Detailed search query",
        input: { query: "Explain the theory of relativity", detail_level: "detailed" },
        output: {
          response:
            "Albert Einstein's theory of relativity includes Special Relativity and General Relativity...",
        },
      },
    ],
    related_tools: ["chat_perplexity", "get_documentation", "find_apis"],
  },
  {
    name: "list_perplexity_models",
    description:
      "Lists the AI models and modes available in the signed-in Perplexity account, reading them straight from the web UI (model picker, Search/Computer toggle and the + menu modes). Use this before passing 'model' or 'mode' to search or chat_perplexity, since the names track whatever Perplexity currently offers and differ by subscription tier.",
    category: "Configuration",
    keywords: ["model", "models", "mode", "modes", "list", "available", "capabilities", "perplexity"],
    use_cases: [
      "Discovering which models this Perplexity account can use.",
      "Finding the exact model name to pass to the search tool.",
      "Checking which search modes (Search, Computer, Deep Research, Model Council, Learn Step by Step) are available.",
    ],
    inputSchema: {
      type: "object",
      properties: {
        refresh: {
          type: "boolean",
          description:
            "Optional: set false to answer from the last cached list without opening a browser (default: true, which reads the live pickers).",
          examples: [true, false],
        },
      },
      required: [],
    },
    examples: [
      {
        description: "List everything this account can use",
        input: {},
        output: {
          models: [
            { label: "Best", badges: [], selected: true, available: true },
            { label: "Claude Sonnet 5.5", badges: [], selected: false, available: true },
            { label: "Claude Opus 5.5", badges: ["Max"], selected: false, available: false },
          ],
          modes: [{ label: "Search", badges: [], selected: true, available: true }],
          stale: false,
        },
      },
    ],
    related_tools: ["search", "chat_perplexity"],
  },
  {
    name: "generate_image",
    description:
      "Generates an image with Perplexity's image model from a text prompt and saves it to disk (Perplexity's image links expire within about 30 minutes). Returns JSON with the saved file paths, size and the Perplexity thread URL; set include_image to also return the image itself.",
    category: "Image Generation",
    keywords: ["image", "generate", "picture", "illustration", "art", "draw", "create", "perplexity"],
    use_cases: [
      "Creating illustrations, mockups or artwork from a description.",
      "Producing an image file to use in a document or web page.",
    ],
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "What to draw, including style (e.g. 'watercolor', 'photorealistic', 'flat vector icon').",
          examples: ["A small red barn on a snowy hill at sunset, watercolor style"],
        },
        model: {
          type: "string",
          description:
            "Optional: the chat model that handles the request (it then calls Perplexity's image generator). Omit to use 'Best'. The image model itself is set in Perplexity's settings, not here.",
          examples: ["Best", "Claude Sonnet 5.5"],
        },
        output_dir: {
          type: "string",
          description: "Optional: directory to save into (default: $PERPLEXITY_IMAGE_DIR or ~/perplexity-images).",
          examples: ["~/perplexity-images"],
        },
        include_image: {
          type: "boolean",
          description:
            "Optional: also return the image data in the result so it can be viewed directly (default: false; images are 1-3 MB).",
          examples: [false, true],
        },
      },
      required: ["prompt"],
    },
    examples: [
      {
        description: "Generate and save an image",
        input: { prompt: "A small red barn on a snowy hill at sunset, watercolor style" },
        output: {
          images: [{ path: "~/perplexity-images/2026-12-02T18-22-32-000Z-a-small-red-barn-1.png", width: 1536, height: 1024 }],
        },
      },
    ],
    related_tools: ["search"],
  },
] as const;
