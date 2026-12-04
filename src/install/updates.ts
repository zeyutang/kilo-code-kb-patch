// Whether an extension's update waits in this window, which a restart this
// extension offers must not leave waiting (see restartFor).

import vscode = require("vscode");
import fs = require("fs");
import path = require("path");
import { compareVersions, loadedExtensionRoots, readObsolete } from "./locate";

// An extension folder's id and version by VS Code's naming: the id, a dash and
// the version, then a dash and the target platform where the install has one
// (kilocode.kilo-code-7.8.40-darwin-arm64).
const EXT_FOLDER_RE = /^(.+?)-(\d+(?:\.\d+)+)(?:-[a-z][\w-]*)?$/i;

// When VS Code finished installing a folder: the time it wrote into the
// package.json there, else that file's own time. The file's time comes second
// because an extension may rewrite its manifest later, as the editor-title
// bonus does to Kilo Code's.
function installedAt(dir: string): number {
  const manifest = path.join(dir, "package.json");
  try {
    const stamp = JSON.parse(fs.readFileSync(manifest, "utf8"))?.__metadata
      ?.installedTimestamp;
    return typeof stamp === "number" ? stamp : fs.statSync(manifest).mtimeMs;
  } catch {
    return 0;
  }
}

// Whether any extension's update waits in a window whose extensions run from
// `roots`: VS Code has installed a newer folder of an extension a host there
// already runs, and that host keeps the folder it has (the host adds no second
// folder of an id it holds, and removes none whose activation has started)
// until a window reload or VS Code's own Restart Extensions loads the update.
// `running` maps each extension this host runs, by lowercase id, to its
// resolved folder, and `hostStart` is when this host started, in ms since the
// epoch.
//
// Only an id with an older folder still beside its newest can have one, since
// the folder an update replaces stays on disk until VS Code's next launch. For
// this host's extensions the check is exact: the folder each runs from against
// the newest of its id, leaving out folders the root's .obsolete file lists.
// For another host's, which this host cannot see, the newest counts when it
// was installed after this host started, since no host of this window that
// started earlier runs it. That misses an update an earlier restart of another
// host already left waiting, and it counts one VS Code swapped in live (an
// extension not yet activated), which costs only a heavier refresh.
export function updateWaitsIn(
  roots: readonly string[],
  running: ReadonlyMap<string, string>,
  hostStart: number,
): boolean {
  for (const root of new Set(roots.map((r) => path.resolve(r)))) {
    let names: string[];
    try {
      names = fs.readdirSync(root);
    } catch {
      continue;
    }
    const obsolete = readObsolete(root);
    const byId = new Map<string, { name: string; version: number[] }[]>();
    for (const name of names) {
      const m = name.match(EXT_FOLDER_RE);
      if (!m) continue;
      const id = m[1].toLowerCase();
      const folder = { name, version: m[2].split(".").map(Number) };
      const folders = byId.get(id);
      if (folders) folders.push(folder);
      else byId.set(id, [folder]);
    }
    for (const [id, folders] of byId) {
      if (folders.length < 2) continue;
      let newest: { name: string; version: number[] } | undefined;
      for (const f of folders) {
        if (obsolete.has(f.name)) continue;
        if (!newest || compareVersions(f.version, newest.version) > 0) {
          newest = f;
        }
      }
      if (!newest) continue;
      const dir = path.join(root, newest.name);
      const mine = running.get(id);
      if (mine !== undefined && path.dirname(mine) === root) {
        if (mine !== dir) return true;
      } else if (installedAt(dir) > hostStart) {
        return true;
      }
    }
  }
  return false;
}

// Whether an update waits in this window, as far as this host can tell: over
// the roots it loads Kilo Code and this extension from, with the extensions it
// runs and the time its process started.
export function updateWaits(): boolean {
  const running = new Map<string, string>();
  for (const ext of vscode.extensions.all) {
    running.set(ext.id.toLowerCase(), path.resolve(ext.extensionUri.fsPath));
  }
  return updateWaitsIn(
    loadedExtensionRoots(),
    running,
    Date.now() - process.uptime() * 1000,
  );
}
