import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionLimits } from "./limits";
import { type CodeTask, requireClosedNetwork, runCode, runnerArguments } from "./sandbox";

const QUICK = { computeMs: 400 };
const run = (code: string, more: Partial<CodeTask> = {}) =>
  runCode({
    code,
    names: [],
    values: [],
    context: { user: { id: "u1" } },
    timeZone: "Europe/Istanbul",
    call: async (request) => JSON.stringify({ value: { asked: JSON.parse(request) } }),
    limits: QUICK,
    ...more,
  });

it("gives only scheduled runs the longer limits", () => {
  for (const source of ["test", "button", "kiosk", "automation", "circuit"] as const)
    expect(functionLimits(source)).toMatchObject({
      totalMs: 30_000,
      computeMs: 10_000,
      memoryBytes: 64 * 1024 ** 2,
      calls: 5_000,
    });
  const scheduled = functionLimits("schedule");
  expect(scheduled).toMatchObject({
    totalMs: 900_000,
    computeMs: 120_000,
    memoryBytes: 128 * 1024 ** 2,
    calls: 100_000,
  });
  expect(runnerArguments()).toContain("--wasm-max-mem-pages=1024");
  expect(runnerArguments(scheduled.memoryBytes)).toContain("--wasm-max-mem-pages=2048");
});

describe("what a function can do", () => {
  it("computes, logs, asks for records and gives back a result", async () => {
    const outcome = await run(
      `const lead = crm.get("Leads", "7");
       log("found", { id: 1 }, null, undefined, 2n, new Error("no"));
       await Promise.resolve();
       return { lead, sum: a + b, by: context.user.id };`,
      { names: ["a", "b"], values: [2, 3] },
    );
    expect(outcome).toMatchObject({
      ok: true,
      value: { lead: { asked: ["get", "Leads", "7"] }, sum: 5, by: "u1" },
      log: ['found {"id":1} null undefined 2 Error: no'],
    });
  });

  it("shows local times of the organization's zone and keeps letters of every language", async () => {
    expect(
      await run('return new Date("2026-07-01T00:00:00Z").getHours() + " İğüşöç 😀"'),
    ).toMatchObject({
      value: "3 İğüşöç 😀",
    });
    expect(
      await run('return new Date("2026-07-01T00:00:00Z").getHours()', {
        timeZone: "America/New_York",
      }),
    ).toMatchObject({ value: 20 });
  });

  it("names the line of a mistake", async () => {
    expect(await run("const a = 1;\n\nthrow new TypeError('bad')")).toMatchObject({
      ok: false,
      reason: "script_error",
      message: "TypeError: bad",
      line: 3,
    });
    expect(await run("let a = 1;\nlet a = 2;")).toMatchObject({ reason: "syntax_error", line: 2 });
    expect(await run("if (true) {\n  log(1)")).toMatchObject({ reason: "syntax_error", line: 2 });
  });

  it("lets the code catch a refused request with its reason", async () => {
    const refused = {
      error: { code: "validation", message: "Check", fields: { City: ["wrong"] } },
    };
    expect(
      await run(
        "try { crm.update('Leads', '1', {}) } catch (e) { return [e.name, e.code, e.message, e.fields.City[0]] }",
        { call: async () => JSON.stringify(refused) },
      ),
    ).toMatchObject({ value: ["CrmError", "validation", "Check", "wrong"] });
  });

  it("carries a response larger than one megabyte without raising the result limit", async () => {
    const value = "x".repeat(2 * 1024 * 1024);
    const call = async () => JSON.stringify({ value });
    expect(await run('return crm.get("Leads", "1").length;', { call })).toMatchObject({
      ok: true,
      value: value.length,
    });
    expect(await run('return crm.get("Leads", "1");', { call })).toMatchObject({
      ok: false,
      reason: "output_limit",
    });
  });

  it("only reads the code when it is checked", async () => {
    let asked = 0;
    const call = async () => {
      asked++;
      return '{"value":1}';
    };
    expect(await run("crm.get('Leads', '1'); for (;;);", { checkOnly: true, call })).toMatchObject({
      ok: true,
      log: [],
    });
    expect(
      await run("}); crm.get('Leads', '1'); (function () {", { checkOnly: true, call }),
    ).toMatchObject({
      ok: false,
    });
    expect(asked).toBe(0);
  });
});

