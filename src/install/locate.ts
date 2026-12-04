// Finding the Kilo Code install this editor loads, and its version.

import vscode = require("vscode");
import fs = require("fs");
import path = require("path");
import os = require("os");
import { extensionContext } from "../host/context";

const KILO_EXT_ID = "kilocode.kilo-code";

// Last-resort extensions roots by editor fork, relative to the home directory.
// Used only when the running editor cannot be asked (Kilo Code disabled) and
// this extension is not installed next to it. Every fork keeps its own folder,
// which is why no single path can be hardcoded (VSCodium users hit exactly
// that: Kilo-Org/kilocode#8641).
export const KNOWN_EXT_DIRS = [
  ".vscode/extensions", // VS Code
  ".vscode-insiders/extensions", // VS Code Insiders
  ".vscode-oss/extensions", // VSCodium and other OSS builds
  ".cursor/extensions", // Cursor
  ".windsurf/extensions", // Windsurf
  ".vscode-server/extensions", // VS Code remote server
  ".vscodium-server/extensions", // VSCodium remote server
];

// Kilo extension dirs are named "kilocode.kilo-code-<version>[-<platform>]",
// e.g. "kilocode.kilo-code-7.4.11-darwin-arm64". Pull out the leading dotted
// numeric version as an array of ints so it can be compared and displayed.
export function parseKiloVersion(dirName: string): number[] {
  const m = dirName.match(/kilocode\.kilo-code-(\d+(?:\.\d+)*)/);
  return m ? m[1].split(".").map((n) => parseInt(n, 10)) : [];
}

// Numeric, component-wise version compare, for Kilo Code's versions and any
// other extension's. Must NOT be a string sort: as strings "7.4.11" < "7.4.9"
// (they differ at the patch digit, "1" vs "9"), which would wrongly rank 7.4.9
// above 7.4.11 and pick the older build as "latest".
export function compareVersions(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// The extensions roots this window loads from, as far as this host can name
// them: the first two candidates below. As given, so possibly missing or
// named twice.
export function loadedExtensionRoots(): string[] {
  const roots: string[] = [];
  const kilo = vscode.extensions.getExtension(KILO_EXT_ID);
  if (kilo) roots.push(path.dirname(kilo.extensionUri.fsPath));
  if (extensionContext) {
    roots.push(path.dirname(extensionContext.extensionUri.fsPath));
  }
  return roots;
}

// Candidate extensions roots, most authoritative first:
//   1. The folder the running editor loaded Kilo Code from (host API). Exact
//      for every fork, portable installs, and --extensions-dir.
//   2. The folder this extension itself is installed in. Kilo Code normally
//      sits next to it, and this signal survives Kilo Code being disabled. In
//      a development host it is the checkout's parent, which contains no Kilo
//      install and falls through.
//   3. Known per-fork default folders.
// Deduplicated, existing directories only, priority order preserved.
export function candidateExtensionRoots(): string[] {
  const roots = loadedExtensionRoots();
  for (const rel of KNOWN_EXT_DIRS) {
    roots.push(path.join(os.homedir(), rel));
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const root of roots) {
    const resolved = path.resolve(root);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    if (fs.existsSync(resolved)) out.push(resolved);
  }
  return out;
}

// The first candidate root containing a Kilo Code install wins, so the running
// editor's own install always beats another fork's leftover copy. Within that
// root, the newest version is chosen (numeric compare; see compareVersions),
// leaving out the folders its .obsolete file lists (see readObsolete): after a
// downgrade the newer folder is one of them, and patching it would leave the
// version that loads next unpatched. A root whose every Kilo Code folder is
// listed there (an uninstall) still answers, with none, since the roots after
// it may belong to another editor. An unreadable root falls through instead of
// failing the whole search.
export function findLatestKiloExt(): string | undefined {
  for (const root of candidateExtensionRoots()) {
    let entries: string[];
    try {
      entries = fs.readdirSync(root);
    } catch {
      continue;
    }
    const dirs = entries.filter((d) => d.startsWith("kilocode.kilo-code-"));
    if (dirs.length === 0) continue;
    const obsolete = readObsolete(root);
    const live = dirs.filter((d) => !obsolete.has(d));
    if (live.length === 0) return undefined;
    live.sort((a, b) =>
      compareVersions(parseKiloVersion(a), parseKiloVersion(b)),
    );
    return path.join(root, live[live.length - 1]);
  }
  return undefined;
}

// The folders an extensions root's .obsolete file lists, which VS Code deletes
// at its next launch: the folder an update replaced, an uninstalled one, or
// the newer folder after a downgrade. The file maps each name to true, and a
// root without one lists nothing.
export function readObsolete(root: string): Set<string> {
  try {
    const listed = JSON.parse(
      fs.readFileSync(path.join(root, ".obsolete"), "utf8"),
    );
    return new Set(Object.keys(listed).filter((name) => listed[name] === true));
  } catch {
    return new Set();
  }
}

export function extractVersion(extPath: string): string {
  const parts = parseKiloVersion(path.basename(extPath));
  return parts.length > 0 ? parts.join(".") : "unknown";
}
