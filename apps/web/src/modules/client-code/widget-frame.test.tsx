import { CLIENT_CODE_LIMITS, WIDGET_SANDBOX } from "@crm/core/client-code/model";
import { MAX_FIELD_API_NAME } from "@crm/core/records";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { callAsPerson, fetchWidgetFrame, fileAsPerson } = vi.hoisted(() => ({
  callAsPerson: vi.fn(),
  fetchWidgetFrame: vi.fn(),
  fileAsPerson: vi.fn(),
}));
vi.mock("./api", () => ({ callAsPerson, fetchWidgetFrame, fileAsPerson }));

import { WidgetFrame, widgetReader } from "./widget-frame";
import { WidgetMailContext } from "./widget-mail";
import { WIDGET_SDK } from "./widget-sdk";

afterEach(cleanup);

describe("what a widget sends", () => {
  it("is read only in the known shapes", () => {
    const read = widgetReader();
    const text = (message: unknown) => read(JSON.stringify(message));
    expect(text({ type: "resize", height: 200 })).toEqual({ type: "resize", height: 200 });
    for (const bad of [
      { type: "navigate", to: "/" },
      { type: "resize", height: "200" },
      { type: "resize", height: 200, more: 1 },
      { type: "call", id: "", request: [] },
      { type: "message", text: "x".repeat(CLIENT_CODE_LIMITS.textLength + 1), tone: "info" },
      null,
    ])
      expect(text(bad)).toBeNull();
    expect(read({ type: "resize", height: 200 })).toBeNull();
    expect(read("{")).toBeNull();
    expect(read(`"${"x".repeat(CLIENT_CODE_LIMITS.messageLength)}"`)).toBeNull();
  });

  it("is counted over ten seconds", () => {
    let now = 0;
    const read = widgetReader(() => now);
    const message = JSON.stringify({ type: "resize", height: 200 });
    for (let index = 0; index < CLIENT_CODE_LIMITS.messages; index++)
      expect(read(message)).not.toBeNull();
    expect(read(message)).toBeNull();
    now = 10_001;
    expect(read(message)).not.toBeNull();
  });
});

describe("a file a widget sends", () => {
  const upload = ["upload", "Leads", "Papers", { name: "a.pdf", type: "application/pdf" }];
  const text = (request: unknown[], id = "1") => JSON.stringify({ type: "file", id, request });

  it("comes beside the message that speaks of it, and nowhere else", () => {
    const read = widgetReader();
    const bytes = new ArrayBuffer(3);
    expect(read([text(upload), bytes])).toMatchObject({ request: upload, bytes });
    // One over the limit stays where it is; the page answers why.
    expect(read(text(upload))).toEqual({ type: "file", id: "1", request: upload });
    for (const bad of [
      [text(["get", "Leads", "5", "f"]), bytes],
      [JSON.stringify({ type: "resize", height: 200 }), bytes],
      [text(upload), "bytes"],
      [text(upload), bytes, bytes],
      [],
    ])
      expect(read(bad)).toBeNull();
  });

  it("is refused by the length of the list before anything in it is read", () => {
    const read = widgetReader();
    const list = [text(upload), new ArrayBuffer(3)];
    Object.defineProperty(list, 2, {
      get: () => {
        throw new Error("read");
      },
    });
    expect(read(list)).toBeNull();
    const endless = [text(upload)];
    endless.length = 2 ** 32 - 1;
    expect(read(endless)).toBeNull();
  });

  it("is weighed over ten seconds", () => {
    let now = 0;
    const read = widgetReader(() => now);
    const half = () => [text(upload), new ArrayBuffer(CLIENT_CODE_LIMITS.fileBytesAtOnce / 2)];
    expect(read(half())).not.toBeNull();
    expect(read(half())).not.toBeNull();
    expect(read([text(upload), new ArrayBuffer(1)])).toBeNull();
    now = 10_001;
    expect(read(half())).not.toBeNull();
  });
});

