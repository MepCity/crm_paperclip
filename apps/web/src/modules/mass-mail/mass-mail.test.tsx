import { ValidationError } from "@crm/core/errors";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createFixtureTemplatesPort } from "@/modules/email-templates/fixture-port";
import { CreateMassMailDialog } from "./create-dialog";
import { MassMailScreen } from "./mass-mail-screen";
import type { AudiencePreview, MassMailItem, MassMailPort } from "./port";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/lib/api/client/hooks", () => ({
  useViews: () => ({ data: [{ id: "v1", name: "VIP", systemDefined: false }] }),
}));
afterEach(cleanup);

const personalSender = { mailboxId: "m1", address: "ada@example.test", name: "Personal mailbox" };
const counts: AudiencePreview = {
  total: 1204,
  ready: 1200,
  skipped: { opted_out: 3, no_address: 1 },
  left: 990,
  sender: personalSender,
};

async function dialog(preview: Partial<AudiencePreview> = {}, language: "en" | "tr" = "en") {
  const templates = createFixtureTemplatesPort();
  const made = await templates.create({
    module: "Leads",
    name: "Newsletter",
    subject: "Hello",
    bodyHtml: "<p>Hello</p>",
    status: "active",
    folderId: null,
  });
  const port = {
    preview: vi.fn(async () => ({ ...counts, ...preview })),
    create: vi.fn(async (_: unknown) => {}),
  };
  const onCreated = vi.fn();
  render(
    <LanguageProvider language={language}>
      <CreateMassMailDialog
        orgSlug="acme"
        module="Leads"
        plural="Leads"
        ids={["1", "2"]}
        port={port}
        templates={templates}
        onCreated={onCreated}
        onClose={() => {}}
      />
    </LanguageProvider>,
  );
  return { port, onCreated, templateId: made.id, user: userEvent.setup() };
}
const choose = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: /Email template/ }));
  await user.click(await screen.findByRole("option", { name: "Newsletter" }));
};

it("tells at once that sending is closed", async () => {
  await dialog({ sending: "closed", ready: 0, skipped: { mail_sending_closed: 1204 } });
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Sending email is switched off. An administrator can switch it on",
  );
  expect(screen.getByRole("status").textContent).toContain("Sending email is switched off: 1,204");
});

it("tells beforehand who gets the message, and sends to the chosen records", async () => {
  const { port, onCreated, templateId, user } = await dialog();
  await screen.findByText(/records get the message/);
  const status = screen.getByRole("status");
  expect(status.textContent).toContain("1,200 of 1,204 records get the message.");
  expect(status.textContent).toContain("Unsubscribed: 3");
  expect(status.textContent).toContain("That is more than today's limit.");
  screen.getByText("Personal mailbox <ada@example.test>");
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(screen.getByRole("alert").textContent).toBe("Choose a template.");
  expect(port.create).not.toHaveBeenCalled();
  await choose(user);
  await user.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith("The mass e-mail is being sent."));
  expect(port.create).toHaveBeenCalledWith({
    audience: { ids: ["1", "2"] },
    templateId,
    mailboxId: "m1",
    scheduledAt: null,
  });
});

it("cannot send without a mail account, or to nobody", async () => {
  await dialog({ sender: null }, "tr");
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Bağlı bir e-posta hesabınız yok",
  );
  expect(screen.getByRole("button", { name: "Gönder" }).hasAttribute("disabled")).toBe(true);
});