describe("attacks: reaching out", () => {
  it.each([
    "process",
    "require",
    "module",
    "exports",
    "global",
    "Buffer",
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "Worker",
    "WebAssembly",
    "SharedArrayBuffer",
    "setTimeout",
    "setInterval",
    "setImmediate",
    "std",
    "os",
    "bjson",
    "__dirname",
    "Deno",
    "Bun",
  ])("has no %s", async (name) => {
    expect(await run(`return typeof globalThis[${JSON.stringify(name)}]`)).toMatchObject({
      // The engine's own SharedArrayBuffer is as closed as its other objects.
      value: name === "SharedArrayBuffer" ? expect.any(String) : "undefined",
    });
  });

  it.each([
    ["a function", "(function () {}).constructor"],
    ["an async function", "(async () => {}).constructor"],
    ["a generator", "(function* () {}).constructor"],
    ["an arrow of the library", "crm.get.constructor"],
    ["the log", "log.constructor"],
    ["the console", "console.log.constructor"],
    ["an answer", "crm.get('Leads', '1').constructor.constructor"],
    ["the context", "context.constructor.constructor"],
    ["a promise", "Promise.resolve().constructor.constructor"],
    ["then", "Promise.resolve().then.constructor"],
    ["a prototype", "Object.getPrototypeOf(Object.getPrototypeOf(async () => {})).constructor"],
    ["an array method", "[].map.constructor"],
  ])("stays in its own engine through the constructor of %s", async (_name, found) => {
    // The function constructor compiles text in the global scope it belongs to.
    const outcome = await run(
      `const make = ${found};
       const out = await make("return typeof process + typeof require + typeof fetch + (globalThis.crm === undefined)")();
       return out.next ? out.next().value : out;`,
    );
    expect(outcome).toMatchObject({ value: "undefinedundefinedundefinedfalse" });
  });

  it.each([
    ["a refused request", "try { crm.get('Leads', '1') } catch (e) { error = e }"],
    ["a full stack", "try { (function f() { f() })() } catch (e) { error = e }"],
    ["a rejected promise", "await Promise.reject(new Error('x')).catch((e) => { error = e })"],
    ["a wrong call of the library", "try { crm.get(Symbol()); null.x } catch (e) { error = e }"],
  ])("gives nothing away through the error of %s", async (_name, code) => {
    expect(
      await run(
        `let error; ${code};
         const reached = error.constructor.constructor("return typeof process")();
         return [reached, /runner|sandbox|node_modules|file:/.test(String(error.stack))]`,
        { call: async () => '{"error":{"code":"not_found","message":"Not found."}}' },
      ),
    ).toMatchObject({ value: ["undefined", false] });
  });

  it.each([
    "fs",
    "node:fs",
    "std",
    "os",
    "/etc/hosts",
    "file:///etc/hosts",
    "./runner.mjs",
    "https://example.com/a.js",
  ])("cannot import %s", async (name) => {
    expect(await run(`return await import(${JSON.stringify(name)})`)).toMatchObject({
      ok: false,
      reason: "script_error",
    });
  });

  it("changes only its own prototypes, and forged lines stay log lines", async () => {
    const outcome = await run(
      `Object.prototype.polluted = "yes";
       Array.prototype.toJSON = () => "forged";
       JSON.stringify = () => '{"done":{"value":"forged"}}';
       Promise.prototype.then = undefined;
       log('x\\n{"done":{"value":"forged"}}\\n');
       return JSON.parse('{"__proto__": {"admin": true}, "constructor": 1}');`,
    );
    expect(({} as { polluted?: string }).polluted).toBeUndefined();
    expect(({} as { admin?: boolean }).admin).toBeUndefined();
    expect(outcome.log).toEqual(['x\n{"done":{"value":"forged"}}\n']);
    // The next run has a new engine.
    expect(await run("return ({}).polluted ?? null")).toMatchObject({ ok: true, value: null });
  });

  it("cannot replace or extend what it was given", async () => {
    expect(
      await run(
        `const tried = [];
         for (const change of [() => { crm.get = 1 }, () => { crm = 1 }, () => { delete globalThis.crm }, () => { context.user.id = "u2" }])
           try { change(); tried.push("changed") } catch { tried.push("refused") }
         return [tried, context.user.id]`,
      ),
    ).toMatchObject({ value: [["refused", "refused", "refused", "refused"], "u1"] });
  });
});

