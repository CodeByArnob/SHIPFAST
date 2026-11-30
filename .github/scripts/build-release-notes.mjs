import fs from "node:fs";

const tag = process.argv[2];
const sumsPath = process.argv[3] || "release-assets/SHA256SUMS.txt";
const outPath = process.argv[4] || "release-notes.md";
const repo = process.env.GITHUB_REPOSITORY || "CodeByArnob/SHIPFAST";

if (!tag) {
  console.error("Usage: node build-release-notes.mjs <tag> [sumsPath] [outPath]");
  process.exit(1);
}

const ver = tag.replace(/^v/, "");
const sums = fs.existsSync(sumsPath) ? fs.readFileSync(sumsPath, "utf8").trim() : "";
const changelog = fs.existsSync("CHANGELOG.md") ? fs.readFileSync("CHANGELOG.md", "utf8") : "";

function extractVersionNotes(mdText, version) {
  const blocks = mdText.split(/\r?\n(?=## \[)/);
  const targetPrefix = `## [${version}]`;
  const block = blocks.find((b) => b.trimStart().startsWith(targetPrefix));
  if (!block) return `Release ${tag} of SHIPFAST.`;
  const lines = block.split(/\r?\n/);
  return lines.slice(1).join("\n").trim() || `Release ${tag} of SHIPFAST.`;
}

const bodySection = extractVersionNotes(changelog, ver);

const notes = [
  `# SHIPFAST ${tag}`,
  "",
  bodySection,
  "",
  "## Windows 1-Click Installer & Checksum Verification",
  "",
  `- **Windows Installer (.exe)**: [SHIPFAST-${tag}-windows-x64-setup.exe](https://github.com/${repo}/releases/download/${tag}/SHIPFAST-${tag}-windows-x64-setup.exe)`,
  `- **Always-Latest Stable URL**: [SHIPFAST-windows-x64-setup.exe](https://github.com/${repo}/releases/latest/download/SHIPFAST-windows-x64-setup.exe)`,
  `- **Project Download Page**: https://codebyarnob.github.io/SHIPFAST/`,
  "",
  "Verify integrity in PowerShell before installing:",
  "```powershell",
  `Get-FileHash "$HOME\\Downloads\\SHIPFAST-${tag}-windows-x64-setup.exe" -Algorithm SHA256`,
  "```",
  "",
  "### SHA-256 Checksums",
  "```text",
  sums,
  "```",
].join("\n");

fs.writeFileSync(outPath, notes + "\n", "utf8");
console.log(`Wrote release notes for ${tag} to ${outPath}`);