it("plans it for later and shows what the server refuses", async () => {
  const { port, user } = await dialog();
  await screen.findByRole("status");
  await choose(user);
  await user.click(screen.getByRole("radio", { name: "Later" }));
  port.create.mockRejectedValueOnce(new ValidationError({}, "Ten are scheduled already."));
  await user.click(screen.getByRole("button", { name: "Schedule" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Ten are scheduled already.");
  const [input] = port.create.mock.calls[0] as [{ scheduledAt: string }];
  expect(Date.parse(input.scheduledAt)).toBeGreaterThan(Date.now());
});

const item = (id: string, more: Partial<MassMailItem>): MassMailItem => ({
  id,
  templateName: id,
  hasTemplate: true,
  isList: false,
  listName: "",
  status: "sent",
  stopReason: null,
  scheduledAt: "2026-12-24T10:00:00.000Z",
  startedAt: "2026-12-24T10:00:00.000Z",
  finishedAt: "2026-12-24T10:01:00.000Z",
  createdBy: "Ada",
  isMine: true,
  canDelete: true,
  counts: { total: 3, waiting: 0, queued: 0, sent: 1, notSent: 1, skipped: 1 },
  ...more,
});

it("keeps planned, sent and stopped apart and shows the result of each record", async () => {
  const data = [
    item("Done", {}),
    item("Planned", {
      status: "scheduled",
      isList: true,
      listName: "VIP",
      scheduledAt: "2999-01-01T10:00:00.000Z",
      startedAt: null,
      finishedAt: null,
      counts: { total: 0, waiting: 0, queued: 0, sent: 0, notSent: 0, skipped: 0 },
    }),
    item("Halted", {
      status: "stopped",
      stopReason: "no_mailbox",
      isMine: false,
      canDelete: false,
    }),
  ];
  const port: MassMailPort = {
    list: vi.fn(async () => ({ data, left: 999 })),
    preview: vi.fn(),
    create: vi.fn(),
    change: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    recipients: vi.fn(async () => ({
      data: [
        { position: 1, state: "sent" as const, reason: null, record: { id: "7", name: "Bir" } },
        { position: 2, state: "skipped" as const, reason: "opted_out", record: null },
        {
          position: 3,
          state: "not_sent" as const,
          reason: "something_new",
          record: { id: "8", name: "Iki" },
        },
        {
          position: 4,
          state: "not_sent" as const,
          reason: "recipient_not_allowed",
          record: { id: "9", name: "Uc" },
        },
      ],
      next: null,
    })),
  };
  const user = userEvent.setup();
  render(
    <LanguageProvider language="tr">
      <MassMailScreen orgSlug="acme" module="Leads" plural="Leads" port={port} />
    </LanguageProvider>,
  );
  const planned = await screen.findByRole("row", { name: /Planned/ });
  within(planned).getByText("VIP");
  await user.click(within(planned).getByRole("button", { name: "Planned gönderimini durdur" }));
  expect(port.change).toHaveBeenCalledWith("Planned", { action: "stop" });

  await user.click(screen.getByRole("tab", { name: /Durdurulan/ }));
  const halted = screen.getByRole("row", { name: /Halted/ });
  within(halted).getByText("Oluşturan kişinin e-posta hesabı bağlı değil");
  expect(within(halted).getAllByRole("button")).toHaveLength(1);

  await user.click(screen.getByRole("tab", { name: /Gönderilen/ }));
  await user.click(screen.getByRole("button", { name: "Done sonuçları" }));
  const results = within(await screen.findByRole("dialog"));
  expect((await results.findByRole("link", { name: "Bir" })).getAttribute("href")).toContain("/7");
  results.getByText("Gizli ya da silinmiş kayıt");
  results.getByText("Dışarıda bırakıldı: Abonelikten çıkmış");
  results.getByText("Gönderilemedi: Gönderilmedi");
  results.getByText("Gönderilemedi: Yalnızca deneme adresine yazılabilir");
});

it("chooses an organization sender for mass email", async () => {
  const shared = {
    mailboxId: "organization:support",
    name: "Çözüm Ekibi",
    address: "support@example.test",
  };
  const { port, user } = await dialog({ senders: [personalSender, shared] });
  await screen.findByText("Personal mailbox <ada@example.test>");
  await user.click(screen.getByRole("button", { name: /From/ }));
  await user.click(
    await screen.findByRole("option", { name: "Çözüm Ekibi <support@example.test>" }),
  );
  await choose(user);
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(port.create).toHaveBeenCalledWith(
    expect.objectContaining({ mailboxId: shared.mailboxId }),
  );
});

it("displays the locked mass email sender without a picker", async () => {
  await dialog({ canChoose: false });
  expect(await screen.findByText("Personal mailbox <ada@example.test>")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /From/ })).toBeNull();
});