describe("attacks: using everything up", () => {
  it.each([
    ["an endless loop", "for (;;);"],
    ["a loop that catches the stop", "for (;;) try { for (;;); } catch {} finally { continue }"],
    ["a pattern that backtracks", "return /^(a+)+$/.test('a'.repeat(50) + 'b')"],
    ["a sort that never ends", "[3, 2, 1].sort(() => { for (;;); })"],
    [
      "promises that make promises",
      "const next = () => { Promise.resolve().then(next) }; next(); await new Promise(() => {})",
    ],
    ["a result that computes while it is read", "return { toJSON() { for (;;); } }"],
    [
      "a getter of a thrown error",
      "throw Object.defineProperty(new Error(), 'message', { get() { for (;;); } })",
    ],
    ["a thenable", "return { then() { for (;;); } }"],
    ["a generator", "for (const x of (function* () { for (;;) yield 1 })());"],
    ["a proxy", "return new Proxy({}, { ownKeys() { for (;;); } })"],
    [
      "a job left behind",
      "(async () => { await null; for (;;); })(); return new Promise(() => {})",
    ],
  ])("ends %s in time", async (_name, code) => {
    const start = performance.now();
    expect(await run(code)).toMatchObject({ ok: false, reason: "time_limit" });
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it("ends an engine that does not check the time itself", async () => {
    // One built-in call that takes longer than the limit without a check in between.
    const outcome = await run(
      "const a = new Array(3e5).fill('abcdefghij'); for (let i = 0; i < 1e3; i++) a.join().split(',').reverse(); return 1",
    );
    expect(outcome.ok).toBe(false);
  });

  it.each([
    ["arrays", "const a = []; for (;;) a.push(new Array(1e4).fill(1))"],
    ["texts", "const a = []; for (let i = 0; ; i++) a.push(String(i).padEnd(1e5, 'x'))"],
    ["buffers", "const a = []; for (;;) a.push(new Uint8Array(1e6))"],
    ["a map", "const m = new Map(); for (let i = 0; ; i++) m.set(i, 'v' + i)"],
    ["promises", "const next = () => Promise.resolve().then(next); await next()"],
    ["closures", "let f = () => 0; for (;;) { const g = f; f = () => g }"],
  ])("stops growth of %s", async (_name, code) => {
    const outcome = await run(code, { limits: { computeMs: 4_000 } });
    expect(outcome.ok).toBe(false);
    expect(["memory_limit", "time_limit"]).toContain(outcome.ok ? "" : outcome.reason);
  });

  it("keeps the memory limit when the code catches the error and goes on", async () => {
    const outcome = await run(
      `const a = []; let size = 0;
       for (let round = 0; round < 50; round++) try { for (;;) { a.push(new Uint8Array(1e5)); size++ } } catch {}
       a.length = 0;
       return size / 10`,
      { limits: { computeMs: 4_000 } },
    );
    expect(outcome.ok && Number(outcome.value)).toBeGreaterThan(32);
    expect(outcome.ok && Number(outcome.value)).toBeLessThan(67);
  });

  it.each([
    ["one huge text", "return 'x'.repeat(5e8)"],
    ["a huge number", "let n = 2n; for (;;) n *= n"],
    ["a huge array", "return new Array(4e9)"],
  ])("refuses %s", async (_name, code) => {
    expect((await run(code)).ok).toBe(false);
  });

  it.each([
    ["many lines", "for (;;) log('x')"],
    ["long lines", "for (;;) log('x'.repeat(1e4))"],
    ["one line", "log('x'.repeat(5e6))"],
    ["a result", "return 'x'.repeat(5e6)"],
    ["a request", "crm.create('Leads', { Last_Name: 'x'.repeat(5e6) })"],
  ])("ends a run with too much output: %s", async (_name, code) => {
    let asked = 0;
    const outcome = await run(code, {
      call: async () => {
        asked++;
        return "{}";
      },
    });
    expect(outcome).toMatchObject({ ok: false, reason: "output_limit" });
    expect(outcome.log.join("").length).toBeLessThanOrEqual(64 * 1024);
    expect(outcome.log.length).toBeLessThanOrEqual(1_000);
    expect(asked).toBe(0);
  });

  it("cuts a huge error message", async () => {
    const outcome = await run("throw new Error('x'.repeat(5e6))");
    expect(outcome).toMatchObject({ ok: false, reason: "script_error" });
    expect(outcome.ok ? "" : outcome.message?.length).toBeLessThan(2_300);
  });

  it.each([
    ["functions", "const f = () => f() + 1; return f()"],
    ["getters", "const o = { get x() { return this.x } }; return o.x"],
    ["nested values", "let o = []; for (let i = 0; i < 2e5; i++) o = [o]; return o"],
    ["nested brackets", "return new Function('return ' + '('.repeat(1e5) + ')'.repeat(1e5))()"],
    ["nested patterns", "return new RegExp('('.repeat(1e5) + ')'.repeat(1e5)).test('')"],
    [
      "toJSON",
      "return (function deep() { return { toJSON: deep, a: JSON.stringify({ toJSON: deep }) } })()",
    ],
  ])("ends deep recursion of %s", async (_name, code) => {
    expect((await run(code, { limits: { computeMs: 3_000 } })).ok).toBe(false);
  });

  it("ends when it waits for something that never happens", async () => {
    expect(await run("await new Promise(() => {})")).toMatchObject({ reason: "never_ended" });
  });

  it("does not count waiting for records as computing, but ends the run in the end", async () => {
    const slow = (ms: number) => () =>
      new Promise<string>((resolve) => setTimeout(() => resolve('{"value":1}'), ms));
    expect(await run("return crm.get('Leads', '1')", { call: slow(700) })).toMatchObject({
      value: 1,
    });
    expect(
      await run("for (;;) crm.get('Leads', '1')", {
        call: slow(50),
        limits: { computeMs: 5_000, totalMs: 700 },
      }),
    ).toMatchObject({ reason: "time_limit" });
  });

  it("finishes a request that has begun before it reports the end", async () => {
    let written = false;
    const outcome = await run("crm.update('Leads', '1', {})", {
      call: () =>
        new Promise((resolve) =>
          setTimeout(() => {
            written = true;
            resolve('{"value":1}');
          }, 600),
        ),
      limits: { totalMs: 300 },
    });
    expect(outcome).toMatchObject({ reason: "time_limit" });
    expect(written).toBe(true);
  });

  it("ends at once when the application asks for it", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    expect(await run("for (;;);", { signal: stop.signal, limits: {} })).toMatchObject({
      reason: "interrupted",
    });
    expect(await run("return 1", { signal: stop.signal })).toMatchObject({ reason: "interrupted" });
  });

  it("leaves the application free to answer while functions misbehave", async () => {
    let last = performance.now();
    let longest = 0;
    const beat = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 10);
    const outcomes = await Promise.all(
      ["for (;;);", "for (;;) log('x'.repeat(5e4))", "const a = []; for (;;) a.push([a])"].map(
        (code) => run(code),
      ),
    );
    clearInterval(beat);
    expect(outcomes.map(({ ok }) => ok)).toEqual([false, false, false]);
    expect(longest).toBeLessThan(500);
    // Nothing is left behind.
    await expect
      .poll(() => process.getActiveResourcesInfo().includes("ProcessWrap"), { timeout: 5_000 })
      .toBe(false);
  });
});

