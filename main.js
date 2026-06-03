const bridge = window.lmlink || null;
const isDesktop = Boolean(bridge);
const storageKey = "lmlink-state-v4";
const proxyPrefix = "/api/proxy?target=";

const state = {
  nodes: [],
  logs: [],
  chat: [],
  output: "",
  project: {
    name: "",
    files: [],
    selectedAt: "",
    activePath: "",
    editable: false,
  },
};

const els = {
  connectionCount: document.getElementById("connectionCount"),
  connectionForm: document.getElementById("connectionForm"),
  promptForm: document.getElementById("promptForm"),
  seedDemo: document.getElementById("seedDemo"),
  clearAll: document.getElementById("clearAll"),
  serverStatusList: document.getElementById("serverStatusList"),
  roomStatus: document.getElementById("roomStatus"),
  chatRoom: document.getElementById("chatRoom"),
  logList: document.getElementById("logList"),
  outputPanel: document.getElementById("outputPanel"),
  modelPickArea: document.getElementById("modelPickArea"),
  modelSelect: document.getElementById("modelSelect"),
  modelHint: document.getElementById("modelHint"),
  diagnoseModelsBtn: document.getElementById("diagnoseModelsBtn"),
  nodeTemplate: document.getElementById("nodeTemplate"),
  logTemplate: document.getElementById("logTemplate"),
  chatTemplate: document.getElementById("chatTemplate"),
  modelItemTemplate: document.getElementById("modelItemTemplate"),
  projectFolderInput: document.getElementById("projectFolderInput"),
  openProjectFolderBtn: document.getElementById("openProjectFolderBtn"),
  projectSummary: document.getElementById("projectSummary"),
  projectFiles: document.getElementById("projectFiles"),
  editorStatus: document.getElementById("editorStatus"),
  editorToolbar: document.getElementById("editorToolbar"),
  editorFileName: document.getElementById("editorFileName"),
  editorFileMeta: document.getElementById("editorFileMeta"),
  fileEditor: document.getElementById("fileEditor"),
  reloadFileBtn: document.getElementById("reloadFileBtn"),
  saveFileBtn: document.getElementById("saveFileBtn"),
};

let projectFileHandles = new Map();

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && typeof saved === "object") Object.assign(state, saved);
  } catch {}
}

function save() {
  localStorage.setItem(storageKey, JSON.stringify(state));
}

function timeLabel(date = new Date()) {
  return new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(date);
}

function excerpt(text, max = 120) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max)}...` : value;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdown(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function renderMarkdown(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  let html = "";
  let inUl = false;
  let inOl = false;
  let inCode = false;
  let codeBuffer = [];

  const closeLists = () => {
    if (inUl) html += "</ul>";
    if (inOl) html += "</ol>";
    inUl = false;
    inOl = false;
  };

  const flushCode = () => {
    html += `<pre><code>${escapeHtml(codeBuffer.join("\n"))}</code></pre>`;
    codeBuffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.startsWith("```")) {
      if (inCode) {
        flushCode();
        inCode = false;
      } else {
        closeLists();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuffer.push(rawLine);
      continue;
    }
    if (!line.trim()) {
      closeLists();
      continue;
    }
    if (/^#{1,3}\s+/.test(line)) {
      closeLists();
      const level = line.match(/^#{1,3}/)[0].length;
      html += `<h${level}>${renderInlineMarkdown(line.slice(level + 1).trim())}</h${level}>`;
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (inOl) {
        html += "</ol>";
        inOl = false;
      }
      if (!inUl) {
        html += "<ul>";
        inUl = true;
      }
      html += `<li>${renderInlineMarkdown(line.replace(/^[-*]\s+/, ""))}</li>`;
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      if (inUl) {
        html += "</ul>";
        inUl = false;
      }
      if (!inOl) {
        html += "<ol>";
        inOl = true;
      }
      html += `<li>${renderInlineMarkdown(line.replace(/^\d+\.\s+/, ""))}</li>`;
      continue;
    }
    closeLists();
    html += `<p>${renderInlineMarkdown(line)}</p>`;
  }

  if (inCode) flushCode();
  closeLists();
  return html;
}

