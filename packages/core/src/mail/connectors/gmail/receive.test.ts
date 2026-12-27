import { describe, expect, it, vi } from "vitest";
import type { GmailMessage } from "./mapping";
import { gmailReceiving, mapReceivedContent } from "./receive";
import { createGmailHttpTransport } from "./transport";

const box = { organizationId: "org", id: "box", credentialRef: "grant" };
const enc = (text: string | number[]) =>
  (typeof text === "string" ? Buffer.from(text) : Buffer.from(text)).toString("base64url");

describe("Gmail receiving", () => {
  it.each(["windows-1254", "iso-8859-9"])(
    "decodes %s, unfolds headers and sanitizes inline and remote images",
    (charset) => {
      const content: GmailMessage = {
        id: "m",
        threadId: "t",
        labelIds: ["INBOX"],
        payload: {
          headers: [
            { name: "From", value: "Sender <sender@example.test>" },
            { name: "Subject", value: `=?${charset}?Q?=DDleti?=\r\n =?${charset}?Q?_=FE?=` },
            { name: "Auto-Submitted", value: "auto-replied" },
          ],
          parts: [
            {
              mimeType: "text/plain",
              headers: [
                {
                  name: "Content-Type",
                  value: `text/plain; charset=${charset}; format=flowed`,
                },
              ],
              body: { size: 6, data: enc([0xdd, 0x20, 0x0a, 0xfe]) },
            },
            {
              mimeType: "text/html",
              body: {
                size: 100,
                data: enc(
                  '<script>bad()</script><img src="cid:logo%40example.test" onerror="bad()"><img src="https://example.test/pixel">',
                ),
              },
            },
            {
              mimeType: "image/png",
              filename: "safe.png",
              headers: [{ name: "Content-ID", value: "<logo@example.test>" }],
              body: { size: 20, attachmentId: "image" },
            },
            {
              mimeType: "application/pdf",
              filename: "large.pdf",
              body: { size: 20 * 1024 ** 2 + 1, attachmentId: "large" },
            },
          ],
        },
      };
      const mapped = mapReceivedContent(box, "m", content);
      expect(mapped?.message.subject).toBe("İleti ş");
      expect(mapped?.body.body).toBe("İ ş");
      expect(mapped?.body.bodyHtml).toBe(
        '<img src="cid:inbound-0"><img data-blocked-src="https://example.test/pixel">',
      );
      expect(mapped?.attachments).toMatchObject([
        { name: "safe.png", keep: true },
        { name: "large.pdf", keep: false },
      ]);
      expect(mapped?.automated).toBe(true);
      expect(mapReceivedContent(box, "m", { ...content, labelIds: ["INBOX", "SPAM"] })).toBeNull();
    },
  );

  it("keeps up to ten valid Reply-To addresses from a folded header", () => {
    const addresses = Array.from({ length: 11 }, (_, index) => `team${index}@example.test`);
    const message: GmailMessage = {
      id: "m",
      threadId: "t",
      labelIds: ["INBOX"],
      payload: {
        headers: [
          { name: "From", value: "sender@example.test" },
          { name: "Reply-To", value: `local..part@example.test,\r\n ${addresses.join(", ")}` },
        ],
      },
    };
    expect(mapReceivedContent(box, "m", message)?.message.replyTo).toEqual(
      addresses.slice(0, 10).map((address) => ({ address })),
    );
  });

  it.each(["", "invalid, local..part@example.test"])(
    "omits an unusable Reply-To header (%s)",
    (value) => {
      const message: GmailMessage = {
        id: "m",
        threadId: "t",
        labelIds: ["INBOX"],
        payload: {
          headers: [
            { name: "From", value: "sender@example.test" },
            { name: "Reply-To", value },
          ],
        },
      };
      const mapped = mapReceivedContent(box, "m", message);
      expect(mapped?.message.from).toEqual([{ address: "sender@example.test" }]);
      expect(mapped?.message.replyTo).toBeUndefined();
    },
  );

  it("drops identifiers and addresses no index could hold", () => {
    const long = "x".repeat(4000);
    const message: GmailMessage = {
      id: "m",
      threadId: "t",
      labelIds: ["INBOX"],
      payload: {
        headers: [
          { name: "From", value: "sender@example.test" },
          { name: "To", value: `me@example.test, me@${"abc.".repeat(200)}test` },
          { name: "Message-ID", value: `<${long}@example.test>` },
          { name: "In-Reply-To", value: "<short@example.test>" },
        ],
      },
    };
    const mapped = mapReceivedContent(box, "m", message);
    expect(mapped?.message.messageIdHeader).toBeNull();
    expect(mapped?.message.inReplyTo).toBe("<short@example.test>");
    expect(mapped?.message.to).toEqual([{ address: "me@example.test" }]);
  });

  it.each(["TRASH", "SPAM", "DRAFT"])("ignores %s from the full response", async (label) => {
    const read = vi.fn().mockResolvedValue({ id: "m", labelIds: ["INBOX", label] });
    const signal = new AbortController().signal;
    await expect(gmailReceiving(read).receiveContent(box, "m", signal)).resolves.toBeNull();
    expect(read).toHaveBeenCalledExactlyOnceWith(
      box,
      "messages/m?format=full",
      60,
      signal,
      expect.any(Number),
    );
  });

  it("captures the history cursor first and returns one newest-first page at a time", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ historyId: "40" })
      .mockResolvedValueOnce({
        messages: [{ id: "new" }, { id: "old" }, { id: "old" }],
        nextPageToken: "next",
      })
      .mockResolvedValueOnce({
        historyId: "42",
        history: [{ labelsRemoved: [{ message: { id: "new" } }] }],
      });
    const receive = gmailReceiving(read);
    const signal = new AbortController().signal;
    const start = await receive.receiveStart(box, 1_800_000_000_000, signal);
    const first = await receive.receivePage(box, start, signal);
    expect(first).toMatchObject({ cursor: "40", ids: ["new", "old"], following: "next" });
    expect(new URLSearchParams(read.mock.calls[1]?.[1].split("?")[1]).get("q")).toBe(
      "after:1797408000 {in:inbox in:sent} -in:spam -in:trash -in:drafts",
    );
    expect(await receive.receivePage(box, { cursor: "40" }, signal)).toMatchObject({
      head: "42",
      ids: ["new"],
    });
    expect(read.mock.calls.map((call) => call[2])).toEqual([1, 5, 2]);
  });

  it("allows a larger response only for the specific content call", async () => {
    const bytes = "x".repeat(1024 * 1024 + 8);
    const transport = createGmailHttpTransport({}, async () => new Response(bytes));
    const request = {
      method: "GET" as const,
      url: "https://gmail.googleapis.com/gmail/v1/users/me/messages/m",
      headers: {},
    };
    await expect(transport(request)).rejects.toThrow();
    await expect(transport({ ...request, maxResponseBytes: bytes.length })).resolves.toMatchObject({
      body: bytes,
    });
  });
});
