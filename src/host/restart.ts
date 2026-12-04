// What a change on disk needs before the session on screen shows it, the
// refresh offered for it, and the notifications that offer it.

import vscode = require("vscode");
import { BONUSES, NOTICE_ORDER } from "../bonuses/registry";
import type { BonusChanges } from "../bonuses/registry";
import { updateWaits } from "../install/updates";

// What the running session needs before a change on disk shows. Kilo's webview
// bundle and stylesheet are fetched afresh when its sidebar view is rebuilt,
// and an extension-host restart does that: the view is torn down with the host
// and re-resolved once Kilo registers it again, and the webview's resource
// cache revalidates by mtime and size, so a rewritten file is not served stale.
// Its manifest is not re-read: the workbench keeps the description it scanned
// at window startup, and a host restart re-adds extensions from that same
// in-memory copy. So the editor-title bonus needs the window and everything
// else the lighter restart, which leaves editors, terminals and the layout in
// place. (A chat opened with "Open in Tab" is a webview panel, which a host
// restart neither closes nor rebuilds; it shows the new bundle when reopened.)
export type RestartScope = "extensions" | "window";

// "Restart Extensions" is the label VS Code puts on its own restart button.
export const RESTART_OFFERS: Record<
  RestartScope,
  { verb: string; label: string; command: string }
> = {
  extensions: {
    verb: "Restart extensions",
    label: "Restart Extensions",
    command: "workbench.action.restartExtensionHost",
  },
  window: {
    verb: "Reload window",
    label: "Reload Window",
    command: "workbench.action.reloadWindow",
  },
};

// The refresh to offer for a change that needs `scope`. The extension-host
// restart is offered only while no extension's update waits to load:
// workbench.action.restartExtensionHost starts every host again on the folders
// they ran before, so it would end every agent and session as an update's own
// restart does and still leave the update waiting. A window reload loads it.
// So would VS Code's own Restart Extensions, but no command reaches that one.
// Asked last, since it reads the extensions roots.
export function restartFor(scope: RestartScope): RestartScope {
  return scope === "extensions" && updateWaits() ? "window" : scope;
}

// Said by the notification a click shows in place of the restart it asked for
// (see offerRestart).
const UPDATE_LANDED =
  "Kilo Code KB Patch: An extension update now waits to load, and restarting extensions would leave it waiting.";

// One notification with the one button that applies `scope`, or a window
// reload while an update waits (see restartFor). The message ends with the
// instruction, so callers pass the sentence before it.
//
// The refresh is chosen when the notification is shown, and the notification
// can sit in the notification center for hours, so an update may land before
// the click. The click asks again, and rather than run a refresh its button
// did not name, it offers the window reload in a notification of its own.
export function offerRestart(message: string, scope: RestartScope): void {
  const chosen = restartFor(scope);
  const offer = RESTART_OFFERS[chosen];
  vscode.window
    .showInformationMessage(`${message} ${offer.verb} to apply.`, offer.label)
    .then((choice) => {
      if (choice !== offer.label) return;
      if (chosen === "extensions" && updateWaits()) {
        offerRestart(UPDATE_LANDED, "window");
        return;
      }
      vscode.commands.executeCommand(offer.command);
    });
}

// The restart a set of bonus changes needs: the manifest is the one file only
// a window reload re-reads.
function bonusRestartScope(changed: BonusChanges): RestartScope {
  return NOTICE_ORDER.some(
    (key) => changed[key] && BONUSES[key].needs === "window",
  )
    ? "window"
    : "extensions";
}

// Offer the restart that pending bonus changes still need, as one notification
// however many items changed. Callers decide when: right away on a settings
// change, but at activation only after the apply-patches prompt (if any) is
// settled. A bare restart button shown next to that prompt invites restarting
// first, which re-activates this extension before the keyboard patches were
// ever applied.
export function notifyBonusRestart(changed: BonusChanges): void {
  const items = NOTICE_ORDER.filter((key) => changed[key]).map(
    (key) => BONUSES[key].notice,
  );
  if (items.length === 0) return;
  // Two items read as "a and b"; three or more as "a, b and c".
  const list =
    items.length <= 2
      ? items.join(" and ")
      : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  offerRestart(
    `Kilo Code KB Patch: ${list} updated.`,
    bonusRestartScope(changed),
  );
}