function log(kind, message) {
  state.logs.unshift({ kind, message, time: timeLabel() });
  state.logs = state.logs.slice(0, 100);
  save();
  renderLogs();
}

function pushChat(author, role, body) {
  state.chat.push({ author, role, body, time: timeLabel() });
  state.chat = state.chat.slice(-160);
  save();
  renderChat();
}

function setOutput(text) {
  state.output = text;
  save();
  renderOutput();
}

function isTextLike(fileName) {
  return /\.(md|txt|json|jsonc|js|mjs|cjs|ts|tsx|jsx|css|html|htm|yml|yaml|toml|ini|py|go|rs|java|kt|cs|php|rb|sql|sh|bat|ps1|env|gitignore|dockerfile)$/i.test(fileName);
}

function pathBaseName(fullPath) {
  return String(fullPath).split(/[\\/]/).filter(Boolean).pop() || "project";
}

async function walkDirectoryEntries(dirHandle, prefix = "") {
  const results = [];
  for await (const entry of dirHandle.values()) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === "file") {
      results.push({ kind: "file", path, handle: entry });
    } else if (entry.kind === "directory") {
      results.push(...await walkDirectoryEntries(entry, path));
    }
  }
  return results;
}

function normalizeBaseUrl(url) {
  const trimmed = String(url || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return trimmed.endsWith("/v1") ? trimmed : `${trimmed}/v1`;
}

function proxyUrl(url) {
  return `${proxyPrefix}${encodeURIComponent(url)}`;
}

function explainFetchError(error) {
  const message = error?.message || String(error);
  if (/NETWORK_ERROR/i.test(message)) return message;
  if (error?.name === "AbortError") return "応答待ちがタイムアウトしました。LM Studio 側でサーバーが起動しているか確認してください。";
  if (/Failed to fetch|NetworkError|TypeError/i.test(message)) {
    return "通信失敗です。LM Studio サーバー未起動、URL誤り、またはブラウザの CORS 制限の可能性があります。";
  }
  return message;
}

async function requestJson(url, options = {}) {
  if (isDesktop) {
    if (!bridge) {
      throw new Error("Desktop bridge is unavailable. preload.js may not have loaded.");
    }
    const response = await bridge.proxyJson(url, options);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} @ ${url}${response.text ? `: ${excerpt(response.text, 400)}` : ""}`);
    }
    if (typeof response.data === "string") {
      try {
        return JSON.parse(response.data);
      } catch {
        return response.data;
      }
    }
    return response.data;
  }

  const response = await fetch(proxyUrl(url), options);
  const text = await response.text().catch(() => "");
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText} @ ${url}${text ? `: ${excerpt(text, 400)}` : ""}`);
  }
  return text ? JSON.parse(text) : null;
}

