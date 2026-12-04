// The restart offers, against extensions roots laid out the way VS Code keeps
// them. An offer names the extension-host restart only while no extension's
// update waits to load, since that restart starts every host again on the
// folders it had and so leaves the update waiting. Nothing here reads the Kilo
// build, so every build reads the same rows.

const fs = require("fs");
const path = require("path");
const { check } = require("../lib/cli");
const { shim, REPO_ROOT } = require("../lib/load");

// Folder names as VS Code gives them: the id, the version, and the target
// platform where the install has one. 7.8.40 sorts below 7.8.9 as a string.
const KILO_OLD = "kilocode.kilo-code-7.8.9-darwin-arm64";
const KILO_NEW = "kilocode.kilo-code-7.8.40-darwin-arm64";
const KB = "zeyutang.kilo-code-kb-patch-2.1.8";
const CLAUDE_OLD = "anthropic.claude-code-2.1.335-darwin-arm64";
const CLAUDE_NEW = "anthropic.claude-code-2.1.336-darwin-arm64";

module.exports = {
  needs: [],
  async run({ test, sandbox }) {
    console.log("\nrestart offers (no host restart while an update waits)");
    const base = path.join(sandbox, "restart");

    // A fresh extensions root. Each folder carries a package.json with the
    // install time VS Code writes into it, or, unstamped, that time as the
    // file's own. `obsolete` is what the root's .obsolete file lists.
    let roots = 0;
    const rootWith = (folders, obsolete = []) => {
      const root = path.join(base, `root-${roots++}`);
      fs.mkdirSync(root, { recursive: true });
      for (const folder of folders) addFolder(root, folder);
      if (obsolete.length > 0) {
        fs.writeFileSync(
          path.join(root, ".obsolete"),
          JSON.stringify(Object.fromEntries(obsolete.map((n) => [n, true]))),
        );
      }
      return root;
    };
    const addFolder = (root, { name, at, stamped = true }) => {
      const manifest = path.join(root, name, "package.json");
      fs.mkdirSync(path.dirname(manifest), { recursive: true });
      const metadata = stamped
        ? { __metadata: { installedTimestamp: at } }
        : {};
      fs.writeFileSync(manifest, JSON.stringify(metadata));
      if (!stamped) fs.utimesSync(manifest, at / 1000, at / 1000);
    };

    // The check alone, with this host started at `start`.
    {
      const start = Date.parse("2026-12-04T09:00:00Z");
      const before = start - 60_000;
      const after = start + 60_000;
      const running = (root, kilo) =>
        new Map([
          ["kilocode.kilo-code", path.join(root, kilo)],
          ["zeyutang.kilo-code-kb-patch", path.join(root, KB)],
        ]);
      const waits = (root, kilo = KILO_NEW) =>
        test.updateWaitsIn([root], running(root, kilo), start);

      let root = rootWith([
        { name: KILO_NEW, at: before },
        { name: KB, at: before },
        { name: CLAUDE_NEW, at: before },
        { name: "golang.go-0.58.0", at: after },
      ]);
      check(
        waits(root) === false,
        "nothing waits where each extension has one folder, one installed after this host started included",
      );

      root = rootWith(
        [
          { name: KILO_NEW, at: before },
          { name: KB, at: before },
          { name: CLAUDE_OLD, at: before - 60_000 },
          { name: CLAUDE_NEW, at: after },
        ],
        [CLAUDE_OLD],
      );
      check(
        waits(root) === true,
        "another host's update installed after this host started waits",
      );

      root = rootWith(
        [
          { name: KILO_NEW, at: before },
          { name: KB, at: before },
          { name: CLAUDE_OLD, at: before - 60_000 },
          { name: CLAUDE_NEW, at: before },
        ],
        [CLAUDE_OLD],
      );
      check(
        waits(root) === false,
        "one installed before this host started reads as loaded (the miss: an earlier restart may have left it waiting)",
      );

      root = rootWith(
        [
          { name: KILO_OLD, at: before - 60_000 },
          { name: KILO_NEW, at: before },
          { name: KB, at: before },
        ],
        [KILO_OLD],
      );
      check(
        waits(root, KILO_OLD) === true,
        "this host running an older Kilo Code than installed waits, though the newer one predates this host",
      );
      root = rootWith(
        [
          { name: KILO_OLD, at: before },
          { name: KILO_NEW, at: after },
          { name: KB, at: before },
        ],
        [KILO_OLD],
      );
      check(
        waits(root, KILO_NEW) === false,
        "this host running the newest, swapped in after it started, does not",
      );
      root = rootWith(
        [
          { name: KILO_OLD, at: before },
          { name: KILO_NEW, at: before },
          { name: KB, at: before },
        ],
        [],
      );
      check(
        waits(root, KILO_NEW) === false && waits(root, KILO_OLD) === true,
        "versions compare by number, 7.8.40 above 7.8.9",
      );
      root = rootWith(
        [
          { name: KILO_OLD, at: after },
          { name: KILO_NEW, at: before },
          { name: KB, at: before },
        ],
        [KILO_NEW],
      );
      check(
        waits(root, KILO_NEW) === true,
        "a downgrade waits: .obsolete lists the newer folder this host runs",
      );

      root = rootWith([
        { name: KB, at: before },
        { name: CLAUDE_OLD, at: before - 60_000, stamped: false },
        { name: CLAUDE_NEW, at: after, stamped: false },
      ]);
      const late = waits(root);
      root = rootWith([
        { name: KB, at: before },
        { name: CLAUDE_OLD, at: before - 60_000, stamped: false },
        { name: CLAUDE_NEW, at: before, stamped: false },
      ]);
      check(
        late === true && waits(root) === false,
        "without VS Code's install stamp, the manifest's own time decides",
      );

      root = rootWith([{ name: KILO_NEW, at: before }]);
      fs.mkdirSync(path.join(root, "kilo-code-kb-patch"));
      fs.mkdirSync(path.join(root, "kilo-code-kb-patch-2"));
      fs.writeFileSync(path.join(root, "extensions.json"), "[]");
      check(
        waits(root) === false &&
          test.updateWaitsIn([path.join(base, "absent")], new Map(), start) ===
            false,
        "a folder with no version and a root that is missing read as nothing waiting",
      );
    }

    // Through the offers, as a host sees them: its own extensions from the
    // API, this extension's root from its context, and its start from the
    // process. Each notification waits for a click the case gives it.
    const shown = [];
    const executed = [];
    const saved = {
      showInformationMessage: shim.window.showInformationMessage,
      executeCommand: shim.commands.executeCommand,
      all: shim.extensions.all,
    };
    shim.window.showInformationMessage = (text, ...items) =>
      new Promise((resolve) => {
        shown.push({ text, items, click: () => resolve(items[0]) });
      });
    shim.commands.executeCommand = (id) => {
      executed.push(id);
      return Promise.resolve();
    };
    const settle = async () => {
      for (let turn = 0; turn < 20; turn++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    // This host, running Kilo Code from `kilo` and this extension from the
    // same root.
    const host = (root, kilo = KILO_NEW) => {
      const runs = (id, folder) => ({
        id,
        extensionUri: { fsPath: path.join(root, folder) },
      });
      test.setExtensionContext(runs("zeyutang.kilo-code-kb-patch", KB));
      shim.extensions.all = [
        runs("kilocode.kilo-code", kilo),
        runs("zeyutang.kilo-code-kb-patch", KB),
      ];
    };
    const offerIn = async (root, scope, kilo) => {
      host(root, kilo);
      shown.length = 0;
      executed.length = 0;
      test.offerRestart("Kilo Code KB Patch: Patched 1 patch(es).", scope);
      await settle();
      return shown[0];
    };
    // A notification that never showed is a failed row, not a stopped run.
    const click = async (notification) => {
      notification?.click();
      await settle();
    };
    const offers = (notification, scope) => {
      const offer = test.RESTART_OFFERS[scope];
      return (
        notification?.text.endsWith(` ${offer.verb} to apply.`) &&
        notification.items.join() === offer.label
      );
    };
    const COMMAND = {
      extensions: "workbench.action.restartExtensionHost",
      window: "workbench.action.reloadWindow",
    };
    const ran = (scope) => executed.join() === COMMAND[scope];

    try {
      const started = Date.now() - process.uptime() * 1000;
      const before = started - 60_000;
      const quiet = () =>
        rootWith([
          { name: KILO_NEW, at: before },
          { name: KB, at: before },
          { name: CLAUDE_NEW, at: before },
        ]);
      const claudeUpdated = (at) =>
        rootWith(
          [
            { name: KILO_NEW, at: before },
            { name: KB, at: before },
            { name: CLAUDE_OLD, at: before - 60_000 },
            { name: CLAUDE_NEW, at },
          ],
          [CLAUDE_OLD],
        );

      let offer = await offerIn(quiet(), "extensions");
      check(
        offers(offer, "extensions"),
        "with nothing waiting, a change the host restart applies offers Restart Extensions",
        JSON.stringify(offer),
      );
      await click(offer);
      check(
        ran("extensions") && shown.length === 1,
        "and its button restarts the extension host",
        executed.join(),
      );

      offer = await offerIn(claudeUpdated(Date.now()), "extensions");
      check(
        offers(offer, "window"),
        "with another host's update installed after this host started, it offers Reload Window",
        JSON.stringify(offer),
      );
      await click(offer);
      check(
        ran("window"),
        "and its button reloads the window",
        executed.join(),
      );

      offer = await offerIn(claudeUpdated(before), "extensions");
      check(
        offers(offer, "extensions"),
        "with one installed before this host started, Restart Extensions (the miss)",
        JSON.stringify(offer),
      );

      const kiloBehind = rootWith(
        [
          { name: KILO_OLD, at: before - 60_000 },
          { name: KILO_NEW, at: before },
          { name: KB, at: before },
        ],
        [KILO_OLD],
      );
      offer = await offerIn(kiloBehind, "extensions", KILO_OLD);
      check(
        offers(offer, "window"),
        "with this host running an older Kilo Code than installed, Reload Window",
        JSON.stringify(offer),
      );
      host(kiloBehind, KILO_OLD);
      shim.extensions.all[0].id = "KiloCode.Kilo-Code";
      check(
        test.restartFor("extensions") === "window",
        "whatever the case of the id the host reports",
      );

      const title = {
        title: true,
        attach: true,
        math: false,
        typography: false,
        rawMarkdown: false,
      };
      const notices = [];
      for (const root of [quiet(), claudeUpdated(Date.now())]) {
        host(root);
        shown.length = 0;
        test.notifyBonusRestart(title);
        await settle();
        notices.push(shown[0]);
      }
      check(
        notices.every((n) => offers(n, "window")),
        "a manifest change offers Reload Window whether or not an update waits",
        JSON.stringify(notices),
      );

      // An update landing while the offer waits for its click.
      const landing = claudeUpdated(before);
      offer = await offerIn(landing, "extensions");
      addFolder(landing, {
        name: "anthropic.claude-code-2.1.337-darwin-arm64",
        at: Date.now(),
      });
      await click(offer);
      const fresh = shown[1];
      check(
        offers(offer, "extensions") &&
          executed.length === 0 &&
          shown.length === 2 &&
          offers(fresh, "window") &&
          fresh.text.includes("update now waits to load"),
        "an update landing before the click: the click restarts nothing and offers Reload Window, saying why",
        JSON.stringify({ shown, executed }),
      );
      executed.length = 0;
      await click(fresh);
      check(ran("window"), "and that offer's button reloads the window");

      // The status page names the refresh an offer would name now.
      const rows = [
        { label: "Row A", state: "pending", needs: "extensions" },
        { label: "Row B", state: "pending", needs: "window" },
      ];
      const hint = (html, label) =>
        html.match(
          new RegExp(`${label}</span><span class="hint">([^<]*)</span>`),
        )?.[1];
      const page = (root) => {
        host(root);
        const html = test.statusHtml("0.0.0", "fully patched", [], rows);
        return [hint(html, "Row A"), hint(html, "Row B")].join(", ");
      };
      const calm = page(quiet());
      check(
        calm === "restart extensions to apply, reload window to apply",
        "a pending row names the restart its change needs while nothing waits",
        calm,
      );
      const waiting = page(claudeUpdated(Date.now()));
      check(
        waiting === "reload window to apply, reload window to apply",
        "and the window reload while an update waits",
        waiting,
      );

      // Every restart runs from one call, in offerRestart, on a command only
      // RESTART_OFFERS names, so no path can skip the check.
      const bundle = fs.readFileSync(
        path.join(REPO_ROOT, "out", "extension.js"),
        "utf8",
      );
      const count = (needle) => bundle.split(needle).length - 1;
      check(
        count("executeCommand(") === 1 &&
          Object.values(COMMAND).every((id) => count(`"${id}"`) === 1),
        "the bundle runs a command from one call and names each restart command once",
        `${count("executeCommand(")} call(s), ${Object.values(COMMAND)
          .map((id) => count(`"${id}"`))
          .join(" and ")} name(s)`,
      );
    } finally {
      shim.window.showInformationMessage = saved.showInformationMessage;
      shim.commands.executeCommand = saved.executeCommand;
      shim.extensions.all = saved.all;
      test.setExtensionContext(undefined);
    }
  },
};