/** The interface a widget loads, and what the page would read of what it sends. */
function openSdk() {
  let connect: (event: object) => void = () => {};
  const page = {};
  const window = {} as { crm: Record<string, (...given: unknown[]) => Promise<unknown>> };
  new Function("addEventListener", "removeEventListener", "parent", "window", WIDGET_SDK)(
    (_type: string, listen: typeof connect) => {
      connect = listen;
    },
    () => {},
    page,
    window,
  );
  const { port1, port2 } = new MessageChannel();
  const read = widgetReader();
  const got: ReturnType<typeof read>[] = [];
  port1.onmessage = ({ data }) => got.push(read(data));
  connect({ source: page, data: "crm-widget", ports: [port2] });
  port1.postMessage(JSON.stringify({ type: "page", page: {} }));
  return { crm: window.crm, got, end: () => port1.close() };
}

describe("the interface of a widget", () => {
  const sdk = {} as ReturnType<typeof openSdk>;
  beforeEach(() => void Object.assign(sdk, openSdk()));
  afterEach(() => sdk.end());

  it("sends a record that the widget names, without saying what that record leaves out", async () => {
    const record = { id: "5", Papers: null, Company: "Example" };
    void sdk.crm.update?.("Leads", "5", { Papers: [], Note: "x" }, record);
    void sdk.crm.update?.("Leads", "5", { Note: "x" });
    void sdk.crm.update?.("Leads", "5", { Note: "x" }, null);
    await waitFor(() => expect(sdk.got).toHaveLength(3));
    expect(sdk.got).toEqual([
      expect.objectContaining({
        // Not what it leaves out, nor what is not written.
        request: ["update", "Leads", "5", { Papers: [], Note: "x" }, { seen: { Papers: null } }],
      }),
      expect.objectContaining({ request: ["update", "Leads", "5", { Note: "x" }] }),
      // It means to write over whatever is there.
      expect.objectContaining({ request: ["update", "Leads", "5", { Note: "x" }, { seen: null }] }),
    ]);
  });

  it("sends nothing that would end the channel for a wrong argument", async () => {
    const { crm, got } = sdk;
    void crm.getFile?.("Leads", undefined, "9");
    void crm.create?.("Leads", { Note: "x".repeat(CLIENT_CODE_LIMITS.messageLength) });
    void crm.resize?.(1e9);
    await waitFor(() => expect(got).toHaveLength(3));
    expect(got).not.toContain(null);
  });

  const file = new File(["one"], "a.txt", { type: "text/plain" });
  const record = { id: "5", Note: "a" };
  const values = { Note: "b" };
  const circle: Record<string, unknown> = {};
  circle.Own = circle;
  const list = Array(2);
  list[1] = "a";
  const long = "x".repeat(CLIENT_CODE_LIMITS.textLength + 1);
  class Own {
    Note = "b";
  }
  it.each<[string, ...unknown[]]>([
    ["get", "Leads", undefined],
    ["search", "Leads", undefined],
    ["search", "Leads", { where: [{ field: "Note", comparator: "equal", value: undefined }] }],
    ["create", "Leads", undefined],
    ["create", "Leads", { Note: undefined }],
    ["create", "Leads", { Count: Number.NaN }],
    ["create", "Leads", { Count: Number.POSITIVE_INFINITY }],
    ["create", "Leads", { Count: 1n }],
    ["create", "Leads", { Day: new Date("x") }],
    ["create", "Leads", { Note: () => "b" }],
    ["create", "Leads", { Papers: list }],
    ["create", "Leads", new Map([["Note", "b"]])],
    ["create", "Leads", new Own()],
    ["create", "Leads", circle],
    ["update", "Leads", "5", undefined],
    ["update", "Leads", "5", { Note: undefined }],
    // A record to compare with that is none, or another one.
    ["update", "Leads", "5", values, undefined],
    ["update", "Leads", "5", values, [record]],
    ["update", "Leads", "5", values, []],
    ["update", "Leads", "5", values, {}],
    ["update", "Leads", "5", values, { records: [record], more: false }],
    ["update", "Leads", "5", values, { ...record, id: "6" }],
    ["update", "Leads", "5", values, "a"],
    ["update", "Leads", "5", values, false],
    ["update", "Leads", "5", values, new Map([["Note", "a"]])],
    ["update", "Leads", "5", values, { id: "5", Note: undefined }],
    ["update", "Leads", "5", null, record],
    ["update", "Leads", "5", [], record],
    ["update", "Leads", "5", values, record, {}],
    ["attachFile", "Leads", "5", undefined],
    ["attachFile", "Leads", "5", new Blob(["one"])],
    ["attachFile", "Leads", undefined, file],
    ["attachFile", "Leads", "5", file, "a.txt"],
    ["uploadFile", "Leads", "Papers", "text"],
    ["getFile", "Leads", "5", undefined],
    ["composeEmail"],
    ["composeEmail", false],
    ["composeEmail", 42],
    ["composeEmail", null],
    ["composeEmail", []],
    ["composeEmail", "a@example.test"],
    ["composeEmail", {}, {}],
    ["composeEmail", { subject: "X", files: null }],
    ["composeEmail", { subject: "X", files: file }],
    ["composeEmail", { subject: "X", files: [new Blob(["one"])] }],
    ["composeEmail", { subject: "X", files: [undefined] }],
    ["composeEmail", { subject: undefined }],
    ["message", 5],
    ["message", undefined],
    ["message", new Error("a")],
    ["message", long],
    ["message", "a", "loud"],
    ["resize", undefined],
    ["resize", "100"],
    ["resize", -1],
    ["resize", Number.NaN],
    ["resize", Number.POSITIVE_INFINITY],
    ["close", 1],
    ["close", { type: "click" }],
  ])("has the page refuse %s with %o %o %o %o", async (name, ...given) => {
    void sdk.crm[name]?.(...given);
    await waitFor(() => expect(sdk.got).toHaveLength(1));
    // The page answers it with "invalid_request".
    expect(sdk.got[0]).toMatchObject({ request: [] });
    expect(sdk.got[0]).not.toHaveProperty("bytes");
  });

  it("passes on what the page refuses for its number of arguments", async () => {
    void sdk.crm.get?.("Leads");
    void sdk.crm.create?.("Leads", values, { trigger: [] });
    void sdk.crm.getFile?.("Leads", "5", "9", "8");
    await waitFor(() => expect(sdk.got).toHaveLength(3));
    expect(sdk.got.map((message) => message && "request" in message && message.request)).toEqual([
      ["get", "Leads"],
      ["create", "Leads", values, { trigger: [] }],
      ["get", "Leads", "5", "9", "8"],
    ]);
  });

  it("sends what is right as it is", async () => {
    void sdk.crm.search?.("Leads");
    void sdk.crm.create?.("Leads", { Day: new Date(0), Note: "", Papers: [], Count: 0 });
    void sdk.crm.message?.("Done");
    void sdk.crm.close?.();
    await waitFor(() => expect(sdk.got).toHaveLength(4));
    expect(sdk.got).toEqual([
      expect.objectContaining({ request: ["search", "Leads", {}] }),
      expect.objectContaining({
        request: [
          ...["create", "Leads"],
          { Day: "1970-01-01T00:00:00.000Z", Note: "", Papers: [], Count: 0 },
        ],
      }),
      { type: "message", text: "Done", tone: "info" },
      { type: "close", changed: false },
    ]);
  });

  it("has the page answer what no message can carry", async () => {
    const { crm, got } = sdk;
    let deep: unknown = "a";
    for (let level = 0; level < 100_000; level++) deep = [deep];
    void crm.create?.("Leads", { Note: "x".repeat(CLIENT_CODE_LIMITS.messageLength) });
    void crm.create?.("Leads", { Papers: deep });
    await waitFor(() => expect(got).toHaveLength(2));
    expect(got.map((message) => message && "request" in message && message.request)).toEqual([
      ...[[], []],
    ]);
  });
});

