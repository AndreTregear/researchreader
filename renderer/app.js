/* ── State ─────────────────────────────────────────── */
let config = {};
let responses = [];
let currentFileType = null; // "pdf" | "md"
let documentText = "";      // full text for context
let screenshotData = null;

const PDFJS_VIEWER = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/web/viewer.html";

/* ── Prompts ──────────────────────────────────────── */
const PROMPTS = {
  explain: (text, ctx) =>
    `You are an AI research assistant. The user is reading a research paper. Here is surrounding context:\n\n---\n${ctx}\n---\n\nThe user highlighted:\n"${text}"\n\nExplain what this means in context. Be concise but thorough. Use plain language where possible.`,
  translate: (text) =>
    `Translate the following text to English. If already English, translate to Spanish. Preserve mathematical notation. Output only the translation.\n\n"${text}"`,
  critique: (text, ctx) =>
    `You are a critical AI research reviewer. Context:\n\n---\n${ctx}\n---\n\nHighlighted:\n"${text}"\n\nBrief critical analysis: assumptions, limitations, potential issues? What questions should a careful reader ask?`,
  related: (text, ctx) =>
    `You are an AI research assistant with deep ML/AI literature knowledge. Context:\n\n---\n${ctx}\n---\n\nHighlighted:\n"${text}"\n\nList 3-5 closely related papers/methods/concepts. For each: title/name + one-sentence description of relevance. Prefer exact paper titles and authors.`,
};

const SCREENSHOT_PROMPT = (q) =>
  `You are an AI research assistant. The user pasted a screenshot from a research paper (formula, graph, table, figure, or diagram). ${q ? `Question: "${q}"` : "Explain what is shown."}\n\nProvide a clear explanation. For formulas, break down each term. For graphs, describe trends. For tables, summarize findings. Be concise but thorough.`;

/* ── Init ──────────────────────────────────────────── */
(async function init() {
  config = await window.api.getConfig();
  bindSettings();
  bindEvents();
  bindIPC();
})();

function bindIPC() {
  window.api.onOpenPdf((filePath) => openPdf(filePath));
  window.api.onOpenMarkdown(({ path, content }) => openMarkdown(path, content));
}

/* ── File Opening ─────────────────────────────────── */
async function openPdf(filePath) {
  currentFileType = "pdf";
  document.getElementById("landing").classList.add("hidden");
  document.getElementById("reader").classList.remove("hidden");
  document.getElementById("file-name").textContent = filePath.split("/").pop();

  const frame = document.getElementById("pdf-frame");
  const mdView = document.getElementById("md-view");
  frame.classList.remove("hidden");
  mdView.classList.add("hidden");

  // Serve PDF via local HTTP server so CDN-hosted pdf.js viewer can fetch it
  const port = await window.api.getPdfServerPort();
  const pdfUrl = `http://127.0.0.1:${port}/${encodeURIComponent(filePath)}`;
  frame.src = `${PDFJS_VIEWER}?file=${encodeURIComponent(pdfUrl)}`;

  // Extract full text for context (background)
  extractPdfText(filePath);
  updateBadge();
}

async function extractPdfText(filePath) {
  // We'll load pdf.js in the renderer to extract text for AI context
  // This runs in background and doesn't affect the viewer
  try {
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
    script.onload = async () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      try {
        const response = await fetch("file://" + filePath);
        const buf = await response.arrayBuffer();
        const doc = await window.pdfjsLib.getDocument({ data: buf }).promise;
        const texts = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const page = await doc.getPage(i);
          const tc = await page.getTextContent();
          texts.push(tc.items.map((t) => t.str).join(" "));
        }
        documentText = texts.join("\n\n");
      } catch (e) {
        console.warn("Text extraction failed:", e);
      }
    };
    if (!window.pdfjsLib) document.head.appendChild(script);
    else script.onload();
  } catch (e) {
    console.warn("PDF text extraction error:", e);
  }
}

function openMarkdown(filePath, content) {
  currentFileType = "md";
  documentText = content;
  document.getElementById("landing").classList.add("hidden");
  document.getElementById("reader").classList.remove("hidden");
  document.getElementById("file-name").textContent = filePath.split("/").pop();

  const frame = document.getElementById("pdf-frame");
  const mdView = document.getElementById("md-view");
  frame.classList.add("hidden");
  mdView.classList.remove("hidden");

  // Configure marked
  marked.setOptions({
    highlight: function (code, lang) {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang }).value;
      }
      return hljs.highlightAuto(code).value;
    },
    breaks: false,
    gfm: true,
  });

  mdView.innerHTML = marked.parse(content);
  updateBadge();
}

