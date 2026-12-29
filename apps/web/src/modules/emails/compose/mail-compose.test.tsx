import { AppError } from "@crm/core/errors";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createFixtureTemplatesPort } from "@/modules/email-templates/fixture-port";
import { render } from "@/test/render";
import { createMemoryDraftsPort, type MailDraftsPort } from "./drafts-port";
import { MailCompose, type MailComposeProps } from "./mail-compose";
import {
  type ComposeMailbox,
  type ComposeSignature,
  fixtureComposeMailboxes,
  type MailComposePort,
} from "./port";

afterEach(cleanup);
function setup(
  port: MailComposePort = { send: vi.fn().mockResolvedValue({ id: "sent" }) },
  options: {
    drafts?: MailDraftsPort;
    mailboxes?: readonly ComposeMailbox[];
    initialTo?: string;
    draftId?: string;
    initialMessage?: MailComposeProps["initialMessage"];
    initialFiles?: MailComposeProps["initialFiles"];
    senderSelection?: MailComposeProps["senderSelection"];
    sending?: MailComposeProps["sending"];
    record?: { module: string; id: string };
    templates?: ReturnType<typeof createFixtureTemplatesPort>;
    signatures?: () => Promise<ComposeSignature[]>;
    font?: MailComposeProps["font"];
  } = {},
) {
  const onClose = vi.fn();
  const onSent = vi.fn();
  const drafts = options.drafts ?? createMemoryDraftsPort();
  const view = render(
    <MailCompose
      mailboxes={fixtureComposeMailboxes}
      port={port}
      onClose={onClose}
      onSent={onSent}
      {...options}
      drafts={drafts}
    />,
  );
  return { port, onClose, onSent, drafts, view };
}
function fill(label: string, value: string) {
  const box = screen.getByRole("textbox", { name: label });
  if (box instanceof HTMLInputElement) fireEvent.change(box, { target: { value } });
  else {
    box.innerHTML = value;
    fireEvent.input(box);
  }
}
const message = () => screen.getByRole("textbox", { name: "Message" });
/** Tests about other rules send a complete message, so no empty-message question comes. */
function fillSubjectAndText() {
  fill("Subject", "A subject");
  fill("Message", "A body");
}

test("parses named recipients into removable chips and sends To, Cc, Bcc and body", async () => {
  const { port, onSent, onClose } = setup();
  fill("To", '"Last, First" <FIRST@example.com>; second@example.com');
  expect(screen.getByRole("button", { name: "Remove To first@example.com" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove To second@example.com" }));
  fireEvent.click(screen.getByRole("button", { name: "Cc" }));
  fireEvent.click(screen.getByRole("button", { name: "Bcc" }));
  fill("Cc", "copy@example.com");
  fill("Bcc", "hidden@example.com");
  fill("Subject", "A subject");
  fill("Message", "A body");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(onSent).toHaveBeenCalledWith({ id: "sent" }));
  expect(port.send).toHaveBeenCalledWith(
    expect.objectContaining({
      to: [{ name: "Last, First", address: "first@example.com" }],
      cc: [{ address: "copy@example.com" }],
      bcc: [{ address: "hidden@example.com" }],
      body: "A body",
      subject: "A subject",
      mailboxId: "fixture-mailbox",
    }),
  );
  expect(onClose).toHaveBeenCalledOnce();
});

test("blocks empty and malformed recipients", async () => {
  const { port } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText("Add at least one recipient.")).toBeTruthy();
  fill("To", "bad-address");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText("Enter valid email addresses in To, Cc and Bcc.")).toBeTruthy();
  expect(port.send).not.toHaveBeenCalled();
});

test("starts with a prefilled chip and accepts keyboard and pasted recipients in the free input", async () => {
  const user = userEvent.setup();
  const { port } = setup(undefined, { initialTo: "record@example.test" });
  const to = screen.getByRole("textbox", { name: "To" });
  expect(to).toHaveProperty("value", "");
  expect(screen.getByRole("button", { name: "Remove To record@example.test" })).toBeTruthy();
  await user.type(to, "next@example.test{Enter}");
  expect(to).toHaveProperty("value", "");
  expect(screen.getByRole("button", { name: "Remove To next@example.test" })).toBeTruthy();
  await user.paste("copy@example.test\nthird@example.test");
  expect(screen.getByRole("button", { name: "Remove To third@example.test" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Remove To copy@example.test" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Bcc" }));
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Bcc" }));
  expect(port.send).not.toHaveBeenCalled();
});

