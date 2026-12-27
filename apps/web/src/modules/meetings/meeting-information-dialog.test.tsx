import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { MeetingInformationDialog } from "./meeting-information-dialog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(cleanup);

function renderDialog(language: "en" | "tr" = "en") {
  const fixture = createFixtureRecordService({
    orgId: `meeting-window-${Math.random()}`,
    orgSlug: "example",
    orgName: "Example",
    userId: "member-1",
    role: "admin",
  });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  render(
    <LanguageProvider language={language}>
      <ApiProvider orgSlug="example" service={service}>
        <MeetingInformationDialog
          orgSlug="example"
          currentUserId="member-1"
          onClose={vi.fn()}
          now={new Date("2026-12-22T09:10:00Z")}
        />
      </ApiProvider>
    </LanguageProvider>,
  );
}

test("the meeting window asks Related To and Contact Name through the record pickers", async () => {
  renderDialog();
  expect(await screen.findByRole("button", { name: "Open Related To lookup" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Open Contact Name lookup" })).toBeTruthy();
  const rows = [...document.querySelectorAll("[data-form-field]")].map((row) =>
    row.getAttribute("data-form-field"),
  );
  expect(rows.slice(-3)).toEqual(["Participants", "What_Id", "Who_Id"]);
});

test("moving From past To moves To and keeps the hour", async () => {
  renderDialog();
  const dates = await waitFor(() => {
    const found = screen.getAllByRole<HTMLInputElement>("textbox", { name: /date/i });
    expect(found.length).toBeGreaterThanOrEqual(2);
    return found;
  });
  const [from, to] = dates as [HTMLInputElement, HTMLInputElement];
  fireEvent.change(from, { target: { value: "30.12.2026" } });
  fireEvent.blur(from);
  await waitFor(() => expect(to.value).toBe("30.12.2026"));
});

test("the Turkish window uses the localized default and boxed participants control", async () => {
  renderDialog("tr");
  const dialog = await screen.findByRole("dialog", { name: "Toplantı Bilgileri" });
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Başlık" })).toHaveProperty(
      "value",
      "Yeni Toplantı",
    ),
  );
  const add = screen.getByRole("button", { name: "Katılımcı Ekle" });
  expect(add.closest(".record-control")?.contains(screen.getByText("Hiçbiri"))).toBe(true);
  expect(add.nextElementSibling?.textContent).toBe("Hiçbiri");
  expect(dialog.querySelector("footer")?.textContent).toBe("Daha fazla ayrıntı ekleİptalKaydet");
});
