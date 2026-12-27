// @vitest-environment jsdom
import { AUDIT_AREAS, type AuditEntry, type LoginEntry } from "@crm/core/audit-log/model";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { AuditLogScreen } from "./audit-log-screen";
import { LoginHistoryScreen } from "./login-history-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

afterEach(cleanup);

const users = [{ id: "u1", name: "Example User" }];
const entry = (over: Partial<AuditEntry>): AuditEntry => ({
  id: "e1",
  occurredAt: "2026-12-01T09:00:00.000Z",
  actorId: "u1",
  actorName: "Example User",
  area: null,
  action: "updated",
  module: "Leads",
  targetId: "7",
  targetName: "First Lead",
  open: true,
  ...over,
});
const setting = entry({
  id: "e2",
  area: "tags",
  action: "created",
  targetName: "VIP",
  open: false,
});

async function choose(label: string, option: string) {
  await userEvent.click(screen.getByRole("button", { name: new RegExp(label) }));
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

describe("AuditLogScreen", () => {
  const show = (load = vi.fn(), modules: string[] = ["Leads"], next: string | null = null) => {
    render(
      <AuditLogScreen
        orgSlug="acme"
        first={{ entries: [entry({}), setting], next }}
        users={users}
        modules={modules}
        areas={AUDIT_AREAS.filter((area) => area !== "abm")}
        load={load}
      />,
    );
    return load;
  };

  it("offers only the settings it is given", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await userEvent.click(screen.getByRole("button", { name: /Entity/ }));
    const names = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(names).toContain("Settings: Users");
    expect(names).not.toContain("Settings: Account-Based Marketing");
  });

  it("names the setting or record of each change and links a record that still exists", () => {
    show();
    expect(screen.getByRole("link", { name: "First Lead" }).getAttribute("href")).toBe(
      "/crm/acme/tab/Leads/7",
    );
    const said = screen.getAllByRole("listitem").map((row) => row.textContent);
    expect(said[0]).toContain("Updated a Lead named First Lead");
    expect(said[1]).toContain("Added: Tags (Leads) - VIP");
    expect(screen.getByRole("heading", { name: "Tuesday, Dec 1, 2026" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "VIP" })).toBeNull();
  });

  it("puts the record before the verb in Turkish", async () => {
    render(
      <LanguageProvider language="tr">
        <AuditLogScreen
          orgSlug="acme"
          first={{ entries: [entry({}), entry({ id: "e3", action: "deleted" })], next: null }}
          users={users}
          modules={["Leads"]}
          areas={AUDIT_AREAS}
          load={vi.fn()}
        />
      </LanguageProvider>,
    );
    const said = (await screen.findAllByRole("listitem")).map((row) => row.textContent);
    expect(said[0]).toContain("Müşteri Adayı güncellendi: First Lead");
    expect(said[1]).toContain("Müşteri Adayı silindi: First Lead");
  });

  it("names a locked ready-made view in the language of the reader", async () => {
    const locked = { area: "list_views", action: "locked", targetId: "all-leads" } as const;
    render(
      <LanguageProvider language="tr">
        <AuditLogScreen
          orgSlug="acme"
          first={{
            entries: [entry({ ...locked, targetName: "All Leads", open: false })],
            next: null,
          }}
          users={users}
          modules={["Leads"]}
          areas={AUDIT_AREAS}
          load={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect((await screen.findByRole("listitem")).textContent).toContain(
      "Kilitlendi: Liste Görünümleri (Müşteri Adayları) - Tüm Müşteri Adayları",
    );
  });

  it("labels yesterday and keeps the actor first in the download sentence", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-28T12:00:00.000Z"));
      render(
        <LanguageProvider language="tr">
          <AuditLogScreen
            orgSlug="acme"
            first={{
              entries: [
                entry({
                  action: "downloaded",
                  area: "data_backup",
                  occurredAt: "2026-12-27T09:00:00.000Z",
                  targetName: "CSV",
                  open: false,
                  module: null,
                }),
              ],
              next: null,
            }}
            users={users}
            modules={["Leads"]}
            areas={AUDIT_AREAS}
            load={vi.fn()}
          />
        </LanguageProvider>,
      );
      expect(screen.getByRole("heading", { name: "Dün - Pazar, Ara 27, 2026" })).toBeTruthy();
      const row = screen.getByRole("listitem");
      expect(row.querySelector("strong")?.textContent).toBe("CSV");
      expect(row.textContent).toContain(
        "Example User CSV (Veri Yedeklemesi) dışa aktarma için indirme başlattı",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads every page again for the file, with the names as they are stored", async () => {
    const load = show(
      vi.fn(async (_filters, cursor) => ({
        entries: [entry({ actorName: "Stored Name" })],
        next: cursor ? null : "2",
      })),
    );
    await userEvent.click(screen.getByRole("button", { name: /Export/ }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledOnce());
    expect(load.mock.calls).toEqual([
      [{}, null, true],
      [{}, "2", true],
    ]);
    const [file] = saveBlob.mock.calls[0] as [Blob];
    const text = await file.text();
    expect(text.match(/Stored Name/g)).toHaveLength(2);
    expect(text).not.toContain("Example User");
  });

  it("asks again with the chosen filters and shows the answer", async () => {
    const load = show(vi.fn(async () => ({ entries: [setting], next: null })));
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await choose("Entity", "Settings: Tags");
    await waitFor(() =>
      expect(load).toHaveBeenLastCalledWith(
        expect.objectContaining({ entity: "setting:tags" }),
        null,
      ),
    );
    await waitFor(() => expect(screen.queryByText("First Lead")).toBeNull());
  });

  it("appends the next page and offers a retry when loading fails", async () => {
    const load = show(
      vi
        .fn()
        .mockResolvedValueOnce({ entries: [entry({ id: "e3", targetName: "Older" })], next: "c2" })
        .mockRejectedValueOnce(new Error("down")),
      ["Leads"],
      "c1",
    );
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Older")).toBeTruthy();
    expect(screen.getByText("First Lead")).toBeTruthy();
    expect(load).toHaveBeenLastCalledWith({}, "c1");
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be loaded");
  });

  it("tells a viewer without records why they are missing", () => {
    show(vi.fn(), []);
    expect(screen.getByText(/administrators only/)).toBeTruthy();
  });
});

describe("LoginHistoryScreen", () => {
  it("shows user, address, browser and result, and filters by result", async () => {
    const login: LoginEntry = {
      id: "l1",
      occurredAt: "2026-12-01T09:00:00.000Z",
      userId: "u1",
      userName: "Example User",
      outcome: "failed",
      ipAddress: "203.0.113.7",
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/133.0",
    };
    const load = vi.fn(async () => ({ entries: [], next: null }));
    render(
      <LoginHistoryScreen first={{ entries: [login], next: null }} users={users} load={load} />,
    );
    for (const name of ["203.0.113.7", "Firefox 133 on Windows", "Failed"])
      expect(screen.getByRole("cell", { name })).toBeTruthy();
    await choose("Result", "Successful");
    await waitFor(() =>
      expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "success" }), null),
    );
    expect(await screen.findByText("No sign-ins found.")).toBeTruthy();
  });
});
