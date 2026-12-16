// The chat Escape edit gates one branch of Kilo's own Escape triage, the
// abort, and has to leave the rest alone: the popup's claim on the key, and
// each dismissal Kilo runs ahead of the abort (the ghost-text dismiss until
// 7.8.43, the goal-mode cancel from 7.6.0). Whether it does is a property of
// how the helper evaluates, so the derived text and Kilo's own are both run
// here through every combination the helper reads, and the case the edit
// exists for has to be the only one where they differ.
//
// The rule also reads past the dismissals, since Kilo has added one and
// removed another. So whichever generation of the helper this build has, the
// other is made out of its own bytes and has to derive as well, the same edit
// with the dismissals written back verbatim, and so do a helper with none and
// one with a dismissal more. What makes that capture safe is that the bail-out
// test and the chain name the same conditions, and the last rows check that
// the rule reports either mismatch rather than derive.

const { check } = require("../lib/cli");
const { RULES, ID, replaceLiteral } = require("../lib/rules");

const CALLEE = `${ID}(?:\\.${ID})?`;

// The dismissals a helper runs ahead of the abort, in chain order, as
// [condition, action] callees.
function dismissalsOf(symbols) {
  const branch = new RegExp(`(${CALLEE})\\(\\)\\?(${CALLEE})\\(\\):`, "g");
  return [...(symbols.dismissals ?? "").matchAll(branch)].map((m) => [
    m[1],
    m[2],
  ]);
}

// The two stretches the rule captures, written for a list of dismissals: the
// bail-out test's conjuncts (in `order`, chain order by default) and the
// chain's branches.
function stretches(dismissals, order = dismissals) {
  return {
    tests: order.map(([condition]) => `!${condition}()&&`).join(""),
    chain: dismissals
      .map(([condition, action]) => `${condition}()?${action}():`)
      .join(""),
  };
}

// One Escape triage, Kilo's or the patched one, as a function of a scene: what
// it returned, whether it took the key from the textarea, and what it ran.
// Every name the text reads outside the event is bound to a stub over the
// scene, the helper's callees by their own names.
function runner(text, symbols) {
  const helper = symbols.dismissals !== undefined;
  const state = { popup: false, busy: false, pending: [], calls: [] };
  const scope = new Map();
  const bind = (callee, fn) => {
    const [root, member] = callee.split(".");
    const held = scope.get(root);
    if (member === undefined) {
      if (held !== undefined) throw new Error(`${root} is bound twice`);
      scope.set(root, fn);
    } else {
      if (typeof held === "function") {
        throw new Error(`${root} is both called and a receiver`);
      }
      scope.set(root, { ...held, [member]: fn });
    }
  };
  bind(helper ? symbols.busy : symbols.guard, () => state.busy);
  bind(`${symbols.store}.abort`, () => state.calls.push("abort"));
  if (helper) {
    bind(symbols.popup, () => state.popup);
    for (const [condition, action] of dismissalsOf(symbols)) {
      bind(condition, () => state.pending.includes(condition));
      bind(action, () => state.calls.push(action));
    }
  }
  const names = [...scope.keys()];
  const body = helper ? `(${text})` : `{${text};return"passed on"}`;
  const triage = new Function(...names, `return (${symbols.event})=>${body};`)(
    ...names.map((n) => scope.get(n)),
  );

  return (scene) => {
    Object.assign(state, scene, { calls: [] });
    let prevented = false;
    let stopped = false;
    const returned = triage({
      key: scene.key,
      shiftKey: scene.shift,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: { value: scene.draft },
      preventDefault: () => (prevented = true),
      stopPropagation: () => (stopped = true),
    });
    return JSON.stringify({ returned, prevented, stopped, ran: state.calls });
  };
}

// Every combination the triage reads.
function scenes(conditions, helper) {
  const out = [];
  for (const key of ["Escape", "Enter"]) {
    for (const shift of [false, true]) {
      for (const draft of ["", " \n", "a draft"]) {
        for (const popup of helper ? [false, true] : [false]) {
          for (const busy of [false, true]) {
            for (let mask = 0; mask < 1 << conditions.length; mask++) {
              const pending = conditions.filter((_, i) => mask & (1 << i));
              out.push({ key, shift, draft, popup, busy, pending });
            }
          }
        }
      }
    }
  }
  return out;
}

