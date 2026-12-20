
const csvFile = document.getElementById("csvFile");
const csvName = document.getElementById("csvName");
const gameColumn = document.getElementById("gameColumn");
const searchEngine = document.getElementById("searchEngine");
const searchSuffix = document.getElementById("searchSuffix");
const candidateCount = document.getElementById("candidateCount");
const safeFileNames = document.getElementById("safeFileNames");
const preferLandscape = document.getElementById("preferLandscape");

const imageNameColumn = document.getElementById("imageNameColumn");
const imageUrlColumn = document.getElementById("imageUrlColumn");
const statusColumn = document.getElementById("statusColumn");

const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");
const autoSelectBtn = document.getElementById("autoSelectBtn");
const clearSelectionBtn = document.getElementById("clearSelectionBtn");
const downloadZipBtn = document.getElementById("downloadZipBtn");
const downloadCsvBtn = document.getElementById("downloadCsvBtn");

const statRows = document.getElementById("statRows");
const statProcessed = document.getElementById("statProcessed");
const statSelected = document.getElementById("statSelected");
const statMissing = document.getElementById("statMissing");

const progressBar = document.getElementById("progressBar");
const progressText = document.getElementById("progressText");
const statusEl = document.getElementById("status");

const filterInput = document.getElementById("filterInput");
const resultFilter = document.getElementById("resultFilter");
const resultsEl = document.getElementById("results");

let headers = [];
let rows = [];
let originalCsvName = "games.csv";
let gameResults = [];
let selectedByRow = new Map();
let stopRequested = false;

csvFile.addEventListener("change", handleCsv);
gameColumn.addEventListener("change", updateStartState);
startBtn.addEventListener("click", startSearch);
stopBtn.addEventListener("click", () => stopRequested = true);

autoSelectBtn.addEventListener("click", autoSelectFirst);
clearSelectionBtn.addEventListener("click", clearSelections);
downloadCsvBtn.addEventListener("click", downloadCsv);
downloadZipBtn.addEventListener("click", downloadZip);

filterInput.addEventListener("input", renderResults);
resultFilter.addEventListener("change", renderResults);

async function handleCsv() {
  resetSearchState();

  const file = csvFile.files?.[0];
  csvName.textContent = file ? file.name : "No file selected";

  if (!file) {
    headers = [];
    rows = [];
    gameColumn.disabled = true;
    gameColumn.innerHTML = '<option value="">Upload a CSV first</option>';
    updateStartState();
    return;
  }

  try {
    const text = await file.text();
    const parsed = parseCSV(text);
    if (!parsed.length) throw new Error("CSV is empty.");

    headers = parsed[0].map((v, i) => String(v || `Column ${i + 1}`).trim());
    rows = parsed.slice(1).filter(row => row.some(v => String(v ?? "").trim() !== ""));
    originalCsvName = file.name;

    gameColumn.innerHTML = "";
    headers.forEach((header, i) => {
      const option = document.createElement("option");
      option.value = String(i);
      option.textContent = header;
      gameColumn.appendChild(option);
    });
    gameColumn.disabled = false;

    const suggested = headers.findIndex(h => /^(game\s*name|game|name|title)$/i.test(h.trim()));
    if (suggested >= 0) gameColumn.value = String(suggested);

    statRows.textContent = String(rows.length);
    setStatus(`Loaded ${rows.length} game row(s).`, "ok");
  } catch (error) {
    headers = [];
    rows = [];
    setStatus(`Could not read CSV: ${error.message}`, "error");
  }

  updateStartState();
}

function updateStartState() {
  startBtn.disabled = !(rows.length && gameColumn.value !== "");
}