describe("a message of a widget", () => {
  const sdk = {} as ReturnType<typeof openSdk>;
  beforeEach(() => void Object.assign(sdk, openSdk()));
  afterEach(() => sdk.end());

  it("carries its files in one piece", async () => {
    const files = [
      new File(["one"], "a.txt", { type: "text/plain" }),
      new File(["tw"], "b.txt"),
      new File([], "c.txt"),
    ];
    void sdk.crm.composeEmail?.({ to: "a@example.test", subject: "S", text: "T", files });
    await waitFor(() => expect(sdk.got).toHaveLength(1));
    expect(sdk.got[0]).toMatchObject({
      type: "mail",
      request: [
        {
          ...{ to: "a@example.test", subject: "S", text: "T" },
          files: [
            { name: "a.txt", type: "text/plain", size: 3 },
            { name: "b.txt", type: "", size: 2 },
            { name: "c.txt", type: "", size: 0 },
          ],
        },
      ],
    });
    expect(new TextDecoder().decode(sdk.got[0]?.bytes)).toBe("onetw");
  });

  it("ends nothing when it is wrong or too heavy", async () => {
    const heavy = new File([new Uint8Array(CLIENT_CODE_LIMITS.fileBytes + 1)], "a.txt");
    void sdk.crm.composeEmail?.({ files: "a.txt" });
    void sdk.crm.composeEmail?.({ files: [{}] });
    void sdk.crm.composeEmail?.({ text: "x".repeat(CLIENT_CODE_LIMITS.messageLength) });
    void sdk.crm.composeEmail?.({ files: [heavy] });
    await waitFor(() => expect(sdk.got).toHaveLength(4));
    expect(sdk.got).not.toContain(null);
    expect(sdk.got.every((message) => !message?.bytes)).toBe(true);
  });
});

