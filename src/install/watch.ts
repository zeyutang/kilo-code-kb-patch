// Watching the extensions roots for a Kilo Code install landing while this
// host runs, so an update is asked about before the restart that loads it.

import vscode = require("vscode");
import fs = require("fs");
import path = require("path");
import { CHAT_SCRIPT_FILE } from "../blocks/machinery";
import { findLatestKiloExt, loadedExtensionRoots } from "./locate";

// How long to wait after an event that leaves the newest install unfinished:
// one laid down in place, rather than renamed into place, arrives over several
// events, and the wait restarts with each.
const SETTLE_MS = 2000;

// Whether a folder holds an install VS Code has finished. VS Code extracts an
// install into a hidden folder beside the others, writes its metadata into the
// package.json there, and only then renames the folder into place, so a folder
// whose package.json carries that metadata holds every file.
export function installComplete(dir: string): boolean {
  try {
    if (!fs.existsSync(path.join(dir, "dist", CHAT_SCRIPT_FILE))) return false;
    const manifest = JSON.parse(
      fs.readFileSync(path.join(dir, "package.json"), "utf8"),
    );
    return typeof manifest?.__metadata?.installedTimestamp === "number";
  } catch {
    return false;
  }
}

// Call `landed` once for each Kilo Code install that becomes the one this
// extension works on (see findLatestKiloExt) while this host runs, other than
// `current`, the one it started with. A finished install is reported at once,
// since VS Code offers its own restart for an update as it lands, and that
// restart would load it unpatched. Anything else waits out a settle, and then
// needs the webview bundle in place. An update and a downgrade (where the
// .obsolete file is what moves) both count.
//
// Every event in a root is a reason to look, whatever it names, since a look
// is one directory read and an install moves several entries (its folder, the
// .obsolete file, extensions.json). Any one of them is enough, which matters
// on macOS, where libuv serves every watch in the process from one FSEvents
// stream and rebuilds it whenever any watch starts or stops, dropping what
// happens meanwhile.
//
// The watch starts after activation returns: the first watcher in a process
// starts the platform's file-event thread, measured at 0.6 to 2.4 ms here,
// which would cost a settled launch more than the launch itself. A root that
// cannot be watched leaves an update to the next launch, as before.
export function watchKiloInstalls(
  current: string,
  landed: (extPath: string) => void,
): vscode.Disposable {
  const seen = new Set([path.resolve(current)]);
  const watchers: fs.FSWatcher[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const look = (settled: boolean): void => {
    const latest = findLatestKiloExt();
    if (latest === undefined || seen.has(path.resolve(latest))) return;
    const ready = settled
      ? fs.existsSync(path.join(latest, "dist", CHAT_SCRIPT_FILE))
      : installComplete(latest);
    if (!ready) {
      if (!settled) {
        timer = setTimeout(() => {
          timer = undefined;
          look(true);
        }, SETTLE_MS);
      }
      return;
    }
    seen.add(path.resolve(latest));
    landed(latest);
  };

  const start = setImmediate(() => {
    const roots = loadedExtensionRoots().map((root) => path.resolve(root));
    for (const root of new Set(roots)) {
      try {
        const watcher = fs.watch(root, () => {
          if (timer) clearTimeout(timer);
          timer = undefined;
          look(false);
        });
        watcher.on("error", () => watcher.close());
        watchers.push(watcher);
      } catch {
        // Not watchable: the next launch finds the update instead.
      }
    }
  });

  return {
    dispose: () => {
      clearImmediate(start);
      if (timer) clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
    },
  };
}