function resetSearchState() {
  stopRequested = false;
  gameResults = [];
  selectedByRow.clear();

  statProcessed.textContent = "0";
  statSelected.textContent = "0";
  statMissing.textContent = "0";
  progressBar.style.width = "0%";
  progressText.textContent = "Ready.";

  resultsEl.className = "results empty";
  resultsEl.innerHTML = `
    <div class="empty-icon">🖼️</div>
    <h3>No search results yet</h3>
    <p>Candidate thumbnails will appear here grouped by CSV game name.</p>
  `;

  autoSelectBtn.disabled = true;
  clearSelectionBtn.disabled = true;
  downloadZipBtn.disabled = true;
  downloadCsvBtn.disabled = true;
}

async function startSearch() {
  resetSearchState();
  stopRequested = false;
  startBtn.disabled = true;
  stopBtn.disabled = false;

  const col = Number(gameColumn.value);
  const maxCandidates = Number(candidateCount.value) || 6;

  try {
    for (let i = 0; i < rows.length; i++) {
      if (stopRequested) break;

      const gameName = String(rows[i][col] ?? "").trim();
      progressText.textContent = `Searching ${i + 1} of ${rows.length}: ${gameName || "(blank)"}`;

      if (!gameName) {
        gameResults.push({ rowIndex: i, gameName: "", candidates: [], error: "Blank game name" });
        updateProgress(i + 1);
        renderResults();
        continue;
      }

      try {
        const candidates = await searchImagesForGame(gameName, maxCandidates);
        gameResults.push({
          rowIndex: i,
          gameName,
          candidates,
          error: candidates.length ? "" : "No results"
        });
      } catch (error) {
        gameResults.push({
          rowIndex: i,
          gameName,
          candidates: [],
          error: error.message || "Search failed"
        });
      }

      updateProgress(i + 1);
      renderResults();
    }

    if (stopRequested) {
      setStatus(`Stopped after ${gameResults.length} of ${rows.length} rows.`, "warn");
    } else {
      const withResults = gameResults.filter(g => g.candidates.length).length;
      setStatus(`Search complete. Found image candidates for ${withResults} of ${gameResults.length} processed game(s).`, withResults ? "ok" : "warn");
    }
  } finally {
    startBtn.disabled = false;
    stopBtn.disabled = true;
    autoSelectBtn.disabled = !gameResults.some(g => g.candidates.length);
    clearSelectionBtn.disabled = gameResults.length === 0;
    downloadCsvBtn.disabled = gameResults.length === 0;
    updateDownloadState();
  }
}

async function searchImagesForGame(gameName, maxCandidates) {
  const suffix = searchSuffix.value.trim();
  const query = [gameName, suffix].filter(Boolean).join(" ");
  const engine = searchEngine.value;

  const url = engine === "google"
    ? `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(query)}`
    : `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC3`;

  const tab = await chrome.tabs.create({ url, active: false });

  try {
    await waitForTabComplete(tab.id, 15000);
    await sleep(1800);

    const injection = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractImageCandidates,
      args: [engine, maxCandidates * 3]
    });

    let candidates = injection?.[0]?.result || [];
    candidates = scoreAndDedupeCandidates(candidates, gameName);

    if (preferLandscape.checked) {
      candidates = candidates.sort((a, b) => {
        const scoreA = aspectPreferenceScore(a);
        const scoreB = aspectPreferenceScore(b);
        return (b.score + scoreB) - (a.score + scoreA);
      });
    } else {
      candidates = candidates.sort((a, b) => b.score - a.score);
    }

    return candidates.slice(0, maxCandidates);
  } finally {
    try { await chrome.tabs.remove(tab.id); } catch (_) {}
  }
}

