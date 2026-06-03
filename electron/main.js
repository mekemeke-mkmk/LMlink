import { app, BrowserWindow, dialog, ipcMain } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const isDev = !app.isPackaged;
let mainWindow = null;
let projectRoot = null;
const electronDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(electronDir, "..");
const preloadPath = path.join(electronDir, "preload.js");
const indexPath = path.join(appRoot, "index.html");

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1680,
    height: 1080,
    minWidth: 1280,
    minHeight: 800,
    backgroundColor: "#060913",
    title: "LMlink",
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(indexPath);

  if (isDev) {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }
}

app.whenReady().then(() => {
  console.log(`LMlink preload: ${preloadPath}`);
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

function normalizeTarget(target) {
  const trimmed = String(target || "").trim();
  if (!trimmed) throw new Error("Missing target");
  return new URL(trimmed);
}

ipcMain.handle("lmlink:proxy-json", async (_event, { target, options = {} }) => {
  try {
    const targetUrl = normalizeTarget(target);
    const response = await fetch(targetUrl, options);
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      data,
      text,
      headers: Object.fromEntries(response.headers.entries()),
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      statusText: "NETWORK_ERROR",
      data: null,
      text: error?.message || String(error),
      headers: {},
    };
  }
});

ipcMain.handle("lmlink:choose-project-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "プロジェクトフォルダを選択",
    properties: ["openDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  projectRoot = result.filePaths[0];
  return projectRoot;
});

ipcMain.handle("lmlink:list-project-files", async () => {
  if (!projectRoot) return [];

  async function walk(dir, prefix = "") {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const results = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        results.push(...await walk(fullPath, relativePath));
      } else {
        const stat = await fs.stat(fullPath);
        let text = "";
        let isText = /\.(md|txt|json|jsonc|js|mjs|cjs|ts|tsx|jsx|css|html|htm|yml|yaml|toml|ini|py|go|rs|java|kt|cs|php|rb|sql|sh|bat|ps1|env|gitignore|dockerfile)$/i.test(entry.name);
        if (isText && stat.size <= 250000) {
          try {
            text = await fs.readFile(fullPath, "utf8");
          } catch {
            text = "";
          }
        }
        results.push({
          path: relativePath,
          fullPath,
          name: entry.name,
          size: stat.size,
          isText,
          text,
        });
      }
    }
    return results;
  }

  return walk(projectRoot);
});

ipcMain.handle("lmlink:read-file", async (_event, fullPath) => {
  const text = await fs.readFile(fullPath, "utf8");
  const stat = await fs.stat(fullPath);
  return { text, size: stat.size };
});

ipcMain.handle("lmlink:write-file", async (_event, { fullPath, content }) => {
  await fs.writeFile(fullPath, content, "utf8");
  const stat = await fs.stat(fullPath);
  return { size: stat.size };
});