describe("the frame of a widget", () => {
  let port: MessagePort | undefined;
  let inside: HTMLIFrameElement;
  const received: { type?: string; id?: string }[] = [];
  const onClose = vi.fn();
  const readRecord = vi.fn(async () => "record");
  const openMail = vi.fn();
  const OpenRecord = () => useQuery({ queryKey: ["record"], queryFn: readRecord }).data;

  beforeEach(async () => {
    port = undefined;
    received.length = 0;
    vi.clearAllMocks();
    fetchWidgetFrame.mockResolvedValue({
      name: "Map",
      address: "/crm/v2.2/widget_files/key/index.html",
      sandbox: WIDGET_SANDBOX,
      internal: true,
    });
    callAsPerson.mockResolvedValue({ value: 7 });
    const post = vi.fn((_text: string, _origin: string, ports: MessagePort[]) => {
      port = ports[0];
      port?.addEventListener("message", ({ data }) =>
        received.push(JSON.parse(Array.isArray(data) ? data[0] : data)),
      );
      port?.start();
    });
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({
      postMessage: post,
    } as unknown as Window);
    // The test page does not load what stands in `srcdoc`.
    const pages = new WeakMap<HTMLIFrameElement, Document>();
    vi.spyOn(HTMLIFrameElement.prototype, "contentDocument", "get").mockImplementation(function (
      this: HTMLIFrameElement,
    ) {
      const page = pages.get(this) ?? new DOMParser().parseFromString(this.srcdoc, "text/html");
      pages.set(this, page);
      return page;
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WidgetMailContext.Provider value={openMail}>
          <WidgetFrame
            orgSlug="acme"
            widgetId="w1"
            language="en"
            place={{ kind: "button", module: "Leads", recordId: "5" }}
            onClose={onClose}
          />
        </WidgetMailContext.Provider>
        <OpenRecord />
      </QueryClientProvider>,
    );
    // The widget is one frame further in than the page around it.
    const frame = await screen.findByTitle<HTMLIFrameElement>("Map (widget)");
    if (!received.length) fireEvent.load(frame);
    await waitFor(() => expect(received).toHaveLength(1));
    inside = frame.contentDocument?.querySelector("iframe") as HTMLIFrameElement;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    port?.close();
  });
  const send = (message: object) => act(async () => port?.postMessage(JSON.stringify(message)));

  it("has no origin and learns where it stands", () => {
    expect(inside.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-downloads");
    expect(new URL(inside.src).pathname).toBe("/crm/v2.2/widget_files/key/index.html");
    expect(received[0]).toEqual({
      type: "page",
      page: { kind: "button", module: "Leads", recordId: "5", language: "en" },
    });
  });

  it("may only move within its own folder", () => {
    const policy = inside.ownerDocument.querySelector("meta")?.content;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toMatch(/frame-src http:\/\/[^ ;]+\/crm\/v2\.2\/widget_files\/key\/ blob:$/);
  });

  it("asks for records, shows messages as text and closes", async () => {
    await send({ type: "call", id: "1", request: ["get", "Leads", "5"] });
    await waitFor(() => expect(received[1]).toEqual({ id: "1", value: 7 }));
    expect(callAsPerson).toHaveBeenCalledWith("acme", { kind: "widget", id: "w1" }, [
      "get",
      "Leads",
      "5",
    ]);
    await send({ type: "message", text: "<img src=x>", tone: "danger" });
    expect(await screen.findByText("<img src=x>")).toBeTruthy();
    await send({ type: "close", changed: false });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("tells the server what the widget read of the fields it changes", async () => {
    const written = { Note: true };
    callAsPerson.mockResolvedValue({ value: { id: "5", Note: "a", Phone: "1" }, written });
    await send({ type: "call", id: "1", request: ["get", "Leads", "5"] });
    await waitFor(() => expect(received).toHaveLength(2));
    const values = { Note: "b", City: "c" };
    await send({ type: "call", id: "2", request: ["update", "Leads", "5", values] });
    await waitFor(() => expect(received).toHaveLength(3));
    await send({
      type: "call",
      id: "3",
      request: ["update", "Leads", "5", values, { seen: null }],
    });
    await waitFor(() => expect(received).toHaveLength(4));
    expect(callAsPerson.mock.calls.slice(1).map(([, , request]) => request[4])).toEqual([
      { seen: { Note: "a" } },
      { seen: null },
    ]);
    // Which rows changed is for the page only.
    expect(received[3]).toEqual({ id: "3", value: { id: "5", Note: "a", Phone: "1" } });
  });

  it("answers a call it cannot read and stays open", async () => {
    const file = { name: "a.pdf", type: "" };
    for (const [index, request] of [
      ["get", "Leads", null, "9"],
      ["get", "Leads", "5"],
      ["remove", "Leads", "5", "9"],
      ["attach", "Leads", "x".repeat(300), file],
      ["attach", "Leads", "5", { ...file, name: "x".repeat(256) }],
      [],
    ].entries())
      await send({ type: "file", id: String(index), request });
    await send({ type: "call", id: "6", request: [] });
    await waitFor(() => expect(received).toHaveLength(8));
    for (const answer of received.slice(1))
      expect(answer).toMatchObject({
        error: { code: "invalid_request", message: expect.stringContaining("cannot be read") },
      });
    expect(fileAsPerson).not.toHaveBeenCalled();
    expect(screen.getByTitle("Map (widget)")).toBeTruthy();
  });

  it("takes names as long as the system allows", async () => {
    fileAsPerson.mockResolvedValue([{ value: 1 }]);
    const name = "F".repeat(MAX_FIELD_API_NAME);
    const file = { name: "a.pdf", type: "" };
    await send({ type: "file", id: "1", request: ["upload", "Leads", name, file] });
    await send({ type: "file", id: "2", request: ["upload", "Leads", `${name}.${name}`, file] });
    await waitFor(() => expect(received).toHaveLength(3));
    expect(received.slice(1)).toEqual([
      { id: "1", value: 1 },
      { id: "2", value: 1 },
    ]);
  });

  it("answers in its own words when the server cannot be reached", async () => {
    callAsPerson.mockRejectedValueOnce(new Error("An unexpected response was received."));
    await send({ type: "call", id: "1", request: ["get", "Leads", "5"] });
    await waitFor(() => expect(received).toHaveLength(2));
    expect(received[1]).toEqual({
      id: "1",
      error: { code: "internal", message: "The request could not be done. Try again." },
    });
  });

  it("weighs what it reads at once, until it is answered", async () => {
    const answered: (() => void)[] = [];
    const fits: boolean[] = [];
    fileAsPerson.mockImplementation(async (...given: unknown[]) => {
      const weigh = given[5] as (bytes: number) => boolean;
      fits.push(weigh(CLIENT_CODE_LIMITS.fileBytesAtOnce / 2));
      await new Promise<void>((done) => answered.push(done));
      return [{ value: 1 }];
    });
    const request = ["get", "Leads", "5", "9"];
    for (const id of ["1", "2", "3"]) await send({ type: "file", id, request });
    await waitFor(() => expect(fits).toEqual([true, true, false]));
    for (const done of answered) done();
    await waitFor(() => expect(received).toHaveLength(4));
    await send({ type: "file", id: "4", request });
    await waitFor(() => expect(fits).toEqual([true, true, false, true]));
    answered.at(-1)?.();
  });

  it("passes the bytes of a file on, and the answer back", async () => {
    const request = ["attach", "Leads", "5", { name: "a.pdf", type: "application/pdf" }];
    const answers: unknown[] = [];
    port?.addEventListener("message", ({ data }) => answers.push(data));
    fileAsPerson.mockResolvedValueOnce([{ value: { id: "9" } }]);
    await act(async () =>
      port?.postMessage([JSON.stringify({ type: "file", id: "1", request }), new ArrayBuffer(3)]),
    );
    await waitFor(() => expect(answers).toEqual([JSON.stringify({ id: "1", value: { id: "9" } })]));
    const [org, widget, asked, bytes, texts] = fileAsPerson.mock.calls[0] ?? [];
    expect([org, widget, asked, bytes.byteLength]).toEqual(["acme", "w1", request, 3]);
    expect(texts.size).toContain("20 MB");
    // A file that is read comes back beside its name.
    fileAsPerson.mockResolvedValueOnce([{ value: { name: "a.pdf" } }, new ArrayBuffer(5)]);
    await send({ type: "file", id: "2", request: ["get", "Leads", "5", "9"] });
    await waitFor(() => expect(answers).toHaveLength(2));
    expect(answers[1]).toEqual([
      JSON.stringify({ id: "2", value: { name: "a.pdf" } }),
      expect.objectContaining({ byteLength: 5 }),
    ]);
  });

  it("has the page open the compose window and says why it did not", async () => {
    openMail.mockResolvedValueOnce(null).mockResolvedValueOnce({
      ...{ code: "mail_sending_closed", text: "serverErrors.messages.mailSendingClosed" },
    });
    const request = [{ to: "a@example.test", subject: "S" }];
    await send({ type: "mail", id: "1", request });
    await waitFor(() => expect(received).toHaveLength(2));
    expect(received[1]).toEqual({ id: "1", value: null });
    expect(openMail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ recipient: { address: "a@example.test" } }),
    );
    await send({ type: "mail", id: "2", request });
    await send({ type: "mail", id: "3", request: [{ to: "nobody" }] });
    const files = [{ name: "a.txt", type: "", size: CLIENT_CODE_LIMITS.fileBytes + 1 }];
    await send({ type: "mail", id: "4", request: [{ files }] });
    await waitFor(() => expect(received).toHaveLength(5));
    expect(received.slice(2)).toEqual([
      {
        id: "2",
        error: {
          code: "mail_sending_closed",
          message: expect.stringMatching(/^Sending email is switched off/),
        },
      },
      {
        id: "3",
        error: { code: "validation", message: expect.stringContaining("not valid") },
      },
      { id: "4", error: { code: "file_too_large", message: expect.stringContaining("20 MB") } },
    ]);
    expect(openMail).toHaveBeenCalledTimes(2);
  });

  it("makes the page read its records again, and stays open", async () => {
    await waitFor(() => expect(readRecord).toHaveBeenCalledOnce());
    await send({ type: "close", changed: true });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    await waitFor(() => expect(readRecord).toHaveBeenCalledTimes(2));
    expect(fetchWidgetFrame).toHaveBeenCalledOnce();
  });

  it("closes the channel when the rules are broken", async () => {
    await send({ type: "anything" });
    expect(await screen.findByText(/sent something that is not allowed/)).toBeTruthy();
    expect(screen.queryByTitle("Map (widget)")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open again" }));
    expect(await screen.findByTitle("Map (widget)")).toBeTruthy();
  });

  it("closes the channel when the frame goes elsewhere", async () => {
    await act(async () => inside.dispatchEvent(new Event("load")));
    expect(await screen.findByText(/left its page/)).toBeTruthy();
    await send({ type: "call", id: "1", request: ["get", "Leads", "5"] });
    expect(callAsPerson).not.toHaveBeenCalled();
  });
});

it("writes an e-mail only from a card or button of the record page, whatever is around it", async () => {
  fetchWidgetFrame.mockResolvedValue({
    name: "Form widget",
    address: "https://widget.example.test/",
    sandbox: "allow-scripts",
    internal: false,
  });
  const answers: object[] = [];
  const channel: { port?: MessagePort } = {};
  const ownPort = () => channel.port;
  const post = vi.fn((_text: string, _origin: string, ports: MessagePort[]) => {
    channel.port = ports[0];
    ports[0]?.addEventListener("message", ({ data }) => answers.push(JSON.parse(data)));
    ports[0]?.start();
  });
  const visited = vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({
    postMessage: post,
  } as unknown as Window);
  const fill = vi.fn();
  const openMail = vi.fn(async () => null);
  try {
    for (const kind of [
      ...(["wizard", "blueprint", "home", "web_tab", "related_list", "button"] as const),
    ]) {
      channel.port = undefined;
      fill.mockClear();
      openMail.mockClear();
      const shown = render(
        <QueryClientProvider client={new QueryClient()}>
          <WidgetMailContext value={openMail}>
            <WidgetFrame
              orgSlug="acme"
              widgetId="w1"
              language="en"
              place={{ kind }}
              onFormValues={fill}
            />
          </WidgetMailContext>
        </QueryClientProvider>,
      );
      const frame = await screen.findByTitle("Form widget (widget)");
      if (!channel.port) fireEvent.load(frame);
      await act(async () => {
        channel.port?.postMessage(JSON.stringify({ type: "form", values: { Subject: "Filled" } }));
        channel.port?.postMessage(
          JSON.stringify({ type: "message", text: "Received", tone: "info" }),
        );
      });
      await screen.findByText("Received");
      await act(async () =>
        channel.port?.postMessage(JSON.stringify({ type: "mail", id: "1", request: [{}] })),
      );
      const onRecordPage = kind === "related_list" || kind === "button";
      await waitFor(() =>
        expect([kind, answers.at(-1)]).toMatchObject([
          kind,
          { id: "1", ...(onRecordPage ? { value: null } : { error: { code: "not_here" } }) },
        ]),
      );
      expect([kind, openMail.mock.calls.length]).toEqual([kind, onRecordPage ? 1 : 0]);
      if (kind === "blueprint") expect(fill).toHaveBeenCalledWith({ Subject: "Filled" });
      else expect(fill).not.toHaveBeenCalled();
      shown.unmount();
      ownPort()?.close();
    }
  } finally {
    ownPort()?.close();
    visited.mockRestore();
  }
});