test("changes modality, restores both sizes from the bottom bar, and keeps the draft", async () => {
  const user = userEvent.setup();
  const slot = document.createElement("div");
  slot.id = "mail-compose-utility-slot";
  const background = document.createElement("button");
  background.textContent = "Background action";
  document.body.append(slot, background);
  const { drafts, onClose, view } = setup();
  const composer = () => screen.getByRole("dialog", { name: "Compose Email" });
  try {
    expect(composer()).toHaveProperty("ariaModal", "true");
    expect(screen.queryByRole("button", { name: "Background action" })).toBeNull();
    expect(within(composer()).queryByRole("button", { name: "Discard" })).toBeNull();
    fill("To", "person@example.test");
    fillSubjectAndText();

    await user.click(within(composer()).getByRole("button", { name: "Minimise" }));
    const resume = () => within(slot).getByRole("button", { name: "Mail" });
    expect(screen.queryByRole("dialog", { name: "Compose Email" })).toBeNull();
    expect(document.activeElement).toBe(resume());
    await user.click(resume());
    expect(composer()).toHaveProperty("ariaModal", "true");

    await user.click(within(composer()).getByRole("button", { name: "Shrink" }));
    expect(composer().getAttribute("aria-modal")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Background action" }));
    expect(document.activeElement).toBe(background);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await user.click(within(composer()).getByRole("button", { name: "Minimise" }));
    await user.click(resume());
    expect(composer().getAttribute("aria-modal")).toBeNull();
    expect(document.activeElement).toBe(composer());
    expect(message().textContent).toBe("A body");
    expect(screen.getByRole("textbox", { name: "Subject" })).toHaveProperty("value", "A subject");
    expect(screen.getByRole("button", { name: "Remove To person@example.test" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Attach files" }).getAttribute("aria-describedby"),
    ).toBeTruthy();
    await user.click(within(composer()).getByRole("button", { name: "Enlarge" }));
    expect(composer()).toHaveProperty("ariaModal", "true");
    await user.click(within(composer()).getByRole("button", { name: "Shrink" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect((await drafts.list())[0]).toMatchObject({
      to: "person@example.test",
      bodyHtml: "A body",
    });
  } finally {
    view.unmount();
    slot.remove();
    background.remove();
  }
});

test("leaving with a minimised composer saves through the existing draft exit path", async () => {
  const memory = createMemoryDraftsPort();
  const saveOnExit = vi.spyOn(memory, "saveOnExit");
  const { view } = setup(undefined, { drafts: memory });
  fill("Subject", "Keep this subject");
  fireEvent.click(screen.getByRole("button", { name: "Minimise" }));
  expect(screen.getByRole("button", { name: "Mail" })).toBeTruthy();
  view.unmount();
  expect(saveOnExit).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ subject: "Keep this subject" }),
  );
  expect(screen.queryByRole("button", { name: "Mail" })).toBeNull();
});

test("rejects too many and oversized attachments and supports removing accepted files", async () => {
  const { drafts } = setup();
  const picker = screen.getByLabelText("Attach files", { selector: "input" });
  fireEvent.change(picker, {
    target: {
      files: Array.from({ length: 51 }, () => new File(["ok"], "a.txt", { type: "text/plain" })),
    },
  });
  expect(screen.getByRole("alert").textContent).toContain("at most 50");
  const big = new File(["ok"], "large.txt", { type: "text/plain" });
  Object.defineProperty(big, "size", { value: 20 * 1024 * 1024 + 1 });
  fireEvent.change(picker, { target: { files: [big] } });
  expect(screen.getByRole("alert").textContent).toContain("20 MB");
  fireEvent.change(picker, {
    target: { files: [new File(["ok"], "a.txt", { type: "text/plain" })] },
  });
  expect(await screen.findByRole("button", { name: "a.txt" })).toBeTruthy();
  // The file is stored with the draft, not only shown.
  expect((await drafts.list())[0]?.attachmentCount).toBe(1);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Remove attachment 1" }).hasAttribute("disabled"),
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Remove attachment 1" }));
  await waitFor(() => expect(screen.queryByText("a.txt")).toBeNull());
  expect((await drafts.list())[0]?.attachmentCount).toBe(0);
});

test("locks while sending and preserves the intent key when retrying a failure", async () => {
  let rejectSend: (error: Error) => void = () => {};
  const send = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSend = reject;
        }),
    )
    .mockResolvedValue({ id: "retry" });
  const { onClose } = setup({ send });
  fill("To", "person@example.com");
  fillSubjectAndText();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(screen.getByRole("textbox", { name: "To" }).hasAttribute("disabled")).toBe(true);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  rejectSend(new Error("failed"));
  await screen.findByText(/^Unable to send your message/);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0]?.[0].idempotencyKey).toBe(send.mock.calls[1]?.[0].idempotencyKey);
});

test("Close keeps what was written as a draft that can be reopened and discarded", async () => {
  const { onClose, drafts, view } = setup();
  fill("To", "person@example.com");
  fill("Message", "Keep <b>this</b>");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  const [stored] = await drafts.list();
  expect(stored).toMatchObject({ to: "person@example.com", bodyHtml: "Keep <b>this</b>" });
  view.unmount();

  const again = setup(undefined, { drafts, draftId: stored?.id });
  await waitFor(() => expect(message().innerHTML).toBe("Keep <b>this</b>"));
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  const confirm = await screen.findByRole("alertdialog");
  expect(await drafts.list()).toHaveLength(1);
  fireEvent.click(within(confirm).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(again.onClose).toHaveBeenCalledOnce());
  expect(await drafts.list()).toEqual([]);
});