function extractImageCandidates(engine, limit) {
  const out = [];
  const seen = new Set();

  function push(url, thumb, title, sourcePage, width, height) {
    if (!url || seen.has(url)) return;
    if (!/^https?:\/\//i.test(url)) return;
    seen.add(url);
    out.push({
      url,
      thumb: thumb && /^https?:\/\//i.test(thumb) ? thumb : url,
      title: title || "",
      sourcePage: sourcePage || "",
      width: Number(width) || 0,
      height: Number(height) || 0
    });
  }

  if (engine === "bing") {
    document.querySelectorAll("a.iusc").forEach((a) => {
      if (out.length >= limit) return;
      try {
        const meta = JSON.parse(a.getAttribute("m") || "{}");
        const img = a.querySelector("img");
        push(
          meta.murl || meta.turl,
          meta.turl || img?.src,
          meta.t || img?.alt || "",
          meta.purl || "",
          meta.mw || meta.tw || 0,
          meta.mh || meta.th || 0
        );
      } catch (_) {}
    });
  }

  if (engine === "google" || out.length < limit) {
    document.querySelectorAll("img").forEach((img) => {
      if (out.length >= limit) return;

      const src = img.currentSrc || img.src || "";
      const alt = img.alt || "";
      const width = img.naturalWidth || img.width || 0;
      const height = img.naturalHeight || img.height || 0;

      if (!src || src.startsWith("data:")) return;
      if (width && width < 100) return;
      if (height && height < 80) return;

      const parentLink = img.closest("a[href]");
      const sourcePage = parentLink?.href || "";

      push(src, src, alt, sourcePage, width, height);
    });
  }

  return out;
}

function scoreAndDedupeCandidates(candidates, gameName) {
  const normalizedGame = normalizeText(gameName);
  const slug = slugify(gameName);
  const dedupe = new Map();

  for (const item of candidates) {
    let score = 10;
    const haystack = normalizeText(`${item.title || ""} ${item.url || ""} ${item.sourcePage || ""}`);

    if (haystack.includes(normalizedGame)) score += 90;
    if ((item.url || "").toLowerCase().includes(slug)) score += 55;
    if ((item.title || "").toLowerCase().includes(gameName.toLowerCase())) score += 40;

    const urlLower = (item.url || "").toLowerCase();
    if (/\b(icon|logo|sprite|favicon|avatar|emoji)\b/.test(urlLower)) score -= 80;

    if (item.width >= 300) score += 8;
    if (item.height >= 200) score += 8;
    if (item.width >= 600) score += 6;

    const clean = { ...item, score };

    const existing = dedupe.get(item.url);
    if (!existing || clean.score > existing.score) {
      dedupe.set(item.url, clean);
    }
  }

  return [...dedupe.values()];
}

function aspectPreferenceScore(item) {
  if (!item.width || !item.height) return 0;
  const ratio = item.width / item.height;
  if (ratio >= 1 && ratio <= 1.9) return 16;
  if (ratio >= .8 && ratio < 1) return 8;
  if (ratio > 2.5 || ratio < .6) return -12;
  return 0;
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    let done = false;

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeoutMs);

    function listener(id, info) {
      if (id !== tabId || info.status !== "complete" || done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }

    chrome.tabs.onUpdated.addListener(listener);

    chrome.tabs.get(tabId).then(tab => {
      if (tab.status === "complete" && !done) {
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }).catch(() => {});
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function renderResults() {
  const textFilter = normalizeText(filterInput.value);
  const mode = resultFilter.value;

  let visible = gameResults.filter(group => {
    if (textFilter && !normalizeText(group.gameName).includes(textFilter)) return false;
    if (mode === "selected" && !selectedByRow.has(group.rowIndex)) return false;
    if (mode === "missing" && group.candidates.length) return false;
    return true;
  });

  if (!visible.length) {
    resultsEl.className = "results empty";
    resultsEl.innerHTML = `
      <div class="empty-icon">🔎</div>
      <h3>No matching result cards</h3>
      <p>Try changing the filter.</p>
    `;
    return;
  }

  resultsEl.className = "results";
  resultsEl.innerHTML = "";

  for (const group of visible) {
    const card = document.createElement("section");
    card.className = "game-card";

    const head = document.createElement("div");
    head.className = "game-head";

    const name = document.createElement("strong");
    name.textContent = group.gameName || "(Blank game name)";

    const meta = document.createElement("span");
    meta.textContent = group.candidates.length
      ? `${group.candidates.length} candidate(s)`
      : (group.error || "No results");

    head.append(name, meta);
    card.appendChild(head);

    if (!group.candidates.length) {
      const no = document.createElement("div");
      no.className = "no-results";
      no.textContent = group.error || "No image candidates found.";
      card.appendChild(no);
      resultsEl.appendChild(card);
      continue;
    }

    const grid = document.createElement("div");
    grid.className = "candidates";

    group.candidates.forEach((candidate, candidateIndex) => {
      const label = document.createElement("label");
      label.className = "candidate";
      if (selectedByRow.get(group.rowIndex) === candidateIndex) {
        label.classList.add("selected");
      }

      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = `game-${group.rowIndex}`;
      radio.checked = selectedByRow.get(group.rowIndex) === candidateIndex;
      radio.addEventListener("change", () => {
        selectedByRow.set(group.rowIndex, candidateIndex);
        updateSelectionStats();
        renderResults();
      });

      const imgWrap = document.createElement("div");
      imgWrap.className = "thumb-wrap";

      const img = document.createElement("img");
      img.src = candidate.thumb || candidate.url;
      img.alt = candidate.title || `${group.gameName} candidate image`;
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => {
        if (img.src !== candidate.url) img.src = candidate.url;
      });
      imgWrap.appendChild(img);

      const info = document.createElement("div");
      info.className = "candidate-meta";

      const title = document.createElement("strong");
      title.textContent = candidate.title || filenameFromUrl(candidate.url) || "Image candidate";

      const source = document.createElement("div");
      source.className = "source-line";
      source.title = candidate.url;
      source.textContent = candidate.width && candidate.height
        ? `${candidate.width}×${candidate.height} · ${hostname(candidate.url)}`
        : hostname(candidate.url);

      info.append(title, source);
      label.append(radio, imgWrap, info);
      grid.appendChild(label);
    });

    card.appendChild(grid);
    resultsEl.appendChild(card);
  }
}

function autoSelectFirst() {
  for (const group of gameResults) {
    if (group.candidates.length && !selectedByRow.has(group.rowIndex)) {
      selectedByRow.set(group.rowIndex, 0);
    }
  }
  updateSelectionStats();
  renderResults();
}

function clearSelections() {
  selectedByRow.clear();
  updateSelectionStats();
  renderResults();
}

function updateProgress(processed) {
  statProcessed.textContent = String(processed);
  statMissing.textContent = String(gameResults.filter(g => !g.candidates.length).length);
  const pct = rows.length ? Math.round(processed / rows.length * 100) : 0;
  progressBar.style.width = `${pct}%`;
  updateSelectionStats();
}

function updateSelectionStats() {
  statSelected.textContent = String(selectedByRow.size);
  updateDownloadState();
}

function updateDownloadState() {
  downloadCsvBtn.disabled = gameResults.length === 0;

  const hasAnyCandidates = gameResults.some(group => group.candidates.length > 0);
  downloadZipBtn.disabled = !hasAnyCandidates;

  if (selectedByRow.size > 0) {
    downloadZipBtn.textContent = "Download Selected Images + CSV (.zip)";
  } else {
    downloadZipBtn.textContent = "Download All Images + CSV (.zip)";
  }
}

function makeUpdatedCsv(downloadMode = "auto") {
  const imageHeader = imageNameColumn.value.trim() || "Image";
  const urlHeader = imageUrlColumn.value.trim() || "Image Source URL";
  const statusHeader = statusColumn.value.trim() || "Image Search Status";

  const outHeaders = [...headers];
  const imageIdx = ensureHeader(outHeaders, imageHeader);
  const urlIdx = ensureHeader(outHeaders, urlHeader);
  const statusIdx = ensureHeader(outHeaders, statusHeader);

  const groupByRow = new Map(gameResults.map(g => [g.rowIndex, g]));
  const useAllCandidates = downloadMode === "all" || (downloadMode === "auto" && selectedByRow.size === 0);

  const outRows = rows.map((row, rowIndex) => {
    const out = [...row];
    while (out.length < outHeaders.length) out.push("");

    const group = groupByRow.get(rowIndex);
    if (!group) return out;

    if (useAllCandidates) {
      if (group.candidates.length) {
        const names = group.candidates.map((candidate, candidateIndex) =>
          outputFilenameForAll(group.gameName, candidate.url, rowIndex, candidateIndex)
        );
        const urls = group.candidates.map(candidate => candidate.url);

        out[imageIdx] = names.join(" | ");
        out[urlIdx] = urls.join(" | ");
        out[statusIdx] = "All candidates included";
      } else {
        out[imageIdx] = "";
        out[urlIdx] = "";
        out[statusIdx] = group.error || "No result";
      }

      return out;
    }

    const selectedIndex = selectedByRow.get(rowIndex);
    const selected = selectedIndex !== undefined ? group.candidates[selectedIndex] : null;

    if (selected) {
      out[imageIdx] = outputFilename(group.gameName, selected.url, rowIndex);
      out[urlIdx] = selected.url;
      out[statusIdx] = "Selected";
    } else {
      out[imageIdx] = "";
      out[urlIdx] = "";
      out[statusIdx] = group.candidates.length ? "No image selected" : (group.error || "No result");
    }

    return out;
  });

  return serializeCSV([outHeaders, ...outRows]);
}

function downloadCsv() {
  const csv = makeUpdatedCsv();
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  triggerDownload(blob, `${fileStem(originalCsvName)}-with-images.csv`);
}

async function downloadZip() {
  const hasAnyCandidates = gameResults.some(group => group.candidates.length > 0);
  if (!hasAnyCandidates) return;

  const downloadAll = selectedByRow.size === 0;

  downloadZipBtn.disabled = true;
  downloadZipBtn.textContent = downloadAll
    ? "Downloading all images…"
    : "Downloading selected images…";

  try {
    const entries = [];
    const groupByRow = new Map(gameResults.map(g => [g.rowIndex, g]));
    const downloadQueue = [];

    if (downloadAll) {
      for (const group of gameResults) {
        group.candidates.forEach((candidate, candidateIndex) => {
          downloadQueue.push({
            rowIndex: group.rowIndex,
            candidateIndex,
            group,
            candidate
          });
        });
      }
    } else {
      for (const [rowIndex, candidateIndex] of selectedByRow.entries()) {
        const group = groupByRow.get(rowIndex);
        const candidate = group?.candidates?.[candidateIndex];

        if (group && candidate) {
          downloadQueue.push({
            rowIndex,
            candidateIndex,
            group,
            candidate
          });
        }
      }
    }

    let completed = 0;

    for (const item of downloadQueue) {
      const { rowIndex, candidateIndex, group, candidate } = item;

      try {
        const response = await fetch(candidate.url, {
          method: "GET",
          redirect: "follow",
          credentials: "omit",
          referrerPolicy: "no-referrer"
        });

        if (!response.ok) continue;

        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!bytes.length) continue;

        let name = downloadAll
          ? outputFilenameForAll(group.gameName, candidate.url, rowIndex, candidateIndex)
          : outputFilename(group.gameName, candidate.url, rowIndex);

        const contentType = response.headers.get("content-type") || "";
        if (!extensionOf(name)) {
          name += "." + (extensionFromContentType(contentType) || "jpg");
        }

        entries.push({ name: `images/${name}`, data: bytes });
        completed++;
        downloadZipBtn.textContent = `${downloadAll ? "Downloading all images" : "Downloading selected images"}… ${completed}/${downloadQueue.length}`;
      } catch (_) {
        // Skip individual image download failures and continue with the rest.
      }
    }

    const csvBytes = new TextEncoder().encode(
      "\uFEFF" + makeUpdatedCsv(downloadAll ? "all" : "selected")
    );

    entries.push({
      name: `${fileStem(originalCsvName)}-with-images.csv`,
      data: csvBytes
    });

    const zip = buildStoredZip(entries);
    triggerDownload(
      zip,
      `${fileStem(originalCsvName)}-${downloadAll ? "all-casino-game-images" : "selected-casino-game-images"}.zip`
    );

    setStatus(
      downloadAll
        ? `No images were selected, so all ${completed} downloadable candidate image(s) were included with the updated CSV.`
        : `ZIP created with ${completed} selected image(s) and the updated CSV.`,
      completed ? "ok" : "warn"
    );
  } catch (error) {
    setStatus(`Could not build ZIP: ${error.message}`, "error");
  } finally {
    updateDownloadState();
  }
}

function outputFilenameForAll(gameName, url, rowIndex, candidateIndex) {
  const original = filenameFromUrl(url);
  const ext = extensionOf(original) || "jpg";

  if (!safeFileNames.checked && original) {
    const stem = sanitizeFilename(original.replace(/\.[^.]+$/, ""));
    return `${stem}-${candidateIndex + 1}.${ext}`;
  }

  const base = sanitizeFilename(slugify(gameName) || `game-${rowIndex + 1}`);
  return `${base}-${candidateIndex + 1}.${ext}`;
}

function outputFilename(gameName, url, rowIndex) {
  const original = filenameFromUrl(url);
  let ext = extensionOf(original) || "jpg";

  if (!safeFileNames.checked && original) {
    return sanitizeFilename(original);
  }

  const base = sanitizeFilename(slugify(gameName) || `game-${rowIndex + 1}`);
  return `${base}.${ext}`;
}

function ensureHeader(list, name) {
  let idx = list.indexOf(name);
  if (idx === -1) {
    list.push(name);
    idx = list.length - 1;
  }
  return idx;
}

function setStatus(message, kind = "info") {
  statusEl.className = `status ${kind}`;
  statusEl.textContent = message;
}

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function slugify(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function filenameFromUrl(url) {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "");
  } catch (_) {
    return "";
  }
}

function hostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch (_) {
    return "";
  }
}

function extensionOf(name) {
  const clean = String(name || "").split("?")[0].split("#")[0];
  const i = clean.lastIndexOf(".");
  if (i <= 0 || i === clean.length - 1) return "";
  const ext = clean.slice(i + 1).toLowerCase();
  return /^[a-z0-9]{2,6}$/.test(ext) ? ext : "";
}

function extensionFromContentType(type) {
  const map = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/svg+xml": "svg",
    "image/bmp": "bmp"
  };
  return map[String(type || "").split(";")[0].trim().toLowerCase()] || "";
}

function sanitizeFilename(name) {
  return String(name || "image")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^\.+|\.+$/g, "")
    .replace(/^-+|-+$/g, "")
    .slice(0, 180) || "image";
}

function fileStem(name) {
  return String(name || "output").replace(/\.[^.]+$/, "") || "output";
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/* CSV */

function parseCSV(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);

  const result = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      result.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }

  row.push(field);
  if (row.length > 1 || row[0] !== "") result.push(row);
  return result;
}

function serializeCSV(data) {
  return data.map(row => row.map(csvCell).join(",")).join("\r\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/* ZIP */

function buildStoredZip(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) |
                  ((now.getMinutes() & 0x3f) << 5) |
                  ((Math.floor(now.getSeconds() / 2)) & 0x1f);
  const dosDate = (((now.getFullYear() - 1980) & 0x7f) << 9) |
                  (((now.getMonth() + 1) & 0x0f) << 5) |
                  (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);

    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);

    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);

  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, end], {
    type: "application/zip"
  });
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
