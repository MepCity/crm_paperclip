import { ARGUMENTS_SOURCE } from "./arguments-source";

/**
 * What runs around a client script, inside a worker of a frame without an origin (ADR 0034). It is
 * a text, not a module: the frame has no address it could load one from. The page does not trust a
 * word of it; `frame.ts` checks every message again.
 */
export const WORKER_SOURCE = String.raw`(() => {
  "use strict";
  const own = self;
  const { parse, stringify } = JSON;
  const { freeze, create, entries, getPrototypeOf, defineProperty } = Object;
  const AsyncFunction = (async () => {}).constructor;
  const Failure = Error;
  // Names of the language itself. Everything else the browser offers is taken away.
  const LANGUAGE = new Set(("Object Function Array Number parseFloat parseInt Infinity NaN undefined " +
    "Boolean String Symbol Date Promise RegExp Error AggregateError EvalError RangeError " +
    "ReferenceError SyntaxError TypeError URIError SuppressedError globalThis JSON Math Intl " +
    "ArrayBuffer DataView Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array " +
    "Uint32Array Float16Array Float32Array Float64Array BigInt64Array BigUint64Array BigInt Map Set " +
    "WeakMap WeakSet WeakRef FinalizationRegistry Iterator DisposableStack AsyncDisposableStack Proxy " +
    "Reflect decodeURI decodeURIComponent encodeURI encodeURIComponent escape unescape eval isFinite " +
    "isNaN atob btoa self").split(" "));
  const strip = () => {
    for (let level = own; level && level !== Object.prototype; level = getPrototypeOf(level))
      for (const name of Reflect.ownKeys(level)) {
        if (typeof name === "symbol" || LANGUAGE.has(name)) continue;
        try { delete level[name]; } catch {}
        if (name in level)
          try { defineProperty(level, name, { value: undefined, writable: false }); } catch {}
      }
  };

  ${ARGUMENTS_SOURCE}

  const start = (task, port) => {
    const send = port.postMessage.bind(port);
    const post = (message) => send(stringify(message));
    const { limits, texts } = task;
    const copy = (value) => value === undefined ? null : parse(stringify(value) ?? "null");
    const wrong = () => {
      const failure = new Failure(texts.wrong);
      failure.name = "CrmError";
      failure.code = "invalid_request";
      return failure;
    };
    /** Goes on only with an argument of the documented form. */
    const must = (isRight) => { if (!isRight) throw wrong(); };
    const isText = (value) => typeof value === "string" && value.length <= limits.textLength;
    const line = (error) => {
      const at = /script\.js:(\d+)/.exec(String(error && error.stack));
      // Two lines of the engine and one of ours stand above the code.
      return at && Number(at[1]) > 3 ? Number(at[1]) - 3 : null;
    };
    const describe = (error) => {
      try {
        const own = error instanceof Failure;
        const named = own && error.name !== "Error" && error.name !== "CrmError";
        return {
          message: String(own ? (named ? error.name + ": " : "") + error.message : error)
            .slice(0, limits.textLength),
          line: line(error),
        };
      } catch { return { message: "", line: null }; }
    };
    const text = (value) => {
      if (typeof value === "string") return value;
      if (value instanceof Failure) return value.name + ": " + value.message;
      try { return stringify(value) ?? String(value); } catch { return String(value); }
    };

    let strays = 0;
    own.addEventListener("unhandledrejection", (event) => {
      event.preventDefault();
      if (++strays <= 5) post({ type: "stray", ...describe(event.reason) });
    });
    own.addEventListener("error", (event) => event.preventDefault());

    let main = null;
    let active = null;
    const waiting = new Map();

    const begin = ({ run, page: seen, event: detail }) => {
      const state = { run, changes: [], log: [], total: 0, calls: 0, questions: 0, stop: null };
      active = state;
      const alive = () => { if (active !== state) throw new Failure(texts.over); };
      const flush = () => {
        if (!state.changes.length && !state.log.length) return;
        post({ type: "changes", run, changes: state.changes, log: state.log });
        state.changes = [];
        state.log = [];
      };
      const push = (change) => {
        alive();
        if (++state.total > limits.changes) throw new Failure(texts.changes);
        state.changes.push(change);
      };
      const ask = (type, body) => new Promise((resolve, reject) => {
        alive();
        flush();
        const id = waiting.size + "-" + state.calls + "-" + state.questions;
        waiting.set(id, { resolve, reject });
        post({ type, run, id, ...body });
      });
      const call = async (...request) => {
        let isRight = request.length > 0;
        // One that names itself has no end.
        try { isRight &&= isData(request); } catch { isRight = false; }
        must(isRight);
        if (++state.calls > limits.calls) throw new Failure(texts.calls);
        return ask("call", { request: copy(request) });
      };
      const can = new Set(seen.can);
      const fields = create(null);
      for (const [name, field] of entries(seen.fields)) fields[name] = { ...field };
      const made = create(null);
      const field = (name) => {
        const held = fields[name];
        if (!held) return null;
        const act = (kind, value) => {
          alive();
          if (!can.has(kind)) throw new Failure(texts.notHere);
          push([kind, name, value]);
          return made[name];
        };
        return made[name] ??= freeze({
          name,
          label: held.label,
          type: held.type,
          required: held.required,
          readOnly: held.readOnly,
          options: held.options ? freeze(copy(held.options)) : null,
          get value() { return copy(held.value); },
          set(value) {
            must(isData(value));
            if (held.readOnly) throw new Failure(texts.readOnly.replace("{field}", held.label));
            const next = copy(value);
            const same = act("set", next);
            held.value = next;
            return same;
          },
          hide: () => act("hide", true),
          show: () => act("hide", false),
          require: (on = true) => { must(typeof on === "boolean"); return act("require", on); },
          lock: (on = true) => { must(typeof on === "boolean"); return act("lock", on); },
          error: (message) => {
            must(message === null || isText(message));
            return act("error", message || null);
          },
        });
      };
      const page = freeze({
        ...freeze(copy(seen.info)),
        get values() {
          const all = {};
          for (const name in fields) all[name] = copy(fields[name].value);
          return all;
        },
        fields: freeze(Object.keys(fields)),
        field,
        message: (value, tone = "info") => {
          must(isText(value) && TONES.includes(tone));
          push(["message", tone, value]);
        },
        // An error would let the save go on, so a wrong reason stops it as well.
        stop: (reason = "") => { alive(); state.stop = isText(reason) ? reason : texts.wrong; },
        confirm: async (question) => {
          must(isText(question));
          if (++state.questions > limits.questions) throw new Failure(texts.questions);
          return ask("ask", { text: question });
        },
      });
      const log = (...values) => {
        if (state.log.length < 200)
          state.log.push(values.map(text).join(" ").slice(0, limits.textLength));
      };
      const crm = freeze({
        get: (...given) => call("get", ...given),
        search: (...given) => call("search", ...given, ...(given.length === 1 ? [{}] : [])),
        create: (...given) => call("create", ...given),
        // The page adds what the script started from; see the interface of a widget.
        update: (...given) => call(...(updateOf(given) ?? [])),
        request: (...given) => call("invokeUrl", ...given),
      });
      own.console = freeze({ log, info: log, warn: log, error: log, debug: log });
      const end = (outcome) => {
        flush();
        active = null;
        waiting.clear();
        post({ type: "done", run, stop: null, error: null, ...outcome });
      };
      main(page, crm, freeze(copy(detail)), log).then(
        (result) => end({ stop: state.stop ?? (result === false ? "" : null) }),
        (error) => end({ error: describe(error) }),
      );
    };

    port.onmessage = ({ data }) => {
      const message = parse(data);
      if (message.type === "event") return begin(message);
      const asked = waiting.get(message.id);
      if (!asked || !active || message.run !== active.run) return;
      waiting.delete(message.id);
      if (!message.error) return asked.resolve(message.value);
      const failure = new Failure(message.error.message);
      failure.name = "CrmError";
      failure.code = message.error.code;
      if (message.error.fields) failure.fields = message.error.fields;
      asked.reject(failure);
    };
    strip();
    try {
      for (const resource of task.resources) (0, eval)(resource);
      main = new AsyncFunction("page", "crm", "event", "log",
        '"use strict";\n' + task.code + "\n//# sourceURL=script.js");
      post({ type: "ready" });
    } catch (error) { post({ type: "bad", ...describe(error) }); }
  };
  own.onmessage = ({ data, ports }) => { own.onmessage = null; start(data, ports[0]); };
})();`;

/**
 * The frame has an opaque origin and a policy of its own; the worker made here inherits both. It
 * only starts the worker, so nothing a script does can hold up a thread it shares with the page.
 */
export const FRAME_SOURCE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:"><script>
onmessage = (event) => {
  if (event.source !== parent) return;
  onmessage = null;
  const { source, task } = event.data;
  new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })))
    .postMessage(task, [event.ports[0]]);
};
</script>`;