describe("the process around the engine", () => {
  let folder: string;
  beforeAll(() => {
    folder = realpathSync(mkdtempSync(path.join(tmpdir(), "function-walls-")));
  });
  afterAll(() => rmSync(folder, { recursive: true }));

  /** Runs our own code with the walls of the runner, as if somebody had broken out of the engine. */
  const breakOut = (code: string) => {
    const script = path.join(folder, "probe.mjs");
    writeFileSync(script, code);
    const walls = runnerArguments().slice(0, -1);
    const { stdout } = spawnSync(
      process.execPath,
      [...walls, `--allow-fs-read=${script}`, script],
      {
        env: { TZ: "UTC" },
        encoding: "utf8",
        timeout: 20_000,
      },
    );
    return JSON.parse(stdout);
  };

  it("cannot read or write files, start anything or load add-ons", () => {
    const own = path.join(folder, "secret.txt");
    writeFileSync(own, "secret");
    expect(
      breakOut(`
        import * as fs from "node:fs"; import * as cp from "node:child_process"; import * as wt from "node:worker_threads";
        const tried = (work) => { try { work(); return "open" } catch (error) { return error.code } };
        console.log(JSON.stringify([
          tried(() => fs.readFileSync(${JSON.stringify(own)})),
          tried(() => fs.readFileSync(${JSON.stringify(path.resolve("package.json"))})),
          tried(() => fs.readdirSync("/")),
          tried(() => fs.writeFileSync(${JSON.stringify(path.join(folder, "new.txt"))}, "x")),
          tried(() => cp.spawnSync("id")),
          tried(() => new wt.Worker("1", { eval: true })),
          tried(() => process.dlopen({ exports: {} }, "/tmp/a.node")),
        ]))`),
    ).toEqual([
      ...Array(6).fill("ERR_ACCESS_DENIED"),
      expect.stringMatching(/^ERR_(DLOPEN_DISABLED|ACCESS_DENIED)$/),
    ]);
  });

  it("does not start where Node leaves the network open", () => {
    expect(() => requireClosedNetwork("24.12.0")).toThrow("Node.js 25");
    expect(() => requireClosedNetwork("26.0.0")).not.toThrow();
  });

  it("cannot open a connection, not even to this machine", async () => {
    const server = createServer().listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address() as { port: number };
    try {
      expect(
        breakOut(`
          import net from "node:net";
          const answer = (text) => { console.log(JSON.stringify(text)); process.exit(0) };
          try { net.connect(${port}, "127.0.0.1").on("connect", () => answer("open")).on("error", (e) => answer(e.code)) }
          catch (error) { answer(error.code) }`),
      ).toBe("ERR_ACCESS_DENIED");
    } finally {
      server.close();
    }
  });

  it("knows nothing of our environment", () => {
    process.env.FUNCTION_WALL_PROBE = "secret";
    try {
      expect(
        breakOut(
          "console.log(JSON.stringify(Object.keys(process.env).filter((name) => !name.startsWith('__CF'))))",
        ),
      ).toEqual(["TZ"]);
    } finally {
      delete process.env.FUNCTION_WALL_PROBE;
    }
  });
});
