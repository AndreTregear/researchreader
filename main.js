const { app, BrowserWindow, ipcMain, dialog, Menu, globalShortcut, nativeTheme } = require("electron");
const path = require("path");
const fs = require("fs");
const https = require("https");
const http = require("http");

nativeTheme.themeSource = "dark";

// Local HTTP server to serve PDFs to the CDN-hosted pdf.js viewer
let pdfServerPort = 0;

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#0a0a0f",
    titleBarStyle: "hiddenInset",
    frame: process.platform === "darwin" ? false : true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));

  // Open file from CLI arg
  const fileArg = process.argv.find(
    (a) => a.endsWith(".pdf") || a.endsWith(".md") || a.endsWith(".markdown")
  );
  if (fileArg) {
    mainWindow.webContents.once("did-finish-load", () => {
      openFile(path.resolve(fileArg));
    });
  }

  buildMenu();
}

function buildMenu() {
  const template = [
    {
      label: "File",
      submenu: [
        {
          label: "Open File...",
          accelerator: "CmdOrCtrl+O",
          click: () => openFileDialog(),
        },
        { type: "separator" },
        { label: "Quit", accelerator: "CmdOrCtrl+Q", click: () => app.quit() },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "resetZoom" },
        { type: "separator" },
        { role: "toggleDevTools" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function openFileDialog() {
  const { filePaths } = await dialog.showOpenDialog(mainWindow, {
    properties: ["openFile"],
    filters: [
      { name: "Documents", extensions: ["pdf", "md", "markdown"] },
      { name: "PDF", extensions: ["pdf"] },
      { name: "Markdown", extensions: ["md", "markdown"] },
    ],
  });
  if (filePaths.length > 0) openFile(filePaths[0]);
}

function openFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") {
    mainWindow.webContents.send("open-pdf", filePath);
  } else if (ext === ".md" || ext === ".markdown") {
    const content = fs.readFileSync(filePath, "utf-8");
    mainWindow.webContents.send("open-markdown", { path: filePath, content });
  }
}

// ── IPC Handlers ───────────────────────────────────────────────────

ipcMain.handle("open-file-dialog", () => openFileDialog());
ipcMain.handle("get-pdf-server-port", () => pdfServerPort);

ipcMain.handle("read-file", async (_e, filePath) => {
  return fs.readFileSync(filePath, "utf-8");
});

ipcMain.handle("get-config", () => {
  const configPath = path.join(app.getPath("userData"), "config.json");
  try {
    return JSON.parse(fs.readFileSync(configPath, "utf-8"));
  } catch {
    return {
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "",
      model: "deepseek-chat",
      usePerplexity: false,
      perplexityKey: "",
    };
  }
});

ipcMain.handle("save-config", (_e, config) => {
  const configPath = path.join(app.getPath("userData"), "config.json");
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
});

ipcMain.handle("ai-query", async (_e, { messages, config }) => {
  const { apiKey, baseUrl, model, usePerplexity, perplexityKey } = config;
  const url = usePerplexity
    ? "https://api.perplexity.ai/chat/completions"
    : `${baseUrl}/chat/completions`;
  const key = usePerplexity ? perplexityKey : apiKey;
  const mdl = usePerplexity ? "sonar" : model;

  if (!key) throw new Error("No API key configured. Open Settings (Ctrl+,) to add one.");

  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const transport = parsed.protocol === "https:" ? https : http;
    const body = JSON.stringify({
      model: mdl,
      messages,
      max_tokens: 2000,
      stream: false,
    });

    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            if (res.statusCode >= 400) {
              reject(new Error(`API ${res.statusCode}: ${data}`));
              return;
            }
            const json = JSON.parse(data);
            resolve(json.choices?.[0]?.message?.content || "No response.");
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
});

// ── App lifecycle ──────────────────────────────────────────────────

app.commandLine.appendSwitch("disable-gpu-vsync");

app.whenReady().then(async () => {
  // Start local server to serve PDF files with CORS for the CDN pdf.js viewer
  await new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const filePath = decodeURIComponent(req.url.slice(1));
      try {
        const data = fs.readFileSync(filePath);
        res.writeHead(200, {
          "Content-Type": "application/pdf",
          "Access-Control-Allow-Origin": "*",
          "Content-Length": data.length,
        });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end("Not found");
      }
    });
    server.listen(0, "127.0.0.1", () => {
      pdfServerPort = server.address().port;
      resolve();
    });
  });

  createWindow();
});
app.on("window-all-closed", () => app.quit());
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