// The one case the edit changes: a bare Escape while a turn runs, nothing
// else claiming the key, and a draft in the box.
const gated = (s) =>
  s.key === "Escape" &&
  !s.shift &&
  !s.popup &&
  s.pending.length === 0 &&
  s.busy &&
  s.draft.trim() !== "";

function evaluate(own) {
  console.log("\nchat Escape (what the patched triage decides)");
  const helper = own.symbols.dismissals !== undefined;
  const dismissals = dismissalsOf(own.symbols);
  const stock = runner(own.original, own.symbols);
  const patched = runner(own.patched, own.symbols);
  const all = scenes(
    dismissals.map(([condition]) => condition),
    helper,
  );
  const aborts = JSON.stringify({
    returned: helper ? true : undefined,
    prevented: true,
    stopped: true,
    ran: ["abort"],
  });
  const describe = (s) => JSON.stringify(s);

  // Whether `expect` holds of every scene `which` selects, and of at least
  // one, with the first scene it fails on.
  const row = (label, which, expect) => {
    const picked = all.filter(which);
    const failed = picked.find((s) => !expect(stock(s), patched(s), s));
    check(
      picked.length > 0 && failed === undefined,
      label,
      failed
        ? `${describe(failed)}: stock ${stock(failed)}, patched ${patched(failed)}`
        : "no scene of this kind",
    );
  };
  const quiet = (s) => !s.popup && s.pending.length === 0;

  row(
    "bare Escape while busy with a draft in the box: aborts -> passes the key on",
    gated,
    (before, after, s) =>
      before === aborts && after === stock({ ...s, busy: false }),
  );
  row(
    "the same with an empty or blank box: aborts in both",
    (s) =>
      s.key === "Escape" &&
      !s.shift &&
      quiet(s) &&
      s.busy &&
      s.draft.trim() === "",
    (before, after) => before === aborts && after === before,
  );
  row(
    "Shift+Escape while busy with a draft: aborts in both",
    (s) =>
      s.key === "Escape" &&
      s.shift &&
      quiet(s) &&
      s.busy &&
      s.draft.trim() !== "",
    (before, after) => before === aborts && after === before,
  );
  if (!helper) {
    console.log(
      "  n/a   this build's Escape is the abort statement from before 7.6.0, with no popup or dismissal ahead of it",
    );
  } else {
    row(
      "with the popup open, Escape is left to the popup in both",
      (s) => s.key === "Escape" && s.popup,
      (before, after) =>
        after === before &&
        before ===
          JSON.stringify({
            returned: true,
            prevented: false,
            stopped: false,
            ran: [],
          }),
    );
    dismissals.forEach(([condition, action], i) => {
      const earlier = dismissals.slice(0, i).map(([c]) => c);
      row(
        `with ${condition}() pending, Escape runs ${action}() in both, whatever the box holds`,
        (s) =>
          s.key === "Escape" &&
          !s.popup &&
          s.pending.includes(condition) &&
          !s.pending.some((c) => earlier.includes(c)),
        (before, after) =>
          after === before && JSON.parse(before).ran.join() === action,
      );
    });
  }
  row(
    "not busy with nothing pending: Escape passes on in both",
    (s) => s.key === "Escape" && quiet(s) && !s.busy,
    (before, after) => after === before && JSON.parse(before).ran.length === 0,
  );
  row(
    "a key other than Escape passes through both untouched",
    (s) => s.key !== "Escape",
    (before, after) =>
      after === before &&
      !JSON.parse(before).prevented &&
      JSON.parse(before).ran.length === 0,
  );
  row(
    `and across all ${all.length} combinations, that case is the only difference`,
    () => true,
    (before, after, s) => (gated(s) ? after !== before : after === before),
  );
}

