// What a launch wires up, taken through activate() itself: the commands
// package.json contributes, the settings listener, the install watcher, and
// the question whether to apply. The commands section calls what activate calls, in the same order;
// this one goes through activate and the handlers it registers, against a copy
// of the build laid out where activation looks for Kilo Code.
//
// Activation looks in the folder kb-patch is installed in and then in each
// editor's default folder under the home directory, which would reach the real
// install, so HOME points into the sandbox while this section runs.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { check } = require("../lib/cli");
const { shim, REPO_ROOT } = require("../lib/load");
const { countOccurrences } = require("../lib/bundle");

module.exports = {
  needs: [],
  async run({ test, source, pristine, sandbox, pristineJs }) {
    console.log("\nactivate (what a launch registers and asks)");
    const extension = require(path.join(REPO_ROOT, "out", "extension.js"));
    const manifest = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"),
    );
    const contributed = manifest.contributes.commands
      .map((c) => c.command)
      .sort()
      .join();

    const root = path.join(sandbox, "activate");
    const home = path.join(root, "home");
    const extensions = path.join(root, "extensions");
    const kilo = path.join(
      extensions,
      `kilocode.kilo-code-${source.version}-harness`,
    );
    const dist = path.join(kilo, "dist");
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(extensions, { recursive: true });
    const layOut = () => {
      fs.mkdirSync(dist, { recursive: true });
      for (const [name, body] of Object.entries(pristine)) {
        fs.writeFileSync(path.join(dist, name), body);
      }
    };
    const files = () =>
      Object.fromEntries(
        Object.keys(pristine).map((name) => [
          name,
          fs.readFileSync(path.join(dist, name), "utf8"),
        ]),
      );
    const asShipped = () =>
      Object.entries(files()).every(([name, body]) => body === pristine[name]);

    // The editor, as far as activate can see it. A message that offers Apply
    // is answered with `answer`, and every other one is dismissed.
    let commands = new Map();
    let listeners = [];
    let messages = [];
    let answer;
    const panels = [];
    const saved = {
      registerCommand: shim.commands.registerCommand,
      onDidChangeConfiguration: shim.workspace.onDidChangeConfiguration,
      showInformationMessage: shim.window.showInformationMessage,
      showWarningMessage: shim.window.showWarningMessage,
      showErrorMessage: shim.window.showErrorMessage,
      createWebviewPanel: shim.window.createWebviewPanel,
    };
    const savedHome = process.env.HOME;
    shim.commands.registerCommand = (id, handler) => {
      commands.set(id, handler);
      return { dispose() {} };
    };
    shim.workspace.onDidChangeConfiguration = (listener) => {
      listeners.push(listener);
      return { dispose() {} };
    };
    const reply = (text, ...items) => {
      messages.push({ text, items });
      return Promise.resolve(items.includes("Apply") ? answer : undefined);
    };
    shim.window.showInformationMessage = reply;
    shim.window.showWarningMessage = reply;
    shim.window.showErrorMessage = reply;
    // A page closed at the end, so the status view holds no page past this
    // section.
    shim.window.createWebviewPanel = () => {
      const closers = [];
      const panel = {
        webview: { html: "" },
        viewColumn: 1,
        reveal() {},
        dispose: () => closers.forEach((close) => close()),
        onDidDispose: (close) => {
          closers.push(close);
          return { dispose() {} };
        },
        onDidChangeViewState: () => ({ dispose() {} }),
      };
      panels.push(panel);
      return panel;
    };

    // What activate starts and does not return (the answer to its question,
    // the Apply that answer starts, a restart offer) runs on promise chains,
    // which are let finish before anything is read.
    const settle = async () => {
      for (let turn = 0; turn < 20; turn++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    // What the install watcher starts runs when the file events arrive, so
    // that is waited for by the clock.
    const waitFor = async (condition, ms) => {
      const until = Date.now() + ms;
      while (!condition() && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return condition();
    };
    // A fresh extension host, with the global state an editor keeps across
    // them. The host before it ends first, taking what it registered with it,
    // as a restart does.
    const memory = new Map();
    let launched;
    const endHost = () => {
      for (const registered of launched?.subscriptions.splice(0) ?? []) {
        registered.dispose();
      }
    };
    const launch = async (choice) => {
      endHost();
      test.forgetSession();
      commands = new Map();
      listeners = [];
      messages = [];
      answer = choice;
      launched = {
        subscriptions: [],
        extension: { packageJSON: { version: "0.0.0" } },
        extensionUri: {
          fsPath: path.join(extensions, "zeyutang.kilo-code-kb-patch"),
        },
        globalState: {
          get: (k, d) => (memory.has(k) ? memory.get(k) : d),
          update: (k, v) => {
            if (v === undefined) memory.delete(k);
            else memory.set(k, v);
            return Promise.resolve();
          },
        },
      };
      extension.activate(launched);
      await settle();
    };
    const registered = () => [...commands.keys()].sort().join();

    try {
      process.env.HOME = home;
      if (os.homedir() !== home) {
        throw new Error("could not point HOME into the sandbox");
      }

      await launch(undefined);
      check(
        registered() === contributed &&
          launched.subscriptions.length === commands.size &&
          listeners.length === 0 &&
          messages.length === 0,
        "with no Kilo Code to find, activate registers the commands package.json contributes and nothing else",
        `${registered()}, ${listeners.length} listener(s), ${messages.length} message(s)`,
      );

      layOut();
      await launch("Ignore");
      check(
        registered() === contributed &&
          listeners.length === 1 &&
          launched.subscriptions.length === commands.size + 2,
        "with an install, it also registers the settings listener and the install watcher, each as a disposable",
        `${registered()}, ${listeners.length} listener(s), ${launched.subscriptions.length} disposable(s)`,
      );
      const prompt = `Kilo Code KB Patch: v${source.version} detected, apply patches?`;
      check(
        messages.length === 1 &&
          messages[0].text === prompt &&
          messages[0].items.join() === "Apply,Ignore",
        "a first launch asks once whether to apply, naming the version",
        JSON.stringify(messages),
      );
      check(asShipped(), "Ignore leaves every file as Kilo shipped it");

      await launch("Apply");
      check(messages[0]?.text === prompt, "the next launch asks again");
      check(
        test.computeStatus(dist).verdict === "fully patched",
        "Apply patches the install fully",
        `got "${test.computeStatus(dist).verdict}"`,
      );
      check(
        messages.some(
          (m) =>
            m.text.startsWith("Kilo Code KB Patch: Patched ") &&
            m.items.join() === "Restart Extensions",
        ),
        "and offers the restart that puts the patches into effect",
        JSON.stringify(messages),
      );
      check(test.isSettled(kilo), "leaving the install recorded as settled");

      const before = files();
      await launch("Apply");
      check(
        messages.length === 0 &&
          listeners.length === 1 &&
          Object.entries(files()).every(
            ([name, body]) => body === before[name],
          ),
        "a settled launch asks nothing and writes nothing, and still listens for a settings change",
        JSON.stringify(messages),
      );

      // The listener, given a change to some other extension's settings and
      // then one to its own, with the attach button switched on in between.
      const key = "attach-button";
      const marker = test.DERIVED_BONUS_MARKERS[key];
      const carried =
        test.shippedBonusVariant(pristineJs, key) !== undefined ||
        test.deriveBonus(key, pristineJs) !== undefined;
      const buttons = () =>
        countOccurrences(
          fs.readFileSync(path.join(dist, test.CHAT_SCRIPT_FILE), "utf8"),
          marker,
        );
      const change = async (ours) => {
        messages = [];
        for (const listener of listeners) {
          listener({
            affectsConfiguration: (section) =>
              ours && section === "kiloCodeKbPatch",
          });
        }
        await settle();
      };
      shim.setConfig({ addAttachFileButton: true });
      await change(false);
      check(
        buttons() === 0 && messages.length === 0,
        "a change to another extension's settings is left alone",
      );
      await change(true);
      check(
        buttons() === (carried ? 1 : 0) &&
          messages.some((m) => m.text.includes("attach-file button")) ===
            carried,
        carried
          ? "a change to its own adds the button and offers the restart"
          : "a change to its own finds no button this build can carry",
        JSON.stringify(messages),
      );
      check(test.isSettled(kilo), "and the install stays recorded as settled");

      // Each command by the handler activate registered for it.
      await commands.get("kiloCodeKbPatch.status")();
      await settle();
      check(
        panels.length === 1 &&
          panels[0].webview.html.includes(`Kilo Code v${source.version}`),
        "Show Status opens the status page for this install",
      );
      await commands.get("kiloCodeKbPatch.restore")();
      await settle();
      check(
        asShipped() &&
          shim.workspace
            .getConfiguration()
            .get("addAttachFileButton", false) === false,
        "Restore Originals puts every file back as Kilo shipped it and the bonus setting off",
      );
      await commands.get("kiloCodeKbPatch.apply")();
      await settle();
      check(
        test.computeStatus(dist).verdict === "fully patched",
        "Apply Patches patches it again",
        `got "${test.computeStatus(dist).verdict}"`,
      );

      // A Kilo Code update landing while this host runs, laid down the way VS
      // Code lays one down: extracted beside the others, stamped, renamed into
      // place, and the folder it replaces listed in .obsolete.
      const parts = source.version.split(".").map(Number);
      parts[parts.length - 1] += 1;
      const next = parts.join(".");
      const update = path.join(
        extensions,
        `kilocode.kilo-code-${next}-harness`,
      );
      const staging = path.join(extensions, ".harness-staging");
      fs.mkdirSync(path.join(staging, "dist"), { recursive: true });
      for (const [name, body] of Object.entries(pristine)) {
        fs.writeFileSync(path.join(staging, "dist", name), body);
      }
      fs.writeFileSync(
        path.join(staging, "package.json"),
        JSON.stringify({ __metadata: { installedTimestamp: Date.now() } }),
      );
      messages = [];
      answer = "Apply";
      fs.renameSync(staging, update);
      fs.writeFileSync(
        path.join(extensions, ".obsolete"),
        JSON.stringify({ [path.basename(kilo)]: true }),
      );
      const asked = `Kilo Code KB Patch: v${next} detected, apply patches?`;
      const offer = () =>
        messages.find((m) => m.text.startsWith("Kilo Code KB Patch: Patched "));
      await waitFor(() => offer() !== undefined, 20_000);
      check(
        messages[0]?.text === asked &&
          messages.filter((m) => m.text === asked).length === 1,
        "an update landing while the host runs is asked about once, with no restart first",
        JSON.stringify(messages.map((m) => m.text)),
      );
      const updated = test.computeStatus(path.join(update, "dist")).verdict;
      check(
        updated === "fully patched" &&
          offer()?.text.includes(` on v${next}. `) &&
          offer()?.items.join() === "Reload Window",
        "Apply patches the update and offers the window reload that loads it",
        `${updated}, ${JSON.stringify(offer())}`,
      );
      // A setting changed before that reload is written where the reload
      // loads from, and the restart it offers is the same reload.
      const buttonsIn = (dir) =>
        countOccurrences(
          fs.readFileSync(path.join(dir, test.CHAT_SCRIPT_FILE), "utf8"),
          marker,
        );
      shim.setConfig({ addAttachFileButton: true });
      await change(true);
      check(
        buttonsIn(path.join(update, "dist")) === (carried ? 1 : 0) &&
          buttons() === 0 &&
          messages.some(
            (m) =>
              m.text.includes("attach-file button") &&
              m.items.join() === "Reload Window",
          ) === carried,
        carried
          ? "a setting changed before that reload lands in the update, offering the same reload"
          : "a setting changed before that reload finds no button this build can carry",
        JSON.stringify(messages),
      );

      check(
        extension.deactivate() === undefined,
        "deactivate has nothing to undo",
      );
    } finally {
      endHost();
      for (const panel of panels) panel.dispose();
      Object.assign(shim.commands, { registerCommand: saved.registerCommand });
      Object.assign(shim.workspace, {
        onDidChangeConfiguration: saved.onDidChangeConfiguration,
      });
      Object.assign(shim.window, {
        showInformationMessage: saved.showInformationMessage,
        showWarningMessage: saved.showWarningMessage,
        showErrorMessage: saved.showErrorMessage,
        createWebviewPanel: saved.createWebviewPanel,
      });
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
      test.setExtensionContext(undefined);
      test.forgetSession();
      shim.setConfig(Object.fromEntries(test.BONUS_SETTING_DEFAULTS));
    }
  },
};