test("asks before closing when the draft could not be stored", async () => {
  const drafts = { ...createMemoryDraftsPort(), save: vi.fn().mockRejectedValue(new Error("no")) };
  const { onClose } = setup(undefined, { drafts });
  fill("Message", "Keep this");
  fireEvent.keyDown(message(), { key: "Escape" });
  await screen.findByRole("alertdialog", { name: "Close without saving?" });
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(message().textContent).toBe("Keep this");
  expect(screen.getByRole("status").textContent).toContain("Draft not saved");
});

test("says why a file could not be attached when the person may not write any more", async () => {
  const memory = createMemoryDraftsPort();
  const denied = new AppError("permission_denied", "You may not send emails here.");
  for (const drafts of [
    { ...memory, save: vi.fn().mockRejectedValue(denied) },
    { ...memory, attach: vi.fn().mockRejectedValue(denied) },
  ]) {
    const { view } = setup(undefined, { drafts, initialFiles: [new File(["a"], "a.txt")] });
    await screen.findByText("You may not send emails here.");
    view.unmount();
  }
});

test("saves by itself, one save at a time, and ends with the newest text", async () => {
  const memory = createMemoryDraftsPort();
  const waiting: (() => void)[] = [];
  const save = vi.fn(async (...args: Parameters<MailDraftsPort["save"]>) => {
    await new Promise<void>((resolve) => waiting.push(resolve));
    return memory.save(...args);
  });
  setup(undefined, { drafts: { ...memory, save } });
  fill("Subject", "First");
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 3000 });
  fill("Subject", "Second");
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(save).toHaveBeenCalledTimes(1);
  waiting.shift()?.();
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  waiting.shift()?.();
  await waitFor(async () => expect((await memory.list())[0]?.subject).toBe("Second"));
  expect(await memory.list()).toHaveLength(1);
});

test("closing an untouched window stores nothing", async () => {
  const { onClose, drafts } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(await drafts.list()).toEqual([]);
});

test("accepts the attachment boundary and includes metadata in the send input", async () => {
  const { port } = setup();
  fill("To", "person@example.com");
  fillSubjectAndText();
  const attachment = new File(["synthetic"], "boundary.txt", { type: "text/plain" });
  Object.defineProperty(attachment, "size", { value: 20 * 1024 * 1024 });
  fireEvent.change(screen.getByLabelText("Attach files", { selector: "input" }), {
    target: { files: [attachment] },
  });
  await screen.findByRole("button", { name: "boundary.txt" });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() =>
    expect(port.send).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          expect.objectContaining({
            name: "boundary.txt",
            size: 20 * 1024 * 1024,
            contentType: "text/plain",
          }),
        ],
      }),
    ),
  );
});

test("blocks disallowed attachment types and enforces the aggregate size limit", async () => {
  setup();
  const picker = screen.getByLabelText("Attach files", { selector: "input" });
  fireEvent.change(picker, {
    target: { files: [new File(["script"], "script.html", { type: "text/html" })] },
  });
  expect(screen.getByRole("alert").textContent).toContain("not allowed");
  const file = new File(["a"], "a.txt", { type: "text/plain" });
  Object.defineProperty(file, "size", { value: 11 * 1024 * 1024 });
  fireEvent.change(picker, { target: { files: [file] } });
  await screen.findByRole("button", { name: "a.txt" });
  fireEvent.change(picker, { target: { files: [file] } });
  expect(screen.getByRole("alert").textContent).toContain("20 MB");
});

test("HTTP compose retains content and window key after failure, then closes on success", async () => {
  const { createHttpComposePort } = await import("./http-port");
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: { id: "http-message", status: "queued", scheduledAt: null } });
  const { onSent, onClose } = setup(createHttpComposePort("demo", fetcher));
  fill("To", "person@example.com");
  fill("Subject", "First subject");
  fill("Message", "Retain this body");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText(/^Unable to send your message/);
  expect(onClose).not.toHaveBeenCalled();
  expect(message().textContent).toBe("Retain this body");
  fill("Subject", "Edited subject");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() =>
    expect(onSent).toHaveBeenCalledWith({
      id: "http-message",
      status: "queued",
      scheduledAt: null,
    }),
  );
  expect(onClose).toHaveBeenCalledOnce();
  // An edited message is another one.
  expect(fetcher.mock.calls[0]?.[1].body.idempotencyKey).not.toBe(
    fetcher.mock.calls[1]?.[1].body.idempotencyKey,
  );
  expect(fetcher.mock.calls[1]?.[1].body.body).toBe("Retain this body");
});

test("an edited draft is another request, the same words are not, also when it is opened again", async () => {
  const send = vi.fn().mockRejectedValue(new Error("The answer got lost."));
  const first = setup({ send });
  const press = async (times: number) => {
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(times));
    await screen.findByText(/^Unable to send your message/);
  };
  fill("To", "person@example.test");
  fillSubjectAndText();
  await press(1);
  fill("Subject", "Another subject");
  await press(2);
  await press(3);
  const [stored] = await first.drafts.list();
  first.view.unmount();
  setup({ send }, { drafts: first.drafts, draftId: stored?.id });
  await screen.findByDisplayValue("Another subject");
  await press(4);
  const keys = send.mock.calls.map(([input]) => input.idempotencyKey);
  expect(keys[1]).not.toBe(keys[0]);
  expect(keys.slice(2)).toEqual([keys[1], keys[1]]);
});

