import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const websiteDir = path.join(repoRoot, "website");
const assetsMediaDir = path.join(websiteDir, "assets", "media");
const assetsBrandDir = path.join(websiteDir, "assets", "brand");
const dataDir = path.join(websiteDir, "data");

fs.mkdirSync(assetsMediaDir, { recursive: true });
fs.mkdirSync(assetsBrandDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

// 1. Copy genuine desktop screenshots and demo GIF into website/assets/media
const docsMediaDir = path.join(repoRoot, "docs", "media");
if (fs.existsSync(docsMediaDir)) {
  for (const file of fs.readdirSync(docsMediaDir)) {
    if (/\.(png|gif|webp)$/i.test(file)) {
      fs.copyFileSync(path.join(docsMediaDir, file), path.join(assetsMediaDir, file));
    }
  }
}

// 2. Copy original SHIPFAST brand icon assets into website/assets/brand
const iconsDir = path.join(repoRoot, "src-tauri", "icons");
const brandFiles = [
  ["128x128@2x.png", "shipfast-logo.png"],
  ["32x32.png", "favicon-32.png"],
  ["icon.ico", "favicon.ico"],
];
for (const [srcName, destName] of brandFiles) {
  const srcPath = path.join(iconsDir, srcName);
  if (fs.existsSync(srcPath)) {
    fs.copyFileSync(srcPath, path.join(assetsBrandDir, destName));
  }
}

// 3. Parse CHANGELOG.md into structured JSON
function parseChangelog(mdText) {
  const versions = [];
  let current = null;
  let currentSection = null;

  for (const rawLine of mdText.split(/\r?\n/)) {
    const line = rawLine.trim();
    const verMatch = /^##\s+\[?([^\]\s]+)\]?(?:\s+-\s+(.+))?$/.exec(line);
    if (verMatch) {
      if (current) versions.push(current);
      current = {
        version: verMatch[1],
        date: verMatch[2] || "",
        sections: [],
      };
      currentSection = null;
      continue;
    }

    const secMatch = /^###\s+(.+)$/.exec(line);
    if (secMatch && current) {
      currentSection = { title: secMatch[1], items: [] };
      current.sections.push(currentSection);
      continue;
    }

    const itemMatch = /^-\s+(.+)$/.exec(line);
    if (itemMatch && current) {
      if (!currentSection) {
        currentSection = { title: "Changes", items: [] };
        current.sections.push(currentSection);
      }
      currentSection.items.push(itemMatch[1]);
    }
  }
  if (current) versions.push(current);
  return versions;
}

const changelogPath = path.join(repoRoot, "CHANGELOG.md");
const pkgJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const changelogEntries = fs.existsSync(changelogPath)
  ? parseChangelog(fs.readFileSync(changelogPath, "utf8"))
  : [];

fs.writeFileSync(
  path.join(dataDir, "changelog.json"),
  JSON.stringify(
    {
      repoVersion: pkgJson.version || "0.1.0",
      entries: changelogEntries,
      generatedAt: new Date().toISOString(),
    },
    null,
    2
  )
);

// 4. Fetch real latest published GitHub Release metadata (no mock data)
const owner = process.env.GITHUB_REPOSITORY_OWNER || "CodeByArnob";
const repo = (process.env.GITHUB_REPOSITORY || `${owner}/SHIPFAST`).split("/")[1] || "SHIPFAST";
const apiUrl = `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
const headers = {
  Accept: "application/vnd.github+json",
  "User-Agent": "SHIPFAST-Pages-Builder",
};
if (process.env.GITHUB_TOKEN) {
  headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
}

let releaseManifest = {
  available: false,
  repository: `${owner}/${repo}`,
  fallbackInstallerUrl: `https://github.com/${owner}/${repo}/releases/latest/download/SHIPFAST-windows-x64-setup.exe`,
  releasesPageUrl: `https://github.com/${owner}/${repo}/releases`,
  fetchedAt: new Date().toISOString(),
};

try {
  const res = await fetch(apiUrl, { headers });
  if (res.ok) {
    const data = await res.json();
    releaseManifest = {
      available: true,
      repository: `${owner}/${repo}`,
      tagName: data.tag_name,
      name: data.name || data.tag_name,
      publishedAt: data.published_at,
      htmlUrl: data.html_url,
      body: data.body || "",
      fallbackInstallerUrl: `https://github.com/${owner}/${repo}/releases/latest/download/SHIPFAST-windows-x64-setup.exe`,
      releasesPageUrl: `https://github.com/${owner}/${repo}/releases`,
      assets: Array.isArray(data.assets)
        ? data.assets.map((a) => ({
            name: a.name,
            size: a.size,
            downloadCount: a.download_count,
            browserDownloadUrl: a.browser_download_url,
          }))
        : [],
      fetchedAt: new Date().toISOString(),
    };
    console.log(`Synced live GitHub Release: ${data.tag_name} (${releaseManifest.assets.length} assets)`);
  } else {
    console.log(`No published GitHub Release returned yet (HTTP ${res.status}); client will query live API.`);
  }
} catch (err) {
  console.log(`Skipping build-time GitHub API sync (${String(err)}); client will query live API.`);
}

fs.writeFileSync(
  path.join(dataDir, "latest-release.json"),
  JSON.stringify(releaseManifest, null, 2)
);