async function fetchModels(serverUrl) {
  const baseUrl = normalizeBaseUrl(serverUrl);
  const attempts = [`${baseUrl}/models`, `${baseUrl.replace(/\/v1$/, "/api/v1")}/models`];
  let lastError = null;

  for (const url of attempts) {
    try {
      const data = await requestJson(url);
      const candidates =
        Array.isArray(data?.data) ? data.data :
        Array.isArray(data?.models) ? data.models :
        Array.isArray(data) ? data :
        [];

      const models = candidates
        .map((item) => {
          if (typeof item === "string") return item;
          return item?.id || item?.name || item?.model || "";
        })
        .filter(Boolean)
        .map(String);

      if (models.length) return models;

      if (data && typeof data === "object") {
        const keys = Object.keys(data).join(", ");
        lastError = new Error(`モデル一覧の形式を認識できませんでした。url=${url} keys=${keys}`);
      } else {
        lastError = new Error(`モデル一覧が空でした。url=${url}`);
      }
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error(`モデル一覧を取得できませんでした。url=${attempts.join(" | ")}`);
}

async function diagnoseModelEndpoints(serverUrl) {
  const baseUrl = normalizeBaseUrl(serverUrl);
  const attempts = [`${baseUrl}/models`, `${baseUrl.replace(/\/v1$/, "/api/v1")}/models`];
  const lines = [];
  for (const url of attempts) {
    if (!bridge) {
      throw new Error("Desktop bridge is unavailable. preload.js may not have loaded.");
    }
    const response = await bridge.proxyJson(url, {});
    lines.push(
      `${url} -> ${response.ok ? "OK" : "NG"} ${response.status} ${response.statusText}\n${excerpt(response.text || JSON.stringify(response.data || ""), 500)}`
    );
  }
  return lines.join("\n\n");
}

function buildAgentSystemPrompt(node, userPrompt) {
  const bugFixRequest = /(修正|バグ|bug|fix|直して|取り除いて|edit|modify|implement)/i.test(userPrompt);
  const lines = [
    `You are ${node.name}, a ${node.role} agent working inside LMlink.`,
    "Be concrete and action-oriented.",
    "If the user asks for a fix or change, do not only explain it. Provide the actual code edits or exact file-level changes first.",
    "If enough context exists, proceed with a patch-minded answer instead of asking follow-up questions.",
    "Only ask clarifying questions when the missing information blocks safe progress.",
    "Prefer concise, directly usable outputs.",
  ];
  if (bugFixRequest) {
    lines.push(
      "This is a bug-fix request. Prioritize code changes, file edits, and explicit implementation steps.",
      "Do not respond with a generic analysis-only answer.",
      "List the files to change, what to change, and if possible provide patch-like code."
    );
  }
  lines.push("", "Shared project context:", projectContextText());
  return lines.join("\n");
}

function projectContextText() {
  if (!state.project.files.length) return "プロジェクトフォルダはまだ選択されていません。";
  const lines = [
    `Project: ${state.project.name}`,
    `Selected at: ${state.project.selectedAt}`,
    `Files: ${state.project.files.length}`,
    "",
  ];
  for (const file of state.project.files.slice(0, 20)) {
    lines.push(`- ${file.path} (${file.size} bytes)`);
    if (file.text) lines.push(`  snippet: ${excerpt(file.text, 240)}`);
  }
  return lines.join("\n");
}

async function readProjectFiles(fileList) {
  const files = Array.from(fileList || []);
  const selectedAt = timeLabel();
  const projectName = files[0]?.webkitRelativePath?.split("/")?.[0] || files[0]?.name || "project";
  const projectFiles = [];

  for (const file of files.slice(0, 200)) {
    const relativePath = file.webkitRelativePath || file.name;
    const entry = {
      path: relativePath,
      name: file.name,
      size: file.size,
      type: file.type || "",
      text: "",
      isText: isTextLike(file.name),
      editable: isTextLike(file.name),
    };
    if (entry.isText && file.size <= 250000) {
      try {
        entry.text = await file.text();
      } catch {
        entry.text = "";
      }
    }
    projectFiles.push(entry);
  }

  state.project = {
    name: projectName,
    files: projectFiles,
    selectedAt,
    activePath: "",
    editable: false,
  };
  projectFileHandles = new Map();
  save();
  render();
  log("project", `プロジェクトフォルダを読み込みました: ${projectName}`);
}

async function openEditableProjectFolder() {
  if (bridge) {
    const folder = await bridge.chooseProjectFolder();
    if (!folder) return;
    const files = await bridge.listProjectFiles();
    projectFileHandles = new Map(files.map((file) => [file.path, file.fullPath]));
    state.project = {
      name: pathBaseName(folder),
      files: files.map((file) => ({ ...file, editable: file.isText })),
      selectedAt: timeLabel(),
      activePath: "",
      editable: true,
    };
    save();
    render();
    log("project", `編集可能フォルダを開きました: ${state.project.name}`);
    return;
  }

  if (!window.showDirectoryPicker) {
    log("error", "このブラウザはフォルダ編集機能に対応していません");
    return;
  }

  const dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
  const entries = await walkDirectoryEntries(dirHandle);
  const files = [];
  projectFileHandles = new Map();

  for (const entry of entries) {
    if (entry.kind !== "file") continue;
    const file = await entry.handle.getFile();
    const textLike = isTextLike(file.name);
    const record = {
      path: entry.path,
      name: entry.handle.name,
      size: file.size,
      type: file.type || "",
      text: "",
      isText: textLike,
      editable: textLike,
    };
    if (textLike && file.size <= 250000) {
      try {
        record.text = await file.text();
      } catch {
        record.text = "";
      }
    }
    files.push(record);
    projectFileHandles.set(entry.path, entry.handle);
  }

  state.project = {
    name: dirHandle.name || "project",
    files,
    selectedAt: timeLabel(),
    activePath: "",
    editable: true,
  };
  save();
  render();
  log("project", `編集可能フォルダを開きました: ${state.project.name}`);
}

async function loadProjectFile(path) {
  const handle = projectFileHandles.get(path);
  if (!handle) return;
  let text = "";
  let size = 0;
  if (bridge) {
    const data = await bridge.readFile(handle);
    text = data.text;
    size = data.size;
  } else {
    const file = await handle.getFile();
    text = await file.text();
    size = file.size;
  }
  state.project.activePath = path;
  els.editorFileName.textContent = path;
  els.editorFileMeta.textContent = `${size} bytes`;
  els.editorStatus.textContent = "編集中";
  els.editorToolbar.classList.remove("hidden");
  els.fileEditor.disabled = false;
  els.fileEditor.value = text;
  save();
  render();
}

async function saveProjectFile() {
  const path = state.project.activePath;
  if (!path) return;
  const handle = projectFileHandles.get(path);
  if (!handle) {
    log("error", "このファイルは保存できません");
    return;
  }
  if (bridge) {
    const result = await bridge.writeFile(handle, els.fileEditor.value);
    const target = state.project.files.find((item) => item.path === path);
    if (target) {
      target.size = result.size;
      target.text = els.fileEditor.value;
    }
  } else {
    const writable = await handle.createWritable();
    await writable.write(els.fileEditor.value);
    await writable.close();
  }
  log("project", `${path} を保存しました`);
  render();
}

function renderProject() {
  els.projectFiles.innerHTML = "";
  if (!state.project.files.length) {
    els.projectSummary.textContent = "まだプロジェクトフォルダは選択されていません。";
    els.editorStatus.textContent = "編集対象のファイルを選択してください。";
    els.editorToolbar.classList.add("hidden");
    return;
  }
  const totalSize = state.project.files.reduce((sum, item) => sum + item.size, 0);
  els.projectSummary.textContent = `${state.project.name} / ${state.project.files.length} files / ${(totalSize / 1024).toFixed(1)} KB${state.project.editable ? " / editable" : ""}`;
  for (const file of state.project.files.slice(0, 15)) {
    const item = document.createElement("div");
    item.className = "project-file";
    if (file.path === state.project.activePath) item.classList.add("active");
    item.innerHTML = `<strong>${file.path}</strong><span class="muted">${file.size} bytes${file.isText ? "" : " / binary"}</span>`;
    item.addEventListener("click", async () => {
      if (!file.isText) {
        els.editorStatus.textContent = "このファイルはテキストではないため編集できません。";
        els.editorToolbar.classList.add("hidden");
        els.fileEditor.disabled = true;
        els.fileEditor.value = "";
        return;
      }
      try {
        await loadProjectFile(file.path);
      } catch (error) {
        log("error", `ファイルを開けませんでした: ${explainFetchError(error)}`);
      }
    });
    els.projectFiles.append(item);
  }
  if (state.project.files.length > 15) {
    const more = document.createElement("p");
    more.className = "muted";
    more.textContent = `他 ${state.project.files.length - 15} 件`;
    els.projectFiles.append(more);
  }
}

function addNode(node) {
  state.nodes.unshift({
    id: crypto.randomUUID(),
    status: "online",
    models: [],
    selectedModel: node.selectedModel || "",
    modelState: node.modelState || "unknown",
    ...node,
  });
  save();
  render();
  log("connection", `${node.name} を接続しました (${node.role})`);
}

function updateNode(nodeId, patch) {
  const node = state.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  Object.assign(node, patch);
  save();
  render();
}

async function refreshNodeModels(node) {
  const models = await fetchModels(node.url);
  const nextState = { models };
  if (!models.length) {
    nextState.modelState = "missing";
    nextState.selectedModel = "";
    log("warning", `${node.name} にはまだロード済みモデルがありません`);
  } else if (models.length === 1) {
    nextState.modelState = "single";
    nextState.selectedModel = models[0];
    log("model", `${node.name} は単一モデル ${nextState.selectedModel} を自動選択しました`);
  } else {
    nextState.modelState = "multiple";
    nextState.selectedModel = node.selectedModel && models.includes(node.selectedModel) ? node.selectedModel : models[0];
    log("model", `${node.name} は複数モデルを検出しました。${nextState.selectedModel} を使用します`);
  }
  updateNode(node.id, nextState);
}

async function callLmStudio(node, prompt) {
  const baseUrl = normalizeBaseUrl(node.url);
  const model = node.selectedModel || "";
  const payload = {
    model,
    messages: [
      { role: "system", content: buildAgentSystemPrompt(node, prompt) },
      { role: "user", content: prompt },
    ],
    temperature: 0.7,
  };

  if (isDesktop) {
    if (!bridge) {
      throw new Error("Desktop bridge is unavailable. preload.js may not have loaded.");
    }
    const response = await bridge.proxyJson(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(node.apiKey ? { Authorization: `Bearer ${node.apiKey}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      if (response.status === 404) {
        throw new Error("指定モデルが見つかりません。LM Studio でそのモデルがロードされているか確認してください。");
      }
      throw new Error(`HTTP ${response.status} ${response.statusText} @ ${baseUrl}/chat/completions${response.text ? `: ${excerpt(response.text)}` : ""}`);
    }
    return excerpt(response.data?.choices?.[0]?.message?.content ?? "", 4000);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(proxyUrl(`${baseUrl}/chat/completions`), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(node.apiKey ? { Authorization: `Bearer ${node.apiKey}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      if (response.status === 404) {
        throw new Error("指定モデルが見つかりません。LM Studio でそのモデルがロードされているか確認してください。");
      }
      throw new Error(`HTTP ${response.status} ${response.statusText} @ ${baseUrl}/chat/completions${text ? `: ${excerpt(text)}` : ""}`);
    }
    const data = text ? JSON.parse(text) : null;
    return excerpt(data?.choices?.[0]?.message?.content ?? "", 4000);
  } finally {
    clearTimeout(timeout);
  }
}

function renderNodes() {
  els.serverStatusList.innerHTML = "";
  if (!state.nodes.length) {
    els.serverStatusList.innerHTML = '<p class="muted">まだ接続されたサーバーはありません。</p>';
    els.connectionCount.textContent = "0";
    return;
  }
  els.connectionCount.textContent = String(state.nodes.length);
  for (const node of state.nodes) {
    const fragment = els.nodeTemplate.content.cloneNode(true);
    fragment.querySelector(".node-name").textContent = node.name;
    fragment.querySelector(".node-role").textContent = `${node.role} / ${node.modelState === "missing" ? "未ロード" : node.selectedModel || "未選択"}`;
    fragment.querySelector(".node-model").textContent = node.selectedModel || "未選択";
    fragment.querySelector(".node-url").textContent = node.url;
    const dot = fragment.querySelector(".status-dot");
    dot.style.background = node.status === "online" ? "#4ce17a" : "#ff7e90";
    dot.style.boxShadow = node.status === "online" ? "0 0 0 6px rgba(76,225,122,0.16)" : "0 0 0 6px rgba(255,126,144,0.16)";

    const selectWrap = fragment.querySelector(".node-model-select-wrap");
    const statusText = fragment.querySelector(".node-status-text");
    const select = fragment.querySelector(".node-select");
    const footer = fragment.querySelector(".node-footer");

    if (Array.isArray(node.models) && node.models.length > 1) {
      selectWrap.classList.remove("hidden");
      select.innerHTML = node.models.map((model) => `<option value="${model}" ${model === node.selectedModel ? "selected" : ""}>${model}</option>`).join("");
      select.addEventListener("change", () => {
        updateNode(node.id, { selectedModel: select.value, modelState: "multiple" });
        log("model", `${node.name} の使用モデルを ${select.value} に変更しました`);
      });
    } else if (node.modelState === "single") {
      statusText.textContent = "ロード済みモデル 1 件を自動使用";
    } else if (node.modelState === "missing") {
      statusText.textContent = "ロード済みモデルなし";
    } else if (node.modelState === "error") {
      statusText.textContent = "モデル取得エラー";
    }

    if (Array.isArray(node.models) && node.models.length) {
      const modelList = document.createElement("div");
      modelList.className = "model-list";
      for (const model of node.models) {
        const modelFragment = els.modelItemTemplate.content.cloneNode(true);
        modelFragment.querySelector(".model-item-name").textContent = model;
        modelFragment.querySelector(".model-item-badge").textContent = model === node.selectedModel ? "使用中" : "候補";
        modelFragment.querySelector(".model-item-meta").textContent = model === node.selectedModel ? "現在このサーバーで使っているモデルです。" : "このモデルに切り替え可能です。";
        modelFragment.querySelector(".model-use-btn").addEventListener("click", () => {
          updateNode(node.id, { selectedModel: model, modelState: node.models.length > 1 ? "multiple" : "single" });
          log("model", `${node.name} の使用モデルを ${model} に変更しました`);
        });
        modelList.append(modelFragment);
      }
      fragment.querySelector(".node-meta").after(modelList);
    }

    fragment.querySelector(".ping-btn").addEventListener("click", async () => {
      log("ping", `${node.name} へ疎通確認を開始しました`);
      try {
        if (node.modelState === "missing") {
          log("warning", `${node.name} にはロード済みモデルがありません`);
          pushChat(node.name, node.role, "このサーバーにはロード済みモデルがありません。LM Studio 側でモデルをロードしてください。");
          render();
          return;
        }
        const reply = await callLmStudio(node, "短く自己紹介してください。");
        updateNode(node.id, { status: "online" });
        log("ping", `${node.name} から応答を受信しました`);
        pushChat(node.name, node.role, reply);
        setOutput(`> ${node.name}\n接続: ${node.url}\nモデル: ${node.selectedModel || "未選択"}\n応答:\n${reply}`);
      } catch (error) {
        updateNode(node.id, { status: "offline" });
        const detail = explainFetchError(error);
        log("error", `${node.name} の疎通に失敗しました: ${detail}`);
        pushChat(node.name, node.role, `[接続失敗] ${detail}`);
      }
    });

    fragment.querySelector(".remove-btn").addEventListener("click", () => {
      state.nodes = state.nodes.filter((item) => item.id !== node.id);
      log("connection", `${node.name} を削除しました`);
      save();
      render();
    });

    const refresh = document.createElement("button");
    refresh.className = "button tiny";
    refresh.type = "button";
    refresh.textContent = "モデル更新";
    refresh.addEventListener("click", async () => {
      try {
        log("model", `${node.name} のモデル一覧を再取得しています`);
        await refreshNodeModels(node);
      } catch (error) {
        updateNode(node.id, { modelState: "error" });
        log("error", `${node.name} のモデル再取得に失敗しました: ${explainFetchError(error)}`);
      }
    });
    footer.append(refresh);
    els.serverStatusList.append(fragment);
  }
}

function renderRoomStatus() {
  if (!state.nodes.length) {
    els.roomStatus.innerHTML = '<span class="pill">待機中</span><span class="muted">まだ参加中の AI がありません。</span>';
    return;
  }
  const online = state.nodes.filter((node) => node.status === "online").length;
  els.roomStatus.innerHTML = `<span class="pill">参加 ${state.nodes.length}</span><span class="pill">稼働 ${online}</span><span class="muted">中央のルームで各 AI の発言と応答を確認できます。</span>`;
}

function renderChat() {
  els.chatRoom.innerHTML = "";
  if (!state.chat.length) {
    els.chatRoom.innerHTML = '<p class="muted">まだ会話はありません。左でサーバーを登録して、共有メッセージを送ってください。</p>';
    return;
  }
  for (const item of state.chat) {
    const fragment = els.chatTemplate.content.cloneNode(true);
    fragment.querySelector(".chat-name").textContent = item.author;
    fragment.querySelector(".chat-role").textContent = item.role;
    fragment.querySelector(".chat-time").textContent = item.time;
    fragment.querySelector(".chat-body").innerHTML = renderMarkdown(item.body);
    fragment.querySelector(".chat-body").classList.add("markdown-body");

    fragment.querySelector(".chat-role-btn").addEventListener("click", () => {
      const target = state.nodes.find((node) => node.name === item.author);
      if (!target) {
        log("warning", `${item.author} のノードが見つかりません`);
        return;
      }
      const nextRole = prompt("新しい役割を入力してください", target.role);
      if (!nextRole) return;
      updateNode(target.id, { role: nextRole.trim() });
      log("role", `${target.name} の役割を ${nextRole.trim()} に変更しました`);
    });

    fragment.querySelector(".chat-remove-btn").addEventListener("click", () => {
      state.chat = state.chat.filter((entry) => !(entry.time === item.time && entry.author === item.author && entry.body === item.body));
      save();
      log("chat", `${item.author} の会話をチャットから削除しました`);
      render();
    });

    els.chatRoom.append(fragment);
  }
}

function renderLogs() {
  els.logList.innerHTML = "";
  if (!state.logs.length) {
    els.logList.innerHTML = '<p class="muted">ログはまだありません。</p>';
    return;
  }
  for (const entry of state.logs) {
    const fragment = els.logTemplate.content.cloneNode(true);
    fragment.querySelector(".log-kind").textContent = entry.kind;
    fragment.querySelector(".log-time").textContent = entry.time;
    fragment.querySelector(".log-message").textContent = entry.message;
    els.logList.append(fragment);
  }
}

function renderOutput() {
  els.outputPanel.innerHTML = "";
  const pre = document.createElement("pre");
  pre.style.margin = "0";
  pre.textContent = state.output || "まだ出力はありません。";
  els.outputPanel.append(pre);
}

function render() {
  renderNodes();
  renderRoomStatus();
  renderChat();
  renderLogs();
  renderOutput();
  renderProject();
  els.fileEditor.disabled = !state.project.editable || !state.project.activePath;
}

els.connectionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const url = String(form.get("url") || "").trim();
  const name = String(form.get("name") || "").trim();
  const role = String(form.get("role") || "").trim();
  if (!url || !name || !role) return;

  const models = await fetchModels(url).catch((error) => {
    log("error", `${name} のモデル一覧を取得できませんでした: ${explainFetchError(error)}`);
    return [];
  });

  let selectedModel = "";
  let modelState = "unknown";
  if (!models.length) {
    modelState = "missing";
    log("warning", `${name} のサーバーにはロード済みモデルがありません`);
  } else if (models.length === 1) {
    selectedModel = models[0];
    modelState = "single";
    log("model", `${name} は単一モデル ${selectedModel} を自動選択しました`);
  } else {
    selectedModel = String(els.modelSelect.value || models[0]);
    if (!models.includes(selectedModel)) selectedModel = models[0];
    modelState = "multiple";
    log("model", `${name} のサーバーには複数モデルがあります。${selectedModel} を使用します`);
  }

  addNode({ name, url, role, models, selectedModel, modelState });
  event.currentTarget.reset();
  els.modelPickArea.classList.add("hidden");
});

els.connectionForm.addEventListener("input", async () => {
  const url = String(new FormData(els.connectionForm).get("url") || "").trim();
  if (!url) {
    els.modelPickArea.classList.add("hidden");
    return;
  }
  const hint = els.modelHint;
  const select = els.modelSelect;
  const area = els.modelPickArea;
  hint.textContent = "モデル一覧を取得中です...";
  area.classList.remove("hidden");
    try {
      const models = await fetchModels(url);
    if (!models.length) {
      hint.textContent = "このサーバーにはロード済みのモデルがありません。LM Studio 側でモデルを先にロードしてください。";
      select.innerHTML = "";
      return;
    }
    if (models.length === 1) {
      hint.textContent = `1つだけ見つかったため自動選択します: ${models[0]}`;
      select.innerHTML = `<option value="${models[0]}">${models[0]}</option>`;
      return;
    }
    select.innerHTML = models.map((model) => `<option value="${model}">${model}</option>`).join("");
    hint.textContent = "複数のモデルがあるため、使うモデルを選んでください。";
  } catch (error) {
    hint.textContent = `モデル一覧を取得できませんでした: ${explainFetchError(error)}`;
    select.innerHTML = "";
    log("error", `${url} のモデル一覧診断: ${explainFetchError(error)}`);
  }
});

els.diagnoseModelsBtn.addEventListener("click", async () => {
  const url = String(new FormData(els.connectionForm).get("url") || "").trim();
  if (!url) {
    log("warning", "診断するには先にサーバーアドレスを入力してください");
    return;
  }
  try {
    const report = await diagnoseModelEndpoints(url);
    log("diagnostic", report);
    els.modelHint.textContent = "診断結果をログに出力しました。";
  } catch (error) {
    log("error", `モデル診断に失敗しました: ${explainFetchError(error)}`);
  }
});

els.promptForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prompt = String(new FormData(event.currentTarget).get("prompt") || "").trim();
  if (!prompt || !state.nodes.length) return;

  log("broadcast", `共有メッセージを ${state.nodes.length} サーバーへ送信しました`);
  pushChat("You", "user", prompt);

  const results = [];
  for (const node of [...state.nodes]) {
    try {
      if (node.modelState === "missing") {
        const note = "このサーバーにはロード済みモデルがありません。LM Studio 側でモデルをロードしてください。";
        results.push(`## ${node.name}\n${note}`);
        pushChat(node.name, node.role, note);
        log("warning", `${node.name}: ${note}`);
        continue;
      }
      const reply = await callLmStudio(node, `共有メッセージ: ${prompt}\n\n${projectContextText()}\n\nあなたの役割は ${node.role} です。会話ルームで短く実務的に応答してください。`);
      updateNode(node.id, { status: "online" });
      results.push(`## ${node.name} (${node.role})\n${reply}`);
      pushChat(node.name, node.role, reply);
      log("output", `${node.name} の出力を取得しました`);
    } catch (error) {
      updateNode(node.id, { status: "offline" });
      const detail = explainFetchError(error);
      results.push(`## ${node.name} (${node.role})\n[error] ${detail}`);
      pushChat(node.name, node.role, `[接続失敗] ${detail}`);
      log("error", `${node.name} の応答取得に失敗しました: ${detail}`);
    }
  }
  setOutput(results.join("\n\n"));
  render();
  event.currentTarget.reset();
});

