const OWNER = "CodeByArnob";
const REPO = "SHIPFAST";
const RELEASES_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
const FALLBACK_INSTALLER_URL = `https://github.com/${OWNER}/${REPO}/releases/latest/download/SHIPFAST-windows-x64-setup.exe`;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function pickWindowsInstaller(assets) {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const exes = assets.filter((a) => {
    const name = (a.name || "").toLowerCase();
    return name.endsWith(".exe") && !name.endsWith(".sig");
  });
  return (
    exes.find((a) => a.name.toLowerCase() === "shipfast-windows-x64-setup.exe") ||
    exes.find((a) => a.name.toLowerCase().includes("setup.exe")) ||
    exes[0] ||
    null
  );
}

function normalizeAsset(a) {
  return {
    name: a.name,
    size: a.size,
    downloadCount: a.download_count ?? a.downloadCount ?? 0,
    browserDownloadUrl: a.browser_download_url ?? a.browserDownloadUrl,
  };
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function renderInlineRich(text) {
  return escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function renderReleaseData(release) {
  const heroBtn = document.getElementById("hero-download-btn");
  const navBtn = document.getElementById("nav-download-btn");
  const versionPill = document.getElementById("hero-version-pill");
  const metaVersion = document.getElementById("meta-version");
  const metaAsset = document.getElementById("meta-asset");
  const metaSizeDate = document.getElementById("meta-size-date");
  const checksumLink = document.getElementById("checksum-link");
  const allReleasesLink = document.getElementById("all-releases-link");
  const otherWrap = document.getElementById("other-platform-assets");
  const liveBadge = document.getElementById("live-tag-badge");
  const liveTitle = document.getElementById("live-release-title");
  const liveUrl = document.getElementById("live-release-url");
  const liveNotes = document.getElementById("live-release-notes");
  const hashCmdEl = document.getElementById("hash-cmd-text");

  if (!release || !release.available) {
    heroBtn?.setAttribute("href", FALLBACK_INSTALLER_URL);
    navBtn?.setAttribute("href", FALLBACK_INSTALLER_URL);
    if (liveNotes) {
      liveNotes.textContent =
        "Visit the GitHub Releases page for the latest published Windows installer, platform packages, and verified SHA-256 checksums.";
    }
    return;
  }

  const assets = (release.assets || []).map(normalizeAsset);
  const winInstaller = pickWindowsInstaller(assets);
  const checksumAsset = assets.find((a) => a.name.toUpperCase() === "SHA256SUMS.TXT");

  const installerUrl = winInstaller?.browserDownloadUrl || release.fallbackInstallerUrl || FALLBACK_INSTALLER_URL;
  const installerName = winInstaller?.name || "SHIPFAST-windows-x64-setup.exe";

  heroBtn?.setAttribute("href", installerUrl);
  navBtn?.setAttribute("href", installerUrl);

  if (versionPill) versionPill.textContent = `Latest Stable: ${release.tagName}`;
  if (metaVersion) metaVersion.textContent = release.tagName;
  if (metaAsset) metaAsset.textContent = installerName;
  if (hashCmdEl) {
    hashCmdEl.textContent = `Get-FileHash "$HOME\\Downloads\\${installerName}" -Algorithm SHA256`;
  }

  const sizeText = formatBytes(winInstaller?.size);
  const dateText = formatDate(release.publishedAt);
  if (metaSizeDate) {
    metaSizeDate.textContent = [sizeText, dateText].filter(Boolean).join(" • ") || "Published on GitHub";
  }

  if (checksumLink && checksumAsset) {
    checksumLink.setAttribute("href", checksumAsset.browserDownloadUrl);
  } else if (checksumLink && release.htmlUrl) {
    checksumLink.setAttribute("href", release.htmlUrl);
  }
  if (allReleasesLink && release.htmlUrl) {
    allReleasesLink.setAttribute("href", release.htmlUrl);
  }

  if (otherWrap) {
    const secondary = assets.filter(
      (a) =>
        a.name !== installerName &&
        (/\.(msi|appimage|deb|rpm|dmg)$/i.test(a.name) || a.name.toUpperCase() === "SHA256SUMS.TXT")
    );
    if (secondary.length > 0) {
      otherWrap.hidden = false;
      otherWrap.innerHTML =
        `<span style="color:var(--text-muted)">Also in ${escapeHtml(release.tagName)}:</span>` +
        secondary
          .map((a) => {
            const sz = formatBytes(a.size);
            return `<a class="text-link" href="${escapeHtml(a.browserDownloadUrl)}">${escapeHtml(a.name)}${sz ? ` (${sz})` : ""}</a>`;
          })
          .join(`<span class="sep">•</span>`);
    }
  }

  if (liveBadge) liveBadge.textContent = release.tagName;
  if (liveTitle) liveTitle.textContent = release.name || `SHIPFAST ${release.tagName}`;
  if (liveUrl && release.htmlUrl) liveUrl.setAttribute("href", release.htmlUrl);
  if (liveNotes) {
    liveNotes.textContent =
      release.body?.trim() ||
      `Published ${dateText || "recently"}. Download ${installerName} directly above or verify checksums in SHA256SUMS.txt.`;
  }

  if (checksumAsset?.browserDownloadUrl) {
    fetch(checksumAsset.browserDownloadUrl)
      .then((r) => (r.ok ? r.text() : ""))
      .then((text) => {
        if (!text) return;
        const matchLine = text
          .split(/\r?\n/)
          .find((l) => l.includes(installerName));
        if (matchLine) {
          const hash = matchLine.trim().split(/\s+/)[0];
          const wrap = document.getElementById("expected-sha-wrap");
          const val = document.getElementById("expected-sha-value");
          if (hash && wrap && val) {
            val.textContent = hash;
            wrap.hidden = false;
          }
        }
      })
      .catch(() => {
        // GitHub asset CDN may block cross-origin text reads on some browsers; direct link still works.
      });
  }
}

async function hydrateLatestRelease() {
  // 1. Load build-time snapshot first (real GitHub Release data if present, never fabricated)
  try {
    const snapRes = await fetch("./data/latest-release.json", { cache: "no-cache" });
    if (snapRes.ok) {
      const snap = await snapRes.json();
      renderReleaseData(snap);
    }
  } catch {
    // ignore
  }

  // 2. Refresh directly from GitHub Releases API for always-up-to-date release telemetry
  try {
    const res = await fetch(RELEASES_API, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) return;
    const data = await res.json();
    renderReleaseData({
      available: true,
      tagName: data.tag_name,
      name: data.name || data.tag_name,
      publishedAt: data.published_at,
      htmlUrl: data.html_url,
      body: data.body || "",
      fallbackInstallerUrl: FALLBACK_INSTALLER_URL,
      assets: data.assets || [],
    });
  } catch {
    // Keep snapshot / direct latest-download link if offline or API rate-limited
  }
}

async function loadChangelog() {
  const host = document.getElementById("changelog-entries");
  if (!host) return;
  try {
    const res = await fetch("./data/changelog.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const entries = data.entries || [];
    if (entries.length === 0) {
      host.innerHTML = `<p>See <a class="text-link" href="https://github.com/${OWNER}/${REPO}/blob/main/CHANGELOG.md">CHANGELOG.md</a> on GitHub.</p>`;
      return;
    }

    host.innerHTML = entries
      .slice(0, 3)
      .map(
        (ver) => `
      <div class="changelog-entry">
        <div class="changelog-version">
          <h3>v${escapeHtml(ver.version)}</h3>
          <span class="pill">${escapeHtml(ver.date || "Released")}</span>
        </div>
        ${(ver.sections || [])
          .map(
            (sec) => `
          <div class="changelog-section">
            <h4>${escapeHtml(sec.title)}</h4>
            <ul>
              ${(sec.items || []).map((item) => `<li>${renderInlineRich(item)}</li>`).join("")}
            </ul>
          </div>
        `
          )
          .join("")}
      </div>
    `
      )
      .join("");
  } catch {
    host.innerHTML = `<p>View full changelog in <a class="text-link" href="https://github.com/${OWNER}/${REPO}/blob/main/CHANGELOG.md">CHANGELOG.md</a>.</p>`;
  }
}

// Theme switcher (Midnight Glass <-> Daylight Glass)
function setupThemeToggle() {
  const root = document.documentElement;
  const btn = document.getElementById("theme-toggle");
  const icon = document.getElementById("theme-icon");
  const label = document.getElementById("theme-label");
  const saved = localStorage.getItem("shipfast-site-theme");
  if (saved === "daylight" || saved === "midnight") {
    root.setAttribute("data-theme", saved);
  }
  const syncLabel = () => {
    const isDay = root.getAttribute("data-theme") === "daylight";
    if (icon) icon.textContent = isDay ? "☾" : "☀";
    if (label) label.textContent = isDay ? "Midnight" : "Daylight";
  };
  syncLabel();
  btn?.addEventListener("click", () => {
    const next = root.getAttribute("data-theme") === "daylight" ? "midnight" : "daylight";
    root.setAttribute("data-theme", next);
    localStorage.setItem("shipfast-site-theme", next);
    syncLabel();
  });
}

// Hero preview switcher
function setupPreviewSwitcher() {
  const img = document.getElementById("hero-preview-img");
  const tabs = document.querySelectorAll(".preview-tab");
  const map = {
    midnight: { src: "./assets/media/01-dashboard.png", alt: "SHIPFAST Midnight Glass Dashboard" },
    daylight: { src: "./assets/media/07-daylight-theme.png", alt: "SHIPFAST Daylight Glass Dashboard" },
    demo: { src: "./assets/media/shipfast-demo.gif", alt: "SHIPFAST Live Desktop Walkthrough" },
  };
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const key = tab.getAttribute("data-preview");
      const entry = key ? map[key] : null;
      if (!entry || !img) return;
      img.setAttribute("src", entry.src);
      img.setAttribute("alt", entry.alt);
      tabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", String(active));
      });
    });
  });
}