describe("a request whose answer got lost", () => {
  const record = { module: "Leads", id: "merged" };
  const opened = async (options: Parameters<typeof setup>[1] = {}) => {
    const send = vi.fn().mockRejectedValue(new Error("The answer got lost."));
    const window = setup({ send }, options);
    const press = async (button = "Send") => {
      const times = send.mock.calls.length + 1;
      fireEvent.click(screen.getByRole("button", { name: button }));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(times));
      await screen.findByText(/^Unable to send your message/);
    };
    /** Closes the window and opens the stored draft, as somebody would the next day. */
    const reopen = async (more: Parameters<typeof setup>[1] = {}) => {
      const [stored] = await window.drafts.list();
      cleanup();
      setup({ send }, { drafts: window.drafts, draftId: stored?.id, ...more });
      await screen.findByRole("button", { name: "Send" });
    };
    /** What the server compares: all but the record and the permission of the click. */
    const requests = () =>
      send.mock.calls.map(([{ record: _, permission: __, ...input }]) => JSON.stringify(input));
    return { ...window, send, press, reopen, requests };
  };
  const slow = <T,>() => {
    let arrive: (value: T) => void = () => {};
    return {
      read: () => new Promise<T>((resolve) => (arrive = resolve)),
      arrive: (v: T) => arrive(v),
    };
  };
  const signature = { id: "a", name: "A", bodyHtml: "Ada Sales", isDefault: true };
  const times = { family: "Times New Roman", size: 12 } as const;

  test("is sent again as it was when the font arrives late, also from the draft", async () => {
    const font = slow<typeof times>();
    const { press, reopen, requests } = await opened({ font: font.read });
    fill("To", "person@example.test");
    fillSubjectAndText();
    await press();
    await act(async () => font.arrive(times));
    await press();
    await reopen({ font: async () => times });
    await act(async () => {});
    await press();
    expect(new Set(requests()).size).toBe(1);
  });

  test("is sent again as it was when the signature arrives late, also from the draft", async () => {
    const late = slow<(typeof signature)[]>();
    const { press, reopen, requests } = await opened({ signatures: late.read });
    fill("To", "person@example.test");
    fill("Subject", "A subject");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await press("Send anyway");
    await act(async () => late.arrive([signature]));
    expect(message().textContent).toBe("Ada Sales");
    await press();
    await reopen({ signatures: async () => [signature] });
    await press();
    expect(requests()).toHaveLength(3);
    expect(new Set(requests()).size).toBe(1);
  });

  test("is sent again as it was after its record was merged and the default sender changed", async () => {
    const drafts = createMemoryDraftsPort();
    const get = drafts.get.bind(drafts);
    drafts.get = async (id) => ({ ...(await get(id)), record: { ...record, id: "master" } });
    const { press, reopen, requests, send } = await opened({ drafts, record });
    fill("To", "person@example.test");
    fillSubjectAndText();
    await press();
    await reopen({ mailboxes: [{ id: "other", address: "other@example.test" }] });
    await press();
    expect(new Set(requests()).size).toBe(1);
    // The right is asked for the record there is now.
    expect(send.mock.calls.map(([input]) => input.record.id)).toEqual(["merged", "master"]);
  });

  test("is written anew after a plain refusal, which stored nothing", async () => {
    const closed = await opened();
    closed.send.mockRejectedValue(new AppError("mail_sending_closed", "Sending is switched off."));
    fill("To", "person@example.test");
    fillSubjectAndText();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText(/^Sending is switched off/);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(closed.onClose).toHaveBeenCalled());
    closed.send.mockRejectedValue(new Error("The answer got lost."));
    await closed.reopen({ mailboxes: [{ id: "other", address: "other@example.test" }] });
    await closed.press();
    expect(closed.send.mock.calls.map(([input]) => input.mailboxId)).toEqual([
      "fixture-mailbox",
      "other",
    ]);
    // Refused after an answer that got lost: the first one may have been taken.
    closed.send.mockRejectedValue(new AppError("mail_sending_closed", "Sending is switched off."));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText(/^Sending is switched off/);
    closed.send.mockRejectedValue(new Error("The answer got lost."));
    await closed.press();
    expect(new Set(closed.requests().slice(1)).size).toBe(1);
  });

  test("is sent again as it was from a window that was filled in for the writer", async () => {
    const { press, reopen, requests } = await opened({
      initialTo: "person@example.test",
      initialMessage: { subject: "Offer", bodyHtml: "<p>Attached</p>" },
      initialFiles: [new File(["x"], "offer.txt", { type: "text/plain" })],
      signatures: async () => [signature],
    });
    await screen.findByText("offer.txt");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false),
    );
    await press();
    await press();
    await reopen({ signatures: async () => [signature] });
    await press();
    expect(new Set(requests()).size).toBe(1);
    expect(requests()[0]).toContain("offer.txt");
    fill("Subject", "Another offer");
    await press();
    expect(new Set(requests()).size).toBe(2);
  });

  test("is not another one when an address only becomes a chip", async () => {
    const { press, requests } = await opened();
    fill("To", "person@example.test");
    fillSubjectAndText();
    await press();
    fireEvent.blur(screen.getByRole("textbox", { name: "To" }));
    expect(screen.getByRole("button", { name: "Remove To person@example.test" })).toBeTruthy();
    await press();
    expect(new Set(requests()).size).toBe(1);
  });

  test.each([
    ["the recipient", () => fill("To", "another@example.test")],
    ["the subject", () => fill("Subject", "Another subject")],
    ["the text", () => fill("Message", "<b>A body</b>")],
    [
      "a file",
      async () => {
        fireEvent.change(screen.getByLabelText("Attach files", { selector: "input" }), {
          target: { files: [new File(["x"], "x.txt", { type: "text/plain" })] },
        });
        await screen.findByText("x.txt");
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false),
        );
      },
    ],
    [
      "the sender",
      async () => {
        const user = userEvent.setup();
        await user.click(screen.getByRole("button", { name: /From/ }));
        await user.click(await screen.findByRole("option", { name: "two@example.test" }));
      },
    ],
  ])("is another one after the person changed %s, once", async (_, change) => {
    const mailboxes = [...fixtureComposeMailboxes, { id: "second", address: "two@example.test" }];
    const { press, reopen, requests, send } = await opened({
      mailboxes,
      senderSelection: { canChoose: true, defaultId: "fixture-mailbox", defaultUnavailable: false },
    });
    fill("To", "person@example.test");
    fillSubjectAndText();
    await press();
    await reopen({ mailboxes });
    await change();
    await press();
    await press();
    await reopen({ mailboxes });
    await press();
    const keys = send.mock.calls.map(([input]) => input.idempotencyKey);
    expect(new Set(keys).size).toBe(2);
    expect(keys[1]).not.toBe(keys[0]);
    expect(new Set(requests().slice(1)).size).toBe(1);
  });
});

