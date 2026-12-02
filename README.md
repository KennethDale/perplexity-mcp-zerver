# Perplexity MCP Zerver

A minimalist research server implementing the Model Context Protocol (MCP) to deliver AI-powered research capabilities through Perplexity's web interface.

This is a fork of [wysh3/perplexity-mcp-zerver](https://github.com/wysh3/perplexity-mcp-zerver). It fixes the Chrome dependency, adds Pro-account support (a persistent logged-in browser profile, per-request **model**, **mode** and **thinking** selection, a `list_perplexity_models` tool and `generate_image`), and adds guidance for Claude and Cline installation and usage. See [Origins & License](#origins--license) for credits.

[![MCP Compatible](https://img.shields.io/badge/MCP-Compatible-333)]()
[![TypeScript Codebase](https://img.shields.io/badge/TypeScript-Codebase-333)]()
[![Tests Passing](https://img.shields.io/badge/Tests-Passing-333)]()
[![Bun Runtime](https://img.shields.io/badge/Runtime-Bun-333)]()

## Research Capabilities

- **Intelligent Web Research**: Search and summarize content without API limits
- **Persistent Conversations**: Maintain context with local SQLite chat storage
- **Model or mode selection fails**
- The pickers only exist for a signed-in account: run `bun run login` first
- Perplexity changes its composer UI from time to time. `bun run inspect` (after `bun run build`) dumps the current composer layout and is the starting point for fixing selectors
- Max-only models report `available: false` on a Pro account; ask `list_perplexity_models` for what you can use

**Content Extraction**: Clean article extraction with GitHub repository parsing
- **Developer Tooling**: Documentation retrieval, API discovery, code analysis
- **Keyless Operation**: Browser automation replaces API key requirements
- **Pro Account Support**: Optional logged-in session to choose models, modes and Thinking per request
- **Image Generation**: Create images with Perplexity and save them to disk

---

## Available Tools

### Search (`search`)
Perform research queries with configurable depth  
Optionally pick the AI model (`model`), search mode (`mode`) and Thinking switch (`thinking`) — see [Choosing a model or mode](#-choosing-a-model-or-mode)  
*Returns raw text results*

### Generate Image (`generate_image`)
Create an image from a text prompt with Perplexity's image model (requires a signed-in account). Arguments: `prompt` (required), `model` (the chat model that handles the request, default Best), `output_dir` and `include_image`. The file is downloaded straight away (Perplexity's image links expire within about 30 minutes) to `output_dir`, else `$PERPLEXITY_IMAGE_DIR`, else `~/perplexity-images`.  
*Returns JSON with the saved paths, size and the Perplexity thread URL; `include_image: true` also returns the image itself (1-3 MB)*

### List Models (`list_perplexity_models`)
Report the AI models and search modes the signed-in account can actually use, read live from Perplexity's own pickers  
*Returns JSON with `models`, `modes` and a `stale` flag*

### Get Documentation (`get_documentation`)
Retrieve technical documentation with examples  
*Returns structured documentation*

### Find APIs (`find_apis`)
Discover relevant APIs for development needs  
*Returns API listings and descriptions*

### Check Deprecated Code (`check_deprecated_code`)
Analyze code snippets for outdated patterns  
*Returns analysis report*

### Extract URL Content (`extract_url_content`)
Parse web content with automatic GitHub handling  
*Returns structured content metadata*

### Chat (`chat_perplexity`)
Persistent conversations with context history  
Also accepts `model`, `mode` and `thinking`  
*Returns conversation state in JSON format*

---

## Getting Started

### Prerequisites
- Bun runtime
- Node.js 18+ (for TypeScript compilation)
- ~350 MB of free disk space for the browser (see below)

You do **not** need Google Chrome installed. On `bun install`, Puppeteer downloads
its own pinned *Chrome for Testing* build into `~/.cache/puppeteer`. It is never
installed into `/Applications`, has no auto-updater, and is not registered with
your OS — deleting that directory removes it completely.

### Installation
```bash
git clone https://github.com/KennethDale/perplexity-mcp-zerver.git
cd perplexity-mcp-zerver
bun install
bun run build
```

### Configuration
Add to your MCP configuration file:
```json
{
  "mcpServers": {
    "perplexity-server": {
      "command": "bun",
      "args": ["/absolute/path/to/build/main.js"],
      "timeout": 300
    }
  }
}
```

> **Use an absolute path for `bun`, not the bare command**, in any GUI client
> (Claude Desktop, VS Code, Cursor). Apps launched from Finder or the Dock do not
> inherit your shell `PATH`, so a bare `bun` fails with *command not found* even
> though it works in your terminal. Run `which bun` and paste the full path —
> typically `/opt/homebrew/bin/bun` (Apple Silicon), `/usr/local/bin/bun`
> (Intel macOS), or `~/.bun/bin/bun`. Terminal-launched clients are unaffected.

The `timeout` field is Cline-specific. Claude Code and Claude Desktop ignore it
harmlessly, so you can leave it in a shared snippet or omit it per client.

Both the SQLite history and the browser profile resolve independently of the
working directory, so no `cwd` is needed in any client.

#### Claude Code (CLI)
```bash
claude mcp add perplexity-server --scope user -- "$(which bun)" /absolute/path/to/build/main.js
```
`--scope user` makes the server available in every project; use `--scope project`
to commit it to a single repository's `.mcp.json` instead. Verify with
`claude mcp list`, which reports a health check per server. Tools then appear as
`mcp__perplexity-server__search`, `mcp__perplexity-server__generate_image`, and so on.

Run `bun run build` after every `git pull` or source change: the server executes the
compiled `build/main.js`, not the TypeScript sources.

#### Claude Desktop
Edit the config file directly, then restart the app:

| Platform | Path |
|----------|------|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| Linux | `~/.config/Claude/claude_desktop_config.json` |

**Quit Claude Desktop before editing.** It rewrites this file on exit, which
silently discards changes made while it was running.

#### Cline (VS Code / Cursor)
Open *MCP Servers → Configure MCP Servers* in the Cline panel, or edit
`cline_mcp_settings.json` under the extension's `globalStorage` directory. Cline
supports two extra fields:

```json
{
  "mcpServers": {
    "perplexity-server": {
      "command": "/absolute/path/to/bun",
      "args": ["/absolute/path/to/build/main.js"],
      "timeout": 300,
      "disabled": false,
      "autoApprove": [
        "search",
        "get_documentation",
        "find_apis",
        "check_deprecated_code",
        "extract_url_content",
        "chat_perplexity",
        "list_perplexity_models"
      ]
    }
  }
}
```

`autoApprove` takes bare tool names and runs those tools without a confirmation
click. Raise `timeout` well above the default — these tools drive a real browser
and routinely take tens of seconds.

### Usage
Initiate commands through your MCP client:
- "Use perplexity to research quantum computing advancements"
- "Ask perplexity-server for React 18 documentation"
- "Begin conversation with perplexity about neural networks"
- "Search with perplexity using Claude Sonnet 5.5 with thinking on: how does Raft handle leader election?"
- "Ask perplexity which models I can use" (calls `list_perplexity_models`)
- "Use perplexity to generate an image of a red barn on a snowy hill at sunset"

---

## Automatic Delegation

By default you must ask for these tools by name. To have a client reach for them
on its own, the setup differs per client — and one common approach does not work
at all.

### Claude Code: a research subagent

Claude Code can route research to a dedicated subagent that runs in its own
context window, so lengthy search output never reaches your main conversation.
Create `~/.claude/agents/perplexity-research.md` (user level, available
everywhere) or `.claude/agents/` inside a project:

```markdown
---
name: perplexity-research
description: Researches current/external information via Perplexity — live web facts, library and API documentation, deprecation checks, and full-text extraction of URLs. Use proactively whenever a question depends on information newer than the training cutoff, on a third-party library's current API, or on what a specific web page actually says. Not for questions answerable from this repository's own code.
tools: mcp__perplexity-server__*, Read, Grep, Glob
---

Pick the single best tool and query — these tools are browser-driven and slow.
Report source URLs and "as of" dates for time-sensitive answers. If a tool fails
or hits a Perplexity login wall, say so rather than answering from memory.
```

The `description` field drives delegation: Claude reads it to decide when the
subagent applies, and phrases like *use proactively* bias it toward delegating
without being asked. Keep the exclusions in there too — saying what the agent is
**not** for prevents it being invoked for questions the local codebase answers.

`mcp__perplexity-server__*` grants every tool from this server; the server
segment must be literal, but the tool name accepts globs. Including
`Read`/`Grep`/`Glob` lets the agent pull real code off disk to pass to
`check_deprecated_code` instead of paraphrasing it.

To skip permission prompts, add an allow rule in `~/.claude/settings.json`:

```json
{
  "permissions": {
    "allow": ["mcp__perplexity-server"]
  }
}
```

`mcp__perplexity-server` (server-level) and `mcp__perplexity-server__<tool>` both
work as allow rules. A bare `mcp__*` does **not** — unanchored allow globs are
skipped with a warning.

Delegation is a heuristic, not a guarantee. To force it, name the agent:
*"use perplexity-research to check the current Puppeteer API"*.

### Cline: rules, not subagents

**Cline subagents cannot use MCP servers.** They are read-only research agents
restricted to `read_file`, `list_files`, `search_files`,
`list_code_definition_names`, read-only `execute_command`, and `use_skill` — the
documentation explicitly excludes MCP access. There is no configuration that
grants a Cline subagent these tools.

Instead, instruct the main agent with a rules file — `.clinerules` in a project,
or a Markdown file under `~/Documents/Cline/Rules/` to apply globally:

```markdown
# Perplexity MCP

Server `perplexity-server` is connected. Use it instead of guessing.

Reach for it when: info is newer than the training cutoff; a third-party
library's current API matters; the contents of a specific URL matter.

Not for questions the local codebase answers — grep first.
Report source URLs and "as of" dates. Browser-driven and slow: one good query
beats three vague ones.
```

Combined with `autoApprove` above, Cline calls the tools unprompted. The
tradeoff versus a real subagent is context: results land in the main agent's
context window rather than a separate one.

### Claude Desktop

No subagent or rules mechanism — it uses the tools directly once configured.

---

## 🔐 Pro Account Support (Optional)

Use your Perplexity Pro subscription for higher limits and access to the frontier models — and, once signed in, to pick between them per query (see [Choosing a model or mode](#-choosing-a-model-or-mode)).

### One-Time Setup
```bash
bun run build
bun run login
```

A browser window will open, so `login` needs a display. On a headless server, run it
inside a desktop or VNC session, or point it at an existing X display
(for example `DISPLAY=:1 bun run login`). **Log in using email** (recommended for best compatibility), then close the browser. Your session is now saved!

> **Note**: Google/SSO login may work but email login is more reliable with the browser automation.

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PERPLEXITY_BROWSER_DATA_DIR` | `~/.perplexity-mcp` | Browser profile directory |
| `PERPLEXITY_PERSISTENT_PROFILE` | `true` | Set to `false` for anonymous mode |
| `PERPLEXITY_IMAGE_DIR` | `~/perplexity-images` | Where `generate_image` saves files (a per-call `output_dir` overrides it) |

The browser profile holds your logged-in Perplexity session (cookies and tokens). It lives outside the repository by default; treat it like a password and never commit it.

---

## 🧠 Choosing a model or mode

`search` and `chat_perplexity` accept three optional arguments, `model`, `mode` and `thinking`. All drive Perplexity's own composer pickers, so **both require a signed-in account** (`bun run login`) — anonymous sessions render no pickers.

### Discover what's available

Model names change as Perplexity adds and renames them, and which ones you get depends on your subscription. Rather than hardcoding a list, ask:

```jsonc
// list_perplexity_models  →
{
  "models": [
    { "label": "Best",              "badges": [],      "selected": true,  "available": true },
    { "label": "Claude Sonnet 5.5", "badges": [],      "selected": false, "available": true },
    { "label": "Claude Opus 5.5",   "badges": ["Max"], "selected": false, "available": false }
  ],
  "modes": [
    { "label": "Search",        "badges": [], "selected": true,  "available": true },
    { "label": "Deep Research", "badges": [], "selected": false, "available": true }
  ],
  "stale": false
}
```

- `available: false` marks entries your plan can't select — Max-only models on a Pro account, for example. Requesting one returns an error naming what you *can* use.
- `stale: true` means the live pickers couldn't be read and the answer came from the on-disk cache (`~/.perplexity-mcp/model-catalog.json`).
- Pass `refresh: false` to answer from that cache without launching a browser.

### Using them

```jsonc
{ "query": "...", "model": "Claude Sonnet 5.5" }   // exact label
{ "query": "...", "model": "claude-sonnet-5.5" }   // case and punctuation are ignored
{ "query": "...", "model": "grok" }                // unique prefixes work
{ "query": "...", "model": "Kimi K3", "thinking": true }
{ "query": "...", "mode": "Deep Research" }
```

An unrecognised name is an error listing the valid ones — it never silently falls back. An ambiguous prefix (`gpt-6` when several `GPT-6.x` models exist) is also an error.

### Modes (composer layout as of 2026-12)

Perplexity replaced the mode dropdown. `mode` now accepts:

- `Search` (default) and `Computer`: the segmented toggle. **Computer spends Perplexity credits.**
- `Deep Research`, `Model Council`, `Learn Step by Step`: picked from the composer's **+** menu and shown as a removable chip. Deep Research runs on Computer.

The toggle and the chip persist on the account, so a request without `mode` removes any chip and switches back to Search. Outside Search the model picker offers its own list (headed "Default").

`thinking: true|false` sets the selected model's Thinking switch (named models only; "Best" has none). The switch reads "on" again on each new thread, so pass it on every request that needs it. The server cannot verify that "off" took effect, because the menu closes on click.

### Omitting `model` resets to "Best"

Perplexity stores the selected model **on your account** — it survives browser restarts and would otherwise leak into every later query. So omitting `model` doesn't mean "leave the picker alone", it means "put it back to Best":

```jsonc
{ "query": "A", "model": "Grok 4.7" }   // runs on Grok 4.7
{ "query": "B" }                        // runs on Best, not Grok 4.7
```

The picker is only touched when it has drifted, so a normal search costs nothing extra. `mode` behaves the same way, defaulting back to `Search`.

### Caveats

- **Not every mode has a model picker.** "Learn Step by Step" renders none, so combining it with `model` is an error; use the mode on its own.
- **Without a login you get the list but not the choice.** A signed-out session still shows every model, but all of them come back `available: false` and only the `Search` mode is selectable. Plain searches keep working; requesting a specific model returns an error.
- **Long modes need a bigger client timeout.** "Deep Research" can run for many minutes. The server raises its own limits automatically, but your MCP client has its own — in Cline that's the `timeout` field in the server config.

---

## Technical Comparison

| Feature              | This Implementation | Traditional APIs |
|----------------------|---------------------|------------------|
| Authentication       | None required       | API keys         |
| Cost                 | Free                | Usage-based      |
| Data Privacy         | Local processing    | Remote servers   |
| GitHub Integration   | Native support      | Limited          |
| History Persistence  | SQLite storage      | Session-based    |

---

## Troubleshooting

**Server Connection Issues**
1. Verify absolute path in configuration
2. Confirm Node.js installation with `node -v`
3. Ensure build completed successfully

**Works in the Terminal, Fails in Claude Desktop / VS Code**

Almost always a `PATH` problem, not a server problem. GUI apps launched from
Finder or the Dock do not source your shell profile, so `"command": "bun"` fails
with *command not found* while the identical config works from a terminal.
Replace it with the output of `which bun`. The same applies to `npx`, `uvx`, and
any other runtime installed via Homebrew, mise, asdf, or nvm.

If a Claude Desktop config edit seems to vanish, you edited it while the app was
running — it rewrites the file on quit. Quit first, then edit.

Verify the server independently of any client:

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
  | bun build/main.js
```

A healthy server logs its startup lines and returns two JSON-RPC responses, the
second listing all eight tools. This exercises only the MCP handshake — it never
drives the browser, so it passes even when the Perplexity session is logged out.

**Browser Fails to Launch**

Errors mentioning `dlopen`, a missing `.framework`, or `Could not find Chrome` mean
the Chrome for Testing download is missing or was only partially extracted.
Reinstall it with the CLI pinned to this project's Puppeteer version:

```bash
./node_modules/.bin/puppeteer browsers install chrome
```

Do **not** use `npx puppeteer browsers install chrome` — `npx` fetches the *latest*
Puppeteer and installs the Chrome build that version pins, which this project will
ignore. The install can also appear to succeed while leaving a truncated bundle
behind; if the problem persists, delete `~/.cache/puppeteer/chrome` first and rerun
the command above.

**`bun run login` Fails to Open**
- `bun run login` runs the compiled `build/login.js`, so run `bun run build` first
- It opens a visible browser window, so it needs a display. Over ssh or on a headless server, set `DISPLAY` to a running X/VNC display (for example `DISPLAY=:1 bun run login`)
- Stop the MCP server before logging in — both share the `~/.perplexity-mcp` profile
  and the second one to start will be blocked by the profile lock

**Content Extraction**
- GitHub paths must use full repository URLs
- Adjust link recursion depth in source configuration

---

## Origins & License

Fork of - [wysh3/perplexity-mcp-zerver](https://github.com/wysh3/perplexity-mcp-zerver) (original work by wysh3 and sm-moshi)  
based on - [DaInfernalCoder/perplexity-researcher-mcp](https://github.com/DaInfernalCoder/perplexity-researcher-mcp)  
refactored from - [sm-moshi/docshunter](https://github.com/sm-moshi/docshunter)  

Licensed under **GNU GPL v3.0** - [View License](LICENSE)

---

> This project interfaces with Perplexity via browser automation. Use responsibly and ethically. Stability depends on Perplexity's website consistency. Educational use only.