// Screenshot lightbox
function setupLightbox() {
  const box = document.getElementById("lightbox");
  const img = document.getElementById("lightbox-img");
  const cap = document.getElementById("lightbox-caption");
  const close = document.getElementById("lightbox-close");
  if (!box || !img || !cap) return;

  document.querySelectorAll(".gallery-item").forEach((el) => {
    el.addEventListener("click", () => {
      const full = el.getAttribute("data-full");
      const text = el.getAttribute("data-caption") || "";
      if (!full) return;
      img.setAttribute("src", full);
      img.setAttribute("alt", text);
      cap.textContent = text;
      box.hidden = false;
    });
  });

  const hide = () => {
    box.hidden = true;
  };
  close?.addEventListener("click", hide);
  box.addEventListener("click", (e) => {
    if (e.target === box) hide();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !box.hidden) hide();
  });
}

// Copy SHA-256 verification command
function setupCopyCommand() {
  const btn = document.getElementById("copy-hash-cmd");
  const code = document.getElementById("hash-cmd-text");
  btn?.addEventListener("click", async () => {
    if (!code?.textContent) return;
    try {
      await navigator.clipboard.writeText(code.textContent);
      btn.textContent = "Copied!";
      setTimeout(() => {
        btn.textContent = "Copy";
      }, 1800);
    } catch {
      btn.textContent = "Select & Ctrl+C";
    }
  });
}

setupThemeToggle();
setupPreviewSwitcher();
setupLightbox();
setupCopyCommand();
loadChangelog();
hydrateLatestRelease();