test("a click counts under the permission it was made with, however long the draft takes", async () => {
  const drafts = createMemoryDraftsPort();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const save = drafts.save.bind(drafts);
  drafts.save = async (...args) => {
    await held;
    return save(...args);
  };
  const send = vi
    .fn()
    .mockRejectedValue(new AppError("mail_sending_changed", "The permission was changed."));
  const onSendingChanged = vi.fn();
  const window = (permission: string) => (
    <MailCompose
      mailboxes={fixtureComposeMailboxes}
      port={{ send }}
      drafts={drafts}
      permission={permission}
      onSendingChanged={onSendingChanged}
      onClose={() => {}}
      onSent={() => {}}
    />
  );
  const { rerender } = render(window("while closed"));
  fill("To", "person@example.test");
  fillSubjectAndText();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  // Opened while the draft is still being stored.
  rerender(window("since opened"));
  release();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0]?.[0].permission).toBe("while closed");
  await waitFor(() => expect(onSendingChanged).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("The permission was changed."),
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1]?.[0].permission).toBe("since opened");
});

test("existing fixture mounts use HTTP in organization routes", async () => {
  const { fixtureComposePort } = await import("./port");
  window.history.replaceState(null, "", "/crm/demo/emails");
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(
        JSON.stringify({ data: { id: "mounted", status: "queued", scheduledAt: null } }),
      ),
    );
  vi.stubGlobal("fetch", fetch);
  try {
    setup(fixtureComposePort);
    fill("To", "person@example.com");
    fillSubjectAndText();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const sent = () =>
      fetch.mock.calls.filter(([path]) => String(path).endsWith("/crm/v2.2/mail/messages"));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.[1].headers.get("X-CRM-ORG")).toBe("demo");
  } finally {
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  }
});

test("without a mail account it says so, keeps the draft and never reports success", async () => {
  const send = vi.fn().mockRejectedValue(new AppError("mail_not_connected", "No mail account."));
  const { onSent, onClose, drafts } = setup({ send }, { mailboxes: [] });
  expect(screen.getByText(/No mail account is connected, so this message cannot/)).toBeTruthy();
  fill("To", "person@example.com");
  fillSubjectAndText();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Not sent: no mail account is connected. The message is kept in Drafts.",
  );
  expect(send.mock.calls[0]?.[0]).not.toHaveProperty("mailboxId");
  expect(onSent).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect((await drafts.list())[0]?.to).toBe("person@example.com");
});

