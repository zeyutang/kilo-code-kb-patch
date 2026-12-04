// Which Kilo Code install the extension works on, and one landing while a host
// runs, against extensions roots laid out the way VS Code keeps them. The
// newest install by version is the one unless the root's .obsolete file lists
// it, and a finished install that becomes the one is reported at once, before
// the restart VS Code offers for it can load it unpatched. Nothing here reads
// the Kilo build, so every build reads the same rows.
//
// findLatestKiloExt falls back on each editor's default folder under the home
// directory, which would reach the real installs, so HOME points into the
// sandbox while this section runs.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { check } = require("../lib/cli");

const KILO = (version) => `kilocode.kilo-code-${version}-darwin-arm64`;

module.exports = {
  needs: [],
  async run({ test, sandbox }) {
    console.log("\nKilo Code installs (the one worked on, and one landing)");
    const base = path.join(sandbox, "installs");
    const home = path.join(base, "home");
    const elsewhere = path.join(home, ".cursor", "extensions");

    // A fresh extensions root, this extension's own, holding Kilo Code at
    // `versions` with `obsolete` listed in its .obsolete file.
    let roots = 0;
    const rootWith = (versions, obsolete = []) => {
      const root = path.join(base, `root-${roots++}`);
      fs.mkdirSync(root, { recursive: true });
      for (const version of versions) install(root, KILO(version));
      list(root, obsolete);
      test.setExtensionContext({
        extensionUri: {
          fsPath: path.join(root, "zeyutang.kilo-code-kb-patch"),
        },
      });
      return root;
    };
    // A finished install, laid down as VS Code does it: extracted into a
    // hidden folder, stamped, then renamed into place. Unstamped, it is the
    // folder written where it stands, as a copy by hand would be.
    let staged = 0;
    const install = (root, name, stamped = true) => {
      const dir = stamped
        ? path.join(root, `.staging-${staged++}`)
        : path.join(root, name);
      fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
      fs.writeFileSync(
        path.join(dir, "dist", test.CHAT_SCRIPT_FILE),
        "// webview\n",
      );
      const metadata = stamped
        ? { __metadata: { installedTimestamp: Date.now() } }
        : {};
      fs.writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify(metadata),
      );
      if (stamped) fs.renameSync(dir, path.join(root, name));
      return path.join(root, name);
    };
    const list = (root, obsolete) => {
      const listed = Object.fromEntries(obsolete.map((v) => [KILO(v), true]));
      fs.writeFileSync(path.join(root, ".obsolete"), JSON.stringify(listed));
    };
    const latest = () => {
      const found = test.findLatestKiloExt();
      return found === undefined ? "none" : path.relative(base, found);
    };

    const savedHome = process.env.HOME;
    const watches = [];
    try {
      process.env.HOME = home;
      if (os.homedir() !== home) {
        throw new Error("could not point HOME into the sandbox");
      }
      fs.mkdirSync(elsewhere, { recursive: true });
      install(elsewhere, KILO("7.8.40"));

      rootWith(["7.8.9", "7.8.40"]);
      check(
        latest() === `root-0/${KILO("7.8.40")}`,
        "the newest install by number is the one worked on, 7.8.40 above 7.8.9",
        latest(),
      );
      rootWith(["7.8.39", "7.8.40"], ["7.8.40"]);
      check(
        latest() === `root-1/${KILO("7.8.39")}`,
        "after a downgrade, the version that loads next, not the newer one .obsolete lists",
        latest(),
      );
      rootWith(["7.8.40"], ["7.8.40"]);
      check(
        latest() === "none",
        "after an uninstall, none, and not another editor's install under the home folder",
        latest(),
      );
      rootWith([]);
      check(
        latest() === `home/.cursor/extensions/${KILO("7.8.40")}`,
        "a root holding no Kilo Code still falls through to another editor's folder, as before",
        latest(),
      );

      const tick = () => new Promise((resolve) => setImmediate(resolve));
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const until = async (condition, ms) => {
        const end = Date.now() + ms;
        while (!condition() && Date.now() < end) await wait(25);
        return condition();
      };
      // libuv on macOS serves every watch in the process from one FSEvents
      // stream, rebuilt whenever a watch starts or stops, and what happens
      // during a rebuild is never reported. So a case changes its root only
      // once a probe file written there has been seen by a watch of the case's
      // own, which stays open until the case ends so that nothing rebuilds the
      // stream mid-case.
      const probeFor = (root) => {
        let events = 0;
        const probe = fs.watch(root, () => events++);
        let written = 0;
        return {
          live: async () => {
            const before = events;
            for (let tries = 0; events === before && tries < 200; tries++) {
              fs.writeFileSync(path.join(root, `.probe-${written++}`), "");
              await wait(25);
            }
          },
          close: () => probe.close(),
        };
      };
      // The watch, over one root, from the install it starts with. Each
      // report is timed from the moment the change is made.
      const watched = async (versions, obsolete = []) => {
        const root = rootWith(versions, obsolete);
        const reports = [];
        let since = Date.now();
        const watch = test.watchKiloInstalls(test.findLatestKiloExt(), (dir) =>
          reports.push({ name: path.basename(dir), after: Date.now() - since }),
        );
        watches.push(watch);
        await tick();
        const probe = probeFor(root);
        watches.push(probe);
        await probe.live();
        return {
          root,
          reports,
          watch,
          probe,
          change: (make) => {
            since = Date.now();
            make();
          },
          end: () => {
            probe.close();
            watch.dispose();
          },
        };
      };

      let w = await watched(["7.8.40"]);
      w.change(() => install(w.root, KILO("7.8.41")));
      await until(() => w.reports.length > 0, 1500);
      check(
        w.reports.length === 1 &&
          w.reports[0].name === KILO("7.8.41") &&
          w.reports[0].after < 1500,
        "an update renamed into place is reported at once, well inside the 2 s settle",
        JSON.stringify(w.reports),
      );
      w.change(() => list(w.root, ["7.8.40"]));
      const now = Date.now() / 1000;
      fs.utimesSync(path.join(w.root, KILO("7.8.41")), now, now);
      await wait(400);
      check(
        w.reports.length === 1,
        "and once only, through the .obsolete write and another event naming the folder",
        JSON.stringify(w.reports),
      );
      w.watch.dispose();
      await w.probe.live();
      w.change(() => install(w.root, KILO("7.8.42")));
      await wait(400);
      check(
        w.reports.length === 1,
        "a disposed watch reports nothing more",
        JSON.stringify(w.reports),
      );
      w.end();

      w = await watched(["7.8.40"]);
      w.change(() => install(w.root, KILO("7.8.41"), false));
      await wait(1000);
      const early = w.reports.length;
      await until(() => w.reports.length > 0, 3000);
      check(
        early === 0 && w.reports.length === 1 && w.reports[0].after >= 2000,
        "an unfinished one waits out the settle before it is reported",
        JSON.stringify(w.reports),
      );
      w.end();

      w = await watched(["7.8.40"]);
      w.change(() => {
        install(w.root, KILO("7.8.39"));
        list(w.root, ["7.8.40"]);
      });
      await until(() => w.reports.length > 0, 1500);
      check(
        w.reports.length === 1 && w.reports[0].name === KILO("7.8.39"),
        "a downgrade is reported, as the older folder",
        JSON.stringify(w.reports),
      );
      w.end();

      w = await watched(["7.8.40"]);
      w.change(() => list(w.root, ["7.8.40"]));
      await wait(400);
      check(
        w.reports.length === 0,
        "an uninstall is not",
        JSON.stringify(w.reports),
      );
      w.end();
    } finally {
      for (const each of watches) {
        if (each.dispose) each.dispose();
        else each.close();
      }
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
      test.setExtensionContext(undefined);
    }
  },
};