function closeFile() {
  currentFileType = null;
  documentText = "";
  responses = [];
  document.getElementById("reader").classList.add("hidden");
  document.getElementById("landing").classList.remove("hidden");
  document.getElementById("ai-responses").innerHTML = "";
  document.getElementById("ai-panel").classList.add("hidden");
  document.getElementById("pdf-frame").src = "";
  document.getElementById("md-view").innerHTML = "";
}

/* ── Text Selection → Action Bar ──────────────────── */
function bindEvents() {
  // Listen for mouseup on the whole document to catch selections
  document.addEventListener("mouseup", handleSelection);

  // Also listen inside the PDF iframe once it loads
  const frame = document.getElementById("pdf-frame");
  frame.addEventListener("load", () => {
    try {
      const innerDoc = frame.contentDocument || frame.contentWindow.document;
      innerDoc.addEventListener("mouseup", (e) => {
        const sel = frame.contentWindow.getSelection();
        const text = sel?.toString().trim();
        if (text && text.length > 2) {
          // Get position relative to outer window
          const range = sel.getRangeAt(0);
          const rect = range.getBoundingClientRect();
          const frameRect = frame.getBoundingClientRect();
          showActionBar(text, {
            x: frameRect.left + rect.left + rect.width / 2,
            y: frameRect.top + rect.bottom + 4,
          });
        }
      });
      innerDoc.addEventListener("mousedown", () => hideActionBar());
    } catch (e) {
      // Cross-origin — can't access iframe doc
      console.warn("Cannot access PDF iframe for selection (cross-origin). Using fallback.");
    }
  });

  // Action buttons
  document.querySelectorAll(".action-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.action;
      const text = document.getElementById("action-bar").dataset.text;
      if (text) runAction(action, text);
    });
  });

  // Dismiss action bar
  document.addEventListener("mousedown", (e) => {
    if (!e.target.closest(".action-bar")) hideActionBar();
  });

  // Screenshot paste
  document.addEventListener("paste", handlePaste);

  // Drag & drop images
  const reader = document.getElementById("reader");
  reader.addEventListener("dragover", (e) => { e.preventDefault(); reader.classList.add("drag-over"); });
  reader.addEventListener("dragleave", () => reader.classList.remove("drag-over"));
  reader.addEventListener("drop", (e) => {
    e.preventDefault();
    reader.classList.remove("drag-over");
    const file = e.dataTransfer.files[0];
    if (file?.type.startsWith("image/")) {
      const r = new FileReader();
      r.onload = () => showScreenshotPreview(r.result);
      r.readAsDataURL(file);
    }
  });

  // Screenshot enter key
  document.getElementById("screenshot-question").addEventListener("keydown", (e) => {
    if (e.key === "Enter") submitScreenshot();
  });

  // Settings: perplexity toggle
  document.getElementById("cfg-perplexity").addEventListener("change", (e) => {
    document.getElementById("cfg-pplx-key-label").classList.toggle("hidden", !e.target.checked);
  });

  // Auto-save settings on change
  document.querySelectorAll("#settings-overlay input").forEach((input) => {
    input.addEventListener("change", saveSettings);
    input.addEventListener("input", saveSettings);
  });
}

function handleSelection() {
  const sel = window.getSelection();
  const text = sel?.toString().trim();
  if (text && text.length > 2) {
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    showActionBar(text, { x: rect.left + rect.width / 2, y: rect.bottom + 4 });
  }
}

function showActionBar(text, pos) {
  const bar = document.getElementById("action-bar");
  bar.dataset.text = text;
  bar.classList.remove("hidden");
  const barW = bar.offsetWidth || 300;
  bar.style.left = Math.max(8, Math.min(pos.x - barW / 2, window.innerWidth - barW - 8)) + "px";
  bar.style.top = Math.min(pos.y, window.innerHeight - 50) + "px";
}

function hideActionBar() {
  document.getElementById("action-bar").classList.add("hidden");
}

/* ── AI Actions ───────────────────────────────────── */
async function runAction(actionId, text) {
  hideActionBar();
  showPanel();
  const ctx = documentText.slice(0, 5000);
  const prompt = PROMPTS[actionId](text, ctx);
  const icons = { explain: "💡", translate: "🌐", critique: "🔬", related: "📚" };
  const labels = { explain: "Explain", translate: "Translate", critique: "Critique", related: "Related Work" };

  const card = addResponseCard({
    icon: icons[actionId], label: labels[actionId], query: text,
  });

  try {
    const result = await window.api.aiQuery({
      messages: [{ role: "user", content: prompt }],
      config,
    });
    setCardContent(card, result);
  } catch (err) {
    setCardContent(card, err.message, true);
  }
}