test("inserts an active template of the record's module and keeps a written subject", async () => {
  const templates = createFixtureTemplatesPort([
    { name: "Lead hello", subject: "Hi", bodyHtml: "<p>Dear &lt;Ada&gt;</p>" },
    { name: "Lead draft", status: "draft" },
    { name: "Deal note", module: "Deals" },
  ]);
  const render = vi.spyOn(templates, "render");
  setup(undefined, { templates, record: { module: "Leads", id: "7" } });
  fireEvent.click(screen.getByRole("button", { name: "Insert template" }));
  const dialog = await screen.findByRole("dialog", { name: "Choose a template" });
  const choice = await within(dialog).findByRole("button", { name: /Lead hello/ });
  expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(choice);
  await waitFor(() => expect(message().innerHTML).toBe("<p>Dear &lt;Ada&gt;</p>"));
  expect(render).toHaveBeenCalledWith("template-1", { module: "Leads", id: "7" });
  const subject = screen.getByRole("textbox", { name: "Subject" }) as HTMLInputElement;
  expect(subject.value).toBe("Hi");
  fill("Subject", "Mine");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /template/ })).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Insert template" }));
  fireEvent.click(await screen.findByRole("button", { name: /Lead hello/ }));
  await waitFor(() =>
    expect(message().innerHTML).toBe("<p>Dear &lt;Ada&gt;</p><p>Dear &lt;Ada&gt;</p>"),
  );
  expect(subject.value).toBe("Mine");
});

test("a designed template keeps its layout, images and files in the message", async () => {
  const imageId = "0192f0aa-1111-7222-8333-444455556666";
  const bodyHtml = `<div data-block="page" style="max-width: 600px"><div data-block="image"><img src="cid:${imageId}" alt="Logo" width="200"></div></div>`;
  const templates = createFixtureTemplatesPort([
    { name: "Designed", bodyHtml, attachments: [{ id: "f1", name: "a.txt", size: 1 }] },
  ]);
  vi.spyOn(templates, "readImage").mockResolvedValue(new Blob(["png"]));
  URL.createObjectURL = vi.fn(() => "blob:logo");
  const drafts = createMemoryDraftsPort();
  const copy = vi
    .spyOn(drafts, "addTemplateFiles")
    .mockResolvedValue([{ id: "copy", name: "a.txt", size: 1 }]);
  const { port } = setup(undefined, { drafts, templates, record: { module: "Leads", id: "7" } });
  fireEvent.click(screen.getByRole("button", { name: "Insert template" }));
  fireEvent.click(await screen.findByRole("button", { name: /Designed/ }));
  await waitFor(() =>
    expect(message().querySelector("img")?.getAttribute("src")).toBe("blob:logo"),
  );
  // The draft existed before the files were copied into it.
  expect(await drafts.get(copy.mock.calls[0]?.[0] as string)).toBeTruthy();
  expect(await screen.findByRole("button", { name: "a.txt" })).toBeTruthy();

  fill("To", "person@example.com");
  fill("Subject", "Hello");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /template/ })).toBeNull());
  // An image alone is a message: no question about an empty text.
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(port.send).toHaveBeenCalledOnce());
  expect(vi.mocked(port.send).mock.calls[0]?.[0]).toMatchObject({
    bodyHtml,
    attachments: [{ id: "copy", name: "a.txt" }],
  });
});

test("Enter in an address or subject box does not submit the message", () => {
  const { port } = setup();
  fill("To", "first@example.com");
  for (const name of ["To", "Subject"]) {
    // A prevented keydown is what stops the browser's implicit form submission.
    expect(fireEvent.keyDown(screen.getByRole("textbox", { name }), { key: "Enter" })).toBe(false);
  }
  // The message body still takes new lines.
  expect(
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), { key: "Enter" }),
  ).toBe(true);
  expect(port.send).not.toHaveBeenCalled();
});