els.seedDemo.addEventListener("click", () => {
  if (state.nodes.length) return;
  addNode({ name: "Planner", url: "http://192.168.0.11:1234", role: "設計", models: [], selectedModel: "", modelState: "missing" });
  addNode({ name: "Coder", url: "http://192.168.0.12:1234", role: "実装", models: [], selectedModel: "", modelState: "missing" });
  addNode({ name: "Reviewer", url: "http://192.168.0.13:1234", role: "QA", models: [], selectedModel: "", modelState: "missing" });
  log("system", "デモ接続を読み込みました");
  render();
});

els.clearAll.addEventListener("click", () => {
  state.nodes = [];
  state.logs = [];
  state.chat = [];
  state.output = "";
  state.project = {
    name: "",
    files: [],
    selectedAt: "",
    activePath: "",
    editable: false,
  };
  projectFileHandles = new Map();
  save();
  render();
  log("system", "全データをクリアしました");
});

els.projectFolderInput.addEventListener("change", async () => {
  const files = els.projectFolderInput.files;
  if (!files || !files.length) return;
  await readProjectFiles(files);
});

els.openProjectFolderBtn.addEventListener("click", async () => {
  try {
    await openEditableProjectFolder();
  } catch (error) {
    log("error", `フォルダを開けませんでした: ${explainFetchError(error)}`);
  }
});

els.reloadFileBtn.addEventListener("click", async () => {
  if (!state.project.activePath) return;
  try {
    await loadProjectFile(state.project.activePath);
    log("project", `${state.project.activePath} を再読み込みしました`);
  } catch (error) {
    log("error", `再読み込みに失敗しました: ${explainFetchError(error)}`);
  }
});

els.saveFileBtn.addEventListener("click", async () => {
  try {
    await saveProjectFile();
  } catch (error) {
    log("error", `保存に失敗しました: ${explainFetchError(error)}`);
  }
});

load();
if (isDesktop) {
  log("system", bridge ? "Desktop bridge is ready." : "Desktop bridge is missing.");
}
render();