async function handleScreenshotQuery(imageData, question) {
  showPanel();
  const card = addResponseCard({
    icon: "📸", label: "Screenshot Analysis", query: question || "Analyze this image", image: imageData,
  });

  try {
    const result = await window.api.aiQuery({
      messages: [{
        role: "user",
        content: [
          { type: "image_url", image_url: { url: imageData } },
          { type: "text", text: SCREENSHOT_PROMPT(question) },
        ],
      }],
      config,
    });
    setCardContent(card, result);
  } catch (err) {
    setCardContent(card, err.message, true);
  }
}

/* ── Response Panel ───────────────────────────────── */
function showPanel() {
  document.getElementById("ai-panel").classList.remove("hidden");
}
function hidePanel() {
  document.getElementById("ai-panel").classList.add("hidden");
}
function clearResponses() {
  responses = [];
  document.getElementById("ai-responses").innerHTML = "";
}

function addResponseCard({ icon, label, query, image }) {
  const container = document.getElementById("ai-responses");

  const card = document.createElement("div");
  card.className = "response-card";

  let html = `<div class="response-label">${icon} ${label}</div>`;
  if (query) html += `<div class="response-query">${escapeHtml(query)}</div>`;
  if (image) html += `<img class="response-image" src="${image}" />`;
  html += `<div class="response-content-area"><div class="loading-card"><div class="spinner"></div><span>Thinking...</span></div></div>`;

  card.innerHTML = html;
  container.appendChild(card);
  container.scrollTop = container.scrollHeight;
  return card;
}

function setCardContent(card, content, isError = false) {
  const area = card.querySelector(".response-content-area");
  if (isError) {
    area.innerHTML = `<div class="response-content error">${escapeHtml(content)}</div>`;
  } else {
    // Render AI response as markdown
    const rendered = marked.parse(content);
    area.innerHTML = `<div class="response-content">${rendered}</div>`;
    // Highlight code blocks
    area.querySelectorAll("pre code").forEach((block) => hljs.highlightElement(block));
  }
  const container = document.getElementById("ai-responses");
  container.scrollTop = container.scrollHeight;
}

/* ── Screenshot Handling ──────────────────────────── */
function handlePaste(e) {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith("image/")) {
      e.preventDefault();
      const blob = item.getAsFile();
      const reader = new FileReader();
      reader.onload = () => showScreenshotPreview(reader.result);
      reader.readAsDataURL(blob);
      return;
    }
  }
}

function showScreenshotPreview(dataUrl) {
  screenshotData = dataUrl;
  document.getElementById("screenshot-bar").classList.add("hidden");
  const preview = document.getElementById("screenshot-preview");
  preview.classList.remove("hidden");
  document.getElementById("screenshot-img").src = dataUrl;
  document.getElementById("screenshot-question").value = "";
  document.getElementById("screenshot-question").focus();
}

function submitScreenshot() {
  if (!screenshotData) return;
  const q = document.getElementById("screenshot-question").value.trim();
  handleScreenshotQuery(screenshotData, q);
  cancelScreenshot();
}

function cancelScreenshot() {
  screenshotData = null;
  document.getElementById("screenshot-preview").classList.add("hidden");
  document.getElementById("screenshot-bar").classList.remove("hidden");
}

/* ── Settings ─────────────────────────────────────── */
function toggleSettings() {
  const overlay = document.getElementById("settings-overlay");
  overlay.classList.toggle("hidden");
  if (!overlay.classList.contains("hidden")) populateSettings();
}

function populateSettings() {
  document.getElementById("cfg-baseUrl").value = config.baseUrl || "";
  document.getElementById("cfg-apiKey").value = config.apiKey || "";
  document.getElementById("cfg-model").value = config.model || "";
  document.getElementById("cfg-perplexity").checked = config.usePerplexity || false;
  document.getElementById("cfg-perplexityKey").value = config.perplexityKey || "";
  document.getElementById("cfg-pplx-key-label").classList.toggle("hidden", !config.usePerplexity);
}

function saveSettings() {
  config = {
    baseUrl: document.getElementById("cfg-baseUrl").value,
    apiKey: document.getElementById("cfg-apiKey").value,
    model: document.getElementById("cfg-model").value,
    usePerplexity: document.getElementById("cfg-perplexity").checked,
    perplexityKey: document.getElementById("cfg-perplexityKey").value,
  };
  window.api.saveConfig(config);
  updateBadge();
}

function bindSettings() {
  populateSettings();
}

function updateBadge() {
  const badge = document.getElementById("perplexity-badge");
  if (badge) badge.classList.toggle("hidden", !config.usePerplexity);
}

/* ── Helpers ───────────────────────────────────────── */
function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