test("asks before sending without a subject or text, and sends only when told to (A5-12)", async () => {
  const { port, onSent } = setup();
  fill("To", "person@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const empty = await screen.findByRole("alertdialog");
  expect(within(empty).getByText("Send this message without a subject and text?")).toBeTruthy();
  fireEvent.click(within(empty).getByRole("button", { name: "Keep editing" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(port.send).not.toHaveBeenCalled();

  fill("Message", "Only a body");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const noSubject = await screen.findByRole("alertdialog");
  expect(within(noSubject).getByText("Send this message without a subject?")).toBeTruthy();
  fireEvent.click(within(noSubject).getByRole("button", { name: "Send anyway" }));
  await waitFor(() => expect(onSent).toHaveBeenCalledOnce());
  expect(port.send).toHaveBeenCalledWith(
    expect.objectContaining({ subject: "", body: "Only a body" }),
  );
});

const LEAVE = `<div>Hello</div><p><a href="\${Unsubscribe.Default}">Leave</a></p>`;
test("offers to remove an unsubscribe link that several recipients would share", async () => {
  const { port, onSent } = setup();
  fill("To", "one@example.com; two@example.com");
  fill("Subject", "A subject");
  fill("Message", LEAVE);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const question = await screen.findByRole("alertdialog");
  expect(port.send).not.toHaveBeenCalled();
  fireEvent.click(within(question).getByRole("button", { name: "Remove the link and send" }));
  await waitFor(() => expect(onSent).toHaveBeenCalledOnce());
  const sent = vi.mocked(port.send).mock.calls[0]?.[0];
  expect(sent?.bodyHtml).toContain("Hello");
  expect(sent?.bodyHtml).not.toContain("Unsubscribe");
  expect(sent?.body).not.toContain("Leave");
  expect(sent).not.toHaveProperty("separately");
});

test("sends one message to each recipient, and still asks about a missing subject", async () => {
  const { port, onSent } = setup();
  fill("To", "one@example.com; two@example.com");
  fill("Message", LEAVE);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const question = await screen.findByRole("alertdialog");
  fireEvent.click(within(question).getByRole("button", { name: "Send separately" }));
  const next = await screen.findByText("Send this message without a subject?");
  expect(next).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Send anyway" }));
  await waitFor(() => expect(onSent).toHaveBeenCalledOnce());
  expect(port.send).toHaveBeenCalledWith(
    expect.objectContaining({ separately: true, bodyHtml: expect.stringContaining("Unsubscribe") }),
  );
});

test("asks nothing about an unsubscribe link of a message to one person", async () => {
  const { onSent } = setup();
  fill("To", "one@example.com; ONE@example.com");
  fill("Subject", "A subject");
  fill("Message", LEAVE);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(onSent).toHaveBeenCalledOnce());
});

test("asks before sending a subject without text", async () => {
  const { port } = setup();
  fill("To", "person@example.com");
  fill("Subject", "Only a subject");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText("Send this message without any text?")).toBeTruthy();
  expect(port.send).not.toHaveBeenCalled();
});

const signatures = async (): Promise<ComposeSignature[]> => [
  { id: "a", name: "Work", bodyHtml: "<b>Ada</b> Sales", isDefault: true },
  { id: "b", name: "Short", bodyHtml: "A.", isDefault: false },
];

test("a new message starts with the default signature, which alone is no draft", async () => {
  const save = vi.fn(createMemoryDraftsPort().save);
  const { onClose } = setup(undefined, {
    signatures,
    drafts: { ...createMemoryDraftsPort(), save },
  });
  await waitFor(() => expect(message().textContent).toBe("Ada Sales"));
  fireEvent.change(screen.getByRole("combobox", { name: "Signature" }), { target: { value: "b" } });
  expect(message().textContent).toBe("A.");
  fireEvent.change(screen.getByRole("combobox", { name: "Signature" }), { target: { value: "" } });
  expect(message().textContent).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(save).not.toHaveBeenCalled();
});

test("another signature never replaces written words, and a stored draft gets none", async () => {
  const { drafts, view } = setup(undefined, { signatures });
  await waitFor(() => expect(message().textContent).toBe("Ada Sales"));
  fill("Message", "<div>Hello</div>");
  fireEvent.change(screen.getByRole("combobox", { name: "Signature" }), { target: { value: "b" } });
  expect(message().textContent).toBe("HelloA.");
  view.unmount();
  await drafts.save("kept", { to: "", cc: "", bcc: "", subject: "", bodyHtml: "", record: null });
  setup(undefined, { signatures, drafts, draftId: "kept" });
  await screen.findByRole("combobox", { name: "Signature" });
  expect(message().textContent).toBe("");
});

test("sends at the chosen time, and asks for a time only when somebody is to get it", async () => {
  const { port, onSent } = setup();
  fillSubjectAndText();
  fireEvent.click(screen.getByRole("button", { name: "Schedule…" }));
  expect(screen.getByRole("alert").textContent).toBe("Add at least one recipient.");
  fill("To", "first@example.com");
  fireEvent.click(screen.getByRole("button", { name: "Schedule…" }));
  const dialog = await screen.findByRole("dialog", { name: "Schedule message" });
  expect(within(dialog).getByText(/^Time zone: /)).toBeTruthy();
  const time = within(dialog).getByLabelText("Time");
  fireEvent.change(time, { target: { value: "" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Schedule" }));
  expect(within(dialog).getByRole("alert").textContent).toBe("Choose a time in the future.");
  expect(port.send).not.toHaveBeenCalled();
  fireEvent.change(time, { target: { value: "23:59" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Schedule" }));
  await waitFor(() => expect(onSent).toHaveBeenCalled());
  const [input] = vi.mocked(port.send).mock.calls[0] ?? [];
  expect(input?.scheduledAt).toMatch(/:59:00\.000Z$/);
  expect(Date.parse(input?.scheduledAt ?? "")).toBeGreaterThan(Date.now());
});

test("sends from the available organization address without a personal mailbox", async () => {
  const { port, onSent } = setup(undefined, {
    mailboxes: [
      { id: "organization:support", name: "Çözüm Ekibi", address: "support@example.test" },
    ],
  });
  expect(
    screen.getByRole("button", { name: /Çözüm Ekibi <support@example.test>.*From/ }),
  ).toBeTruthy();
  expect(screen.getByRole("dialog").querySelector("[data-no-mailbox]")).toBeNull();
  fill("To", "recipient@example.test");
  fillSubjectAndText();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(onSent).toHaveBeenCalledOnce());
  expect(port.send).toHaveBeenCalledWith(
    expect.objectContaining({ mailboxId: "organization:support" }),
  );
});

test.each([true, false])(
  "reply prefers its organization sender when available (%s)",
  (available) => {
    setup(undefined, {
      initialMessage: {
        replyToMessageId: "sent-id",
        subject: "Re: Example",
        bodyHtml: "",
        replySenderId: "organization:support",
      },
      mailboxes: [
        ...fixtureComposeMailboxes,
        ...(available
          ? [{ id: "organization:support", address: "support@example.test", name: "Support" }]
          : []),
      ],
    });
    expect(
      screen.getByRole("button", {
        name: available
          ? /Support <support@example.test>.*From/
          : (name) => name.includes(`<${fixtureComposeMailboxes[0]?.address}> From`),
      }),
    ).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Subject" })).toHaveProperty("value", "Re: Example");
  },
);

test("a reply with only unrelated organization addresses requires a sender choice", () => {
  setup(undefined, {
    initialMessage: {
      replyToMessageId: "sent-id",
      subject: "Re: Example",
      bodyHtml: "",
      replySenderId: "organization:former",
    },
    mailboxes: [{ id: "organization:support", address: "support@example.test", name: "Support" }],
  });
  expect(screen.getByRole("button", { name: /Choose a sender.*From/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
});

const department = { id: "organization:support", address: "support@example.test", name: "Support" };

test("locked sender displays as text and takes precedence over a reply sender", () => {
  setup(undefined, {
    initialMessage: {
      replyToMessageId: "sent-id",
      subject: "Re: Example",
      bodyHtml: "",
      replySenderId: "organization:former",
    },
    mailboxes: [department],
    senderSelection: { canChoose: false, defaultId: department.id, defaultUnavailable: false },
  });
  expect(screen.getByText("Support <support@example.test>")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /From/ })).toBeNull();
});

test("preselects the configured sender while allowing a choice", () => {
  setup(undefined, {
    mailboxes: [...fixtureComposeMailboxes, department],
    senderSelection: { canChoose: true, defaultId: department.id, defaultUnavailable: false },
  });
  expect(screen.getByRole("button", { name: /Support <support@example.test>.*From/ })).toBeTruthy();
});

test("an unavailable configured sender is visible and an alternative needs an explicit choice", () => {
  setup(undefined, {
    mailboxes: fixtureComposeMailboxes,
    senderSelection: { canChoose: true, defaultId: null, defaultUnavailable: true },
  });
  expect(screen.getByRole("alert").textContent).toContain(
    "The default organization sender is unavailable.",
  );
  expect(screen.getByRole("button", { name: /Choose a sender.*From/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
});

test("prefers the personal sender of a reply over the configured organization default", () => {
  const personal = fixtureComposeMailboxes[0];
  if (!personal) throw new Error("Missing fixture mailbox");
  setup(undefined, {
    initialMessage: {
      replyToMessageId: "sent-id",
      subject: "Re: Example",
      bodyHtml: "",
      replySenderId: personal.id,
    },
    mailboxes: [personal, department],
    senderSelection: { canChoose: true, defaultId: department.id, defaultUnavailable: false },
  });
  expect(
    screen.getByRole("button", { name: (name) => name.includes(`<${personal.address}> From`) }),
  ).toBeTruthy();
});

test("requires an explicit organization sender when there is no usable personal default", () => {
  setup(undefined, {
    mailboxes: [department],
    senderSelection: { canChoose: true, defaultId: null, defaultUnavailable: false },
  });
  expect(screen.getByRole("button", { name: /Choose a sender.*From/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
});

test("says on opening that sending is closed or in trial", () => {
  setup(undefined, { sending: "closed" });
  expect(screen.getByRole("alert").textContent).toContain("Sending email is switched off.");
  cleanup();
  setup(undefined, { sending: "test" });
  expect(screen.getByText(/^Trial stage: mail can be sent only/)).toBeTruthy();
  cleanup();
  setup();
  expect(screen.queryByText(/Trial stage|switched off/)).toBeNull();
});

test.each([
  "mail_sending_closed",
  "recipient_not_allowed",
  "mail_sending_changed",
  "permission_denied",
] as const)("shows the sentence of the server for %s and keeps the draft", async (code) => {
  const { drafts, onClose } = setup({
    send: vi.fn().mockRejectedValue(new AppError(code, `Reason ${code}.`)),
  });
  fill("To", "person@example.test");
  fillSubjectAndText();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect((await screen.findByRole("alert")).textContent).toContain(`Reason ${code}.`);
  expect(await drafts.list()).toHaveLength(1);
  expect(onClose).not.toHaveBeenCalled();
});

test("gives an attempt after a message that did not leave its own key, and only then", async () => {
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("The answer got lost."))
    .mockRejectedValueOnce(new AppError("mail_not_sent", "Not sent."))
    .mockRejectedValueOnce(new AppError("mail_delivery_unknown", "Perhaps sent."))
    .mockRejectedValue(new AppError("mail_delivery_unknown", "Perhaps sent."));
  const { drafts, onClose } = setup({ send });
  fill("To", "person@example.test");
  fillSubjectAndText();
  for (const [at, text] of ["", "Not sent.", "Perhaps sent.", "Perhaps sent."].entries()) {
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(at + 1));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(text));
  }
  const keys = send.mock.calls.map(([input]) => input.idempotencyKey);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
  expect(keys[3]).toBe(keys[2]);
  expect(await drafts.list()).toHaveLength(1);
  expect(onClose).not.toHaveBeenCalled();
});