function capture(rule, js, own, admissibility) {
  console.log("\nchat Escape (what the rule reads past, and what it refuses)");
  const s = own.symbols;
  if (s.dismissals === undefined) {
    console.log(
      "  n/a   this build's Escape is the abort statement from before 7.6.0, with no dismissals to read past",
    );
    return;
  }
  const head = `${s.event}.key!=="Escape"?!1:${s.popup}()?!0:`;
  const tail = `${s.store}.abort(),!0)`;
  const ownTail = `${s.dismissals}${tail}`;
  // This build's helper, Kilo's or patched, with other dismissals ahead of
  // the abort, as anchor text and as a bundle.
  const reshaped = (text, { tests, chain }) =>
    head +
    tests +
    text.slice(
      head.length + s.nothingPending.length,
      text.length - ownTail.length,
    ) +
    chain +
    tail;
  const bundleWith = (spans) =>
    replaceLiteral(js, own.original, reshaped(own.original, spans));
  const derived = (spans) => rule.derive(bundleWith(spans));
  const outcome = (r) =>
    JSON.stringify(r.error ?? r.matches ?? "it derived a site");
  const derivesAs = (spans) => {
    const r = derived(spans);
    return (
      r.original === reshaped(own.original, spans) &&
      r.patched === reshaped(own.patched, spans)
    );
  };
  const count = (n) =>
    ["no dismissal", "one dismissal", "two dismissals"][n] ?? `${n} dismissals`;

  const mine = dismissalsOf(s);
  const laidOut = [own.original, own.patched].every(
    (text) =>
      text.startsWith(head + s.nothingPending) && text.endsWith(ownTail),
  );
  if (!laidOut) {
    check(
      false,
      "the helper carries its dismissals where the shape reads them",
    );
    return;
  }

  // The other generation: 7.8.43 removed the ghost text, the first of the two
  // dismissals 7.6.0 through 7.8.40 run, so a build with two loses its first
  // and a build with one gains one there.
  const other =
    mine.length >= 2
      ? mine.slice(1)
      : [["_kbpG.text", "_kbpG.dismiss"], ...mine];
  const otherSpans = stretches(other);
  const flipped = derived(otherSpans);
  check(
    flipped.original === reshaped(own.original, otherSpans),
    `a helper with ${count(other.length)} ahead of the abort, where this build has ${count(mine.length)}, derives too`,
    outcome(flipped),
  );
  check(
    flipped.patched === reshaped(own.patched, otherSpans),
    "with the same edit, and those dismissals written back verbatim",
  );
  const admission = admissibility(rule, bundleWith(otherSpans));
  check(
    "edit" in admission,
    "and apply would derive that form unreviewed",
    admission.refused,
  );
  check(
    derivesAs(stretches([])),
    "so does a helper with no dismissal ahead of the abort",
    outcome(derived(stretches([]))),
  );
  const more = [...mine, ["_kbpD", "_kbpE"]];
  check(
    derivesAs(stretches(more)),
    "and one with a dismissal more, tested and run by plain functions",
    outcome(derived(stretches(more))),
  );
  const reordered = stretches(more, [...more].reverse());
  check(
    derivesAs(reordered),
    "a bail-out test that names the same conditions in another order derives",
    outcome(derived(reordered)),
  );

  const unguarded = derived({
    tests: stretches(mine).tests,
    chain: stretches(more).chain,
  });
  check(
    unguarded.original === undefined &&
      /different conditions/.test(unguarded.error ?? ""),
    "a dismissal the bail-out test does not rule out is reported, not derived",
    outcome(unguarded),
  );
  const unmatched = derived({
    tests: stretches(more).tests,
    chain: stretches(mine).chain,
  });
  check(
    unmatched.original === undefined &&
      /different conditions/.test(unmatched.error ?? ""),
    "so is a condition the test rules out with no dismissal behind it",
    outcome(unmatched),
  );
  const argued = derived({
    tests: `${stretches(mine).tests}!_kbpD(1)&&`,
    chain: `${stretches(mine).chain}_kbpD(1)?_kbpE():`,
  });
  check(
    argued.matches === 0,
    "a dismissal that passes an argument is not read as one",
    outcome(argued),
  );
}

module.exports = {
  needs: [],
  run({ test, pristine }) {
    const rule = RULES.find((r) => r.key === "chat-escape");
    const js = pristine["webview.js"];
    const own = rule.derive(js);
    if (own.original === undefined) {
      console.log("\nchat Escape");
      check(false, "chat-escape derives a site to run", JSON.stringify(own));
      return;
    }
    // A helper this runner cannot bind is a failed row, not a stopped run.
    try {
      evaluate(own);
    } catch (err) {
      check(false, `the chat Escape triage could not be run: ${err.message}`);
    }
    capture(rule, js, own, test.admissibility);
  },
};
