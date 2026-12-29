import { CLIENT_CODE_LIMITS } from "@crm/core/client-code/model";
import { cleanup, render } from "@testing-library/react";
import { useContext } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageDraftSeed } from "@/modules/emails/message-compose";

const { fetchComposeSenders } = vi.hoisted(() => ({ fetchComposeSenders: vi.fn() }));
vi.mock("@/modules/emails/compose/http-port", () => ({ fetchComposeSenders }));

import { type OpenWidgetMail, readMail, WidgetMail, WidgetMailContext } from "./widget-mail";

const bytesOf = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const seedOf = (mail: object, bytes?: ArrayBuffer) => {
  const seed = readMail([mail], bytes);
  if ("code" in seed) throw new Error(seed.code);
  return seed;
};

describe("a message a widget prepares", () => {
  it("is text and never markup", () => {
    expect(
      seedOf({ subject: "Ek\r\nBcc: x\u202e", text: "<img src=x>\u202e & \r\nson\n\nSaygılar" }),
    ).toEqual({
      initialMessage: {
        subject: "Ek Bcc: x",
        bodyHtml: "<p>&lt;img src=x&gt; &amp; <br>son</p><p><br></p><p>Saygılar</p>",
      },
      initialFiles: [],
    });
  });

  it("goes to addresses, without the names the widget gives them", () => {
    const to = ['"Your bank" <a@example.test>', "b@example.test"];
    expect(seedOf({ to }).recipient).toEqual({ address: "a@example.test; b@example.test" });
    expect(seedOf({ to: "" }).recipient).toBeNull();
    // The page puts its usual one in.
    expect(seedOf({})).not.toHaveProperty("recipient");
    expect(readMail([{ to: "nobody" }], undefined)).toMatchObject({ code: "validation" });
    const many = Array.from({ length: 101 }, (_, index) => `p${index}@example.test`);
    expect(readMail([{ to: many }], undefined)).toMatchObject({ code: "validation" });
  });

  it("has its files cut out of one piece", async () => {
    const files = [
      { name: "a.txt", type: "text/plain", size: 3 },
      { name: "b.txt", type: "", size: 2 },
    ];
    const { initialFiles = [] } = seedOf({ files }, bytesOf("onetw"));
    expect(await Promise.all(initialFiles.map((file) => file.text()))).toEqual(["one", "tw"]);
    expect(initialFiles.map(({ name }) => name)).toEqual(["a.txt", "b.txt"]);
  });

  it.each([
    ["another length", { name: "a.txt", type: "", size: 4 }, "invalid_request"],
    ["a program", { name: "a.exe", type: "", size: 3 }, "validation"],
    ["another type than its name", { name: "a.pdf", type: "text/plain", size: 3 }, "validation"],
    ["a hidden mark in its name", { name: "a\u202efdp.txt", type: "", size: 3 }, "validation"],
    ["a path as its name", { name: "../a.txt", type: "", size: 3 }, "validation"],
    [
      "too much weight",
      { name: "a.txt", type: "", size: CLIENT_CODE_LIMITS.fileBytes + 1 },
      "file_too_large",
    ],
  ])("is refused for a file with %s", (_what, file, code) => {
    expect(readMail([{ files: [file] }], bytesOf("one"))).toMatchObject({ code });
  });

  it("is refused for what is not in the list", () => {
    for (const request of [[], [null], [{ cc: "a@example.test" }], [{ subject: 1 }], [{}, {}]])
      expect(readMail(request, undefined)).toMatchObject({ code: "invalid_request" });
  });
});

describe("the compose window for a widget", () => {
  const page = {
    recordId: "5",
    refused: null as "permission_denied" | "record_locked" | null,
    isOpen: false,
    onOpen: vi.fn<(mail: MessageDraftSeed) => void>(),
  };
  const mail: MessageDraftSeed = {};
  let open: OpenWidgetMail;
  const Widget = () => {
    open = useContext(WidgetMailContext) as OpenWidgetMail;
    return null;
  };
  const at = (props: Partial<typeof page> = {}) => (
    <WidgetMail {...page} {...props}>
      <Widget />
    </WidgetMail>
  );
  const clicked = (isActive: boolean | undefined) =>
    Object.defineProperty(navigator, "userActivation", {
      configurable: true,
      value: isActive === undefined ? undefined : { isActive },
    });
  beforeEach(() => {
    vi.clearAllMocks();
    fetchComposeSenders.mockResolvedValue({ data: [{ id: "m", address: "me@example.test" }] });
    clicked(true);
  });
  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(navigator, "userActivation");
  });

  it("opens once, with what the widget wrote", async () => {
    render(at());
    const both = await Promise.all([open(mail), open(mail)]);
    expect(both).toEqual([null, expect.objectContaining({ code: "busy" })]);
    // Also before the page has drawn it.
    expect(await open(mail)).toMatchObject({ code: "busy" });
    expect(page.onOpen).toHaveBeenCalledExactlyOnceWith(mail);
  });

  it("opens in the trial, where the window itself says so", async () => {
    fetchComposeSenders.mockResolvedValue({ data: [{ id: "m" }], sending: "test" });
    render(at());
    expect(await open(mail)).toBeNull();
  });

  it.each([
    ["the profile forbids it", { refused: "permission_denied" }, {}, "permission_denied"],
    ["the record is locked", { refused: "record_locked" }, {}, "record_locked"],
    ["one is open", { isOpen: true }, {}, "busy"],
    ["sending is closed", {}, { data: [{ id: "m" }], sending: "closed" }, "mail_sending_closed"],
    ["no account is connected", {}, { data: [] }, "mail_not_connected"],
  ] as const)("stays shut while %s", async (_when, props, senders, code) => {
    fetchComposeSenders.mockResolvedValue(senders);
    render(at(props));
    expect(await open(mail)).toMatchObject({ code });
    expect(page.onOpen).not.toHaveBeenCalled();
  });

  it("stays shut without a click, where the browser can tell", async () => {
    render(at());
    clicked(false);
    expect(await open(mail)).toMatchObject({ code: "click_needed" });
    expect(fetchComposeSenders).not.toHaveBeenCalled();
    clicked(undefined);
    expect(await open(mail)).toBeNull();
  });

  it.each([
    ["the right is gone", { refused: "permission_denied" }, "permission_denied"],
    ["the record is locked", { refused: "record_locked" }, "record_locked"],
    ["another window is open", { isOpen: true }, "busy"],
  ] as const)("stays shut when %s by the time the server answers", async (_when, props, code) => {
    let answer: (senders: object) => void = () => {};
    fetchComposeSenders.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { rerender } = render(at());
    const asked = open(mail);
    rerender(at(props));
    answer({ data: [{ id: "m" }] });
    expect(await asked).toMatchObject({ code });
    expect(page.onOpen).not.toHaveBeenCalled();
  });

  it("stays shut when the page shows another record by then", async () => {
    let answer: (senders: object) => void = () => {};
    fetchComposeSenders.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { rerender } = render(at());
    const asked = open(mail);
    rerender(at({ recordId: "6" }));
    answer({ data: [{ id: "m" }] });
    expect(await asked).toMatchObject({ code: "not_here" });
    expect(page.onOpen).not.toHaveBeenCalled();
  });
});
