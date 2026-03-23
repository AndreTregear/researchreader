# arxiv.reader

Native desktop PDF & Markdown reader with AI-powered quick actions. Built for researchers who live on arxiv.

## What's different from v1

- **Native PDF rendering** — uses pdf.js's full built-in viewer (the same one Firefox uses). Text selection works perfectly because it's the actual pdf.js text layer, not a hand-rolled overlay. You select what you see.
- **Markdown support** — opens `.md` files with proper rendering (syntax highlighting, tables, math blocks, GFM).
- **AI response rendering** — LLM output is rendered as markdown with code highlighting, not raw text.
- **Desktop app** — Electron-based, packages as an AppImage for Linux. No browser CORS issues with API calls.
- **Config persistence** — settings saved to disk (`~/.config/arxiv-reader/config.json`), not localStorage.

## Quick Start (dev)

```bash
./start
```

Requires Node.js 18+ installed.

## Build AppImage

```bash
./build
```

Produces a portable `.AppImage` in `dist/`. Run it directly:

```bash
chmod +x dist/arxiv.reader-2.0.0.AppImage
./dist/arxiv.reader-2.0.0.AppImage
```

Open a file directly from CLI:

```bash
./dist/arxiv.reader-2.0.0.AppImage ~/papers/attention-is-all-you-need.pdf
./dist/arxiv.reader-2.0.0.AppImage ~/notes/research-log.md
```

## Settings

Hit `⚙` or `Ctrl+,` to configure:

| Field | Example |
|-------|---------|
| API Base URL | `https://api.deepseek.com/v1` |
| API Key | `sk-...` |
| Model | `deepseek-chat` |
| Perplexity toggle | Routes through `sonar` for web-grounded answers |

Works with any OpenAI-compatible backend: DeepSeek, OpenAI, Ollama (`http://localhost:11434/v1`), Together, Groq, etc.

## Features

| Action | What it does |
|--------|-------------|
| 💡 **Explain** | Contextual explanation using full document text |
| 🌐 **Translate** | English ↔ Spanish auto-detect |
| 🔬 **Critique** | Flags assumptions, limitations, questions |
| 📚 **Related Work** | Surfaces 3-5 related papers with descriptions |
| 📸 **Screenshots** | Ctrl+V screenshot → AI analyzes formulas/graphs/figures |

## Architecture

```
main.js          Electron main process — file dialogs, AI API calls (native http/https, no CORS)
preload.js       Secure IPC bridge
renderer/
  index.html     Shell with all UI regions
  styles.css     Dark theme
  app.js         All renderer logic — selection handling, markdown, screenshot paste
```

AI calls happen in the main process via Node's native `http`/`https` modules — no CORS, no proxy needed.
