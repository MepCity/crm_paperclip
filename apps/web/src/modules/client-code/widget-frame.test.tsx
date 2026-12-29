import { CLIENT_CODE_LIMITS, WIDGET_SANDBOX } from "@crm/core/client-code/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { callAsPerson, fetchWidgetFrame, fileAsPerson } = vi.hoisted(() => ({
  callAsPerson: vi.fn(),
  fetchWidgetFrame: vi.fn(),
  fileAsPerson: vi.fn(),
}));
vi.mock("./api", () => ({ callAsPerson, fetchWidgetFrame, fileAsPerson }));

import { WidgetFrame, widgetReader } from "./widget-frame";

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
      { type: "call", id: "1", request: [] },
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
      [text(["remove", "Leads", "5", "f"])],
    ])
      expect(read(bad)).toBeNull();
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

describe("the frame of a widget", () => {
  let port: MessagePort | undefined;
  let inside: HTMLIFrameElement;
  const received: { type?: string; id?: string }[] = [];
  const onClose = vi.fn();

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
        <WidgetFrame
          orgSlug="acme"
          widgetId="w1"
          language="en"
          place={{ kind: "button", module: "Leads", recordId: "5" }}
          onClose={onClose}
        />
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

  it("hands files over with the rights of the person and the answer back", async () => {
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

  it("stays open when it says that records have changed", async () => {
    await send({ type: "close", changed: true });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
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

it("passes a form message only to a blueprint placement", async () => {
  fetchWidgetFrame.mockResolvedValue({
    name: "Form widget",
    address: "https://widget.example.test/",
    sandbox: "allow-scripts",
    internal: false,
  });
  const channel: { port?: MessagePort } = {};
  const ownPort = () => channel.port;
  const post = vi.fn((_text: string, _origin: string, ports: MessagePort[]) => {
    channel.port = ports[0];
  });
  const visited = vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({
    postMessage: post,
  } as unknown as Window);
  const fill = vi.fn();
  try {
    for (const kind of ["wizard", "blueprint"] as const) {
      channel.port = undefined;
      const shown = render(
        <QueryClientProvider client={new QueryClient()}>
          <WidgetFrame
            orgSlug="acme"
            widgetId="w1"
            language="en"
            place={{ kind }}
            onFormValues={fill}
          />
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
      if (kind === "wizard") expect(fill).not.toHaveBeenCalled();
      else expect(fill).toHaveBeenCalledWith({ Subject: "Filled" });
      shown.unmount();
      ownPort()?.close();
    }
  } finally {
    ownPort()?.close();
    visited.mockRestore();
  }
});
