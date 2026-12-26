import type { FunctionRun, FunctionSummary, StoredFunction } from "@crm/core/functions/model";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { FunctionFailures, ScheduleFailures } from "./failures";
import { FunctionEditor } from "./function-editor";
import { FunctionGallery } from "./function-gallery";
import { FunctionList } from "./function-list";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    saveFunctionDetails: vi.fn(),
    saveFunctionCode: vi.fn(),
    restoreFunction: vi.fn(),
    deleteFunction: vi.fn(),
    testFunction: vi.fn(),
    runFunctionsAgain: vi.fn(),
    loadFunctionRuns: vi.fn(),
    loadFunctionRun: vi.fn(),
    loadFunctionVersions: vi.fn(),
    loadFunctionVersion: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);

const stored: StoredFunction = {
  id: "fn",
  name: "Remind",
  apiName: "Remind",
  description: "",
  category: "automation",
  code: "return city",
  arguments: [{ name: "city", type: "string", value: "Bursa" }],
  version: 2,
  revision: 5,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "ada",
} as StoredFunction;
const run: FunctionRun = {
  id: "run",
  functionId: "fn",
  functionName: "Remind",
  version: null,
  source: "test",
  scheduleId: null,
  scheduleName: null,
  status: "done",
  reason: null,
  message: null,
  line: null,
  userId: "ada",
  record: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  finishedAt: "2026-12-01T09:00:01.000Z",
  computeMs: 12,
  retried: false,
  arguments: {},
  log: ["hello"],
  result: { city: "İzmir" },
  calls: 1,
  writes: 0,
};
const users = [{ id: "ada", name: "Ada" }];
const version = (number: number) => ({
  version: number,
  savedAt: "2026-12-01T09:00:00.000Z",
  savedBy: "ada",
  restoredFrom: null,
});

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  actions.loadFunctionRuns.mockResolvedValue({ ok: true, value: [run] });
  actions.loadFunctionVersions.mockResolvedValue({ ok: true, value: [version(3), version(2)] });
});
const show = (children: React.ReactNode, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={DEFAULT_FORMAT}>{children}</FormatProvider>
    </LanguageProvider>,
  );
const editor = (language: "en" | "tr" = "en", category = stored.category) =>
  show(
    <FunctionEditor
      orgSlug="acme"
      stored={{ ...stored, category }}
      uses={[]}
      runs={[]}
      versions={[version(2), version(1)]}
      users={users}
      modules={["Leads"]}
    />,
    language,
  );

it("shows the selected category's limits and distinguishes scheduled runs from editor tests", () => {
  editor("tr", "schedule");
  expect(screen.getByText(/toplam süresi 15 dakika/).textContent).toMatch(
    /120 saniye.*128 MB.*100\.000/,
  );
  expect(screen.getByText(/test çalıştırmasının toplam süresi 30 saniye/).textContent).toMatch(
    /10 saniye.*64 MB.*5\.000/,
  );
  expect(screen.getByText('crm.call("Api_Name", { city: "İzmir" })')).toBeTruthy();
  expect(screen.getByText("crm.users()")).toBeTruthy();
  expect(screen.getByText(/crm\.related\(/)).toBeTruthy();
  cleanup();
  editor("en");
  expect(screen.getByText(/One run has 30 seconds/).textContent).toMatch(
    /10 seconds.*64 MB.*5,000/,
  );
  expect(screen.queryByText(/A test from this editor/)).toBeNull();
});

it("makes a function with an API name taken from its name", async () => {
  const user = userEvent.setup();
  actions.saveFunctionDetails.mockResolvedValue({ ok: true, value: stored });
  show(<FunctionList orgSlug="acme" functions={[]} users={users} userId="ada" />);
  await user.click(screen.getByRole("button", { name: "Create Function" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("option", { name: /Python/ }).hasAttribute("disabled")).toBe(true);
  await user.type(dialog.getByLabelText("Name"), "Işık Hatırlat");
  expect(dialog.getByLabelText<HTMLInputElement>("API Name").value).toBe("Isik_Hatirlat");
  await user.selectOptions(dialog.getByLabelText("Category"), "schedule");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(actions.saveFunctionDetails).toHaveBeenCalledWith(
      "acme",
      { name: "Işık Hatırlat", apiName: "Isik_Hatirlat", description: "", category: "schedule" },
      undefined,
    ),
  );
  expect(router.push).toHaveBeenCalledWith("/crm/acme/settings/functions/fn");
});

it("finds functions, and says why one cannot be deleted", async () => {
  const user = userEvent.setup();
  actions.deleteFunction.mockResolvedValue({ ok: false, message: "In use.", fields: {} });
  const item: FunctionSummary = { ...stored, lastRun: null, used: true };
  show(
    <FunctionList
      orgSlug="acme"
      functions={[item, { ...item, id: "b", name: "İzin", apiName: "Izin" }]}
      users={users}
      userId="ada"
    />,
  );
  await user.type(screen.getByLabelText("Search functions"), "izin");
  expect(screen.queryByRole("link", { name: "Remind" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "More actions for İzin" }));
  await user.click(screen.getByRole("menuitem", { name: "Delete" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  expect((await screen.findByRole("alert")).textContent).toContain("In use.");
});

it("sorts, filters and views the list", async () => {
  const user = userEvent.setup();
  const item: FunctionSummary = { ...stored, lastRun: null, used: true };
  show(
    <FunctionList
      orgSlug="acme"
      functions={[item, { ...item, id: "b", name: "Alarm", used: false, category: "button" }]}
      users={users}
      userId="ada"
    />,
  );
  const names = () =>
    screen.getAllByRole("link", { name: /Remind|Alarm/ }).map(({ textContent }) => textContent);
  expect(screen.getByText("Total Functions 2")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Sort" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "name");
  await user.selectOptions(screen.getByRole("combobox", { name: "Direction" }), "up");
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(names()).toEqual(["Alarm", "Remind"]);
  await user.click(screen.getByRole("button", { name: "Filter" }));
  await user.selectOptions(screen.getByLabelText("Category"), "button");
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(names()).toEqual(["Alarm"]);
  await user.click(screen.getByRole("button", { name: "View All Functions" }));
  await user.click(screen.getByRole("option", { name: "Associated Functions" }));
  expect(screen.getByText("No function matches.")).toBeTruthy();
});

it("copies a ready function under a free API name", async () => {
  const user = userEvent.setup();
  actions.saveFunctionDetails.mockResolvedValue({ ok: true, value: stored });
  actions.saveFunctionCode.mockResolvedValue({ ok: true, value: stored });
  show(<FunctionGallery orgSlug="acme" taken={["days_between"]} />, "tr");
  await user.click(screen.getByRole("button", { name: /^İki tarih.*kullan/ }));
  expect(actions.saveFunctionDetails).toHaveBeenCalledWith(
    "acme",
    expect.objectContaining({ apiName: "Days_Between_2", category: "standalone" }),
  );
  expect(actions.saveFunctionCode).toHaveBeenCalledWith(
    "acme",
    "fn",
    expect.objectContaining({ code: expect.stringContaining("Math.round") }),
    5,
  );
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/crm/acme/settings/functions/fn"));
});

it("reads the names again when a copy was made without its code", async () => {
  actions.saveFunctionDetails.mockResolvedValue({ ok: true, value: stored });
  actions.saveFunctionCode.mockRejectedValue(new Error("offline"));
  show(<FunctionGallery orgSlug="acme" taken={[]} />, "tr");
  await userEvent.click(screen.getByRole("button", { name: /^İki tarih.*kullan/ }));
  await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  expect(router.push).not.toHaveBeenCalled();
});

it("runs what the editor holds with test values, without saving it", async () => {
  const user = userEvent.setup();
  actions.testFunction.mockResolvedValue({ ok: true, value: run });
  editor();
  await user.type(screen.getByLabelText("Code of the function"), " + 1");
  await user.click(screen.getByRole("button", { name: "Run" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/really changed/)).toBeTruthy();
  const city = dialog.getByLabelText("city (Text)");
  await user.clear(city);
  await user.type(city, "İzmir");
  await user.click(dialog.getByRole("button", { name: "Run" }));
  expect(actions.testFunction).toHaveBeenCalledWith(
    "acme",
    "fn",
    { code: "return city + 1", arguments: stored.arguments },
    { city: "İzmir" },
  );
  expect(await screen.findByText("hello")).toBeTruthy();
  expect(actions.saveFunctionCode).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /Details of the run/ })).toBeTruthy();
});

it("saves with the revision it started from, and names the argument that is wrong", async () => {
  const user = userEvent.setup();
  actions.saveFunctionCode.mockResolvedValueOnce({
    ok: false,
    message: "Invalid",
    fields: { "arguments.1.name": ["reserved"] },
  });
  editor("tr");
  const save = screen.getByRole("button", { name: "Kaydet" });
  expect(save.hasAttribute("disabled")).toBe(true);
  await user.click(screen.getByRole("button", { name: "Bağımsız değişken ekle" }));
  const second = within(screen.getByRole("group", { name: "Bağımsız değişken 2" }));
  await user.type(second.getByLabelText("Değişken adı"), "class");
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Bağımsız değişken 2: bu sözcüğün dilde özel bir anlamı var",
  );
  const list = [...stored.arguments, { name: "class", type: "string", value: null }];
  expect(actions.saveFunctionCode).toHaveBeenCalledWith(
    "acme",
    "fn",
    { code: "return city", arguments: list },
    5,
  );
  actions.saveFunctionCode.mockResolvedValueOnce({
    ok: true,
    value: { ...stored, arguments: list, version: 3, revision: 6 },
  });
  await user.click(save);
  expect(await screen.findByText("Sürüm 3 olarak kaydedildi.")).toBeTruthy();
});

it("restores an older version after asking", async () => {
  const user = userEvent.setup();
  actions.restoreFunction.mockResolvedValue({
    ok: true,
    value: { ...stored, code: "return 1", arguments: [], version: 3, revision: 6 },
  });
  editor();
  await user.click(screen.getByRole("button", { name: "Restore version 1" }));
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Restore" }),
  );
  await waitFor(() => expect(actions.restoreFunction).toHaveBeenCalledWith("acme", "fn", 1, 5));
  await waitFor(() =>
    expect(screen.getByLabelText<HTMLTextAreaElement>("Code of the function").value).toBe(
      "return 1",
    ),
  );
});

const failed = (values: Partial<FunctionRun>): FunctionRun => ({
  ...run,
  status: "failed",
  reason: "script_error",
  message: "city is not known",
  source: "schedule",
  scheduleId: "s",
  scheduleName: "Nightly",
  ...values,
});
const heads = () => screen.getAllByRole("columnheader").map(({ textContent }) => textContent);

it("lists failed functions with the reason, and says who they ran for in the details", async () => {
  const user = userEvent.setup();
  actions.loadFunctionRun.mockResolvedValue({ ok: true, value: failed({ version: 2 }) });
  show(
    <FunctionFailures
      orgSlug="acme"
      users={users}
      runs={[
        failed({ record: { module: "Leads", id: "7" } }),
        failed({ id: "b", functionName: "Count", message: "too many" }),
      ]}
    />,
  );
  expect(heads()).toEqual(["", "Name", "Entity", "Module", "Failed Time", "Reason", "Actions"]);
  expect(screen.getByRole("link", { name: "Record" }).getAttribute("href")).toContain("/7");
  await user.type(screen.getByRole("searchbox", { name: "Search failures" }), "not known");
  expect(screen.queryByRole("link", { name: "Count" })).toBeNull();
  await user.click(screen.getByRole("button", { name: /Details/i }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByText("Ada")).toBeTruthy();
  expect(dialog.getByText("Remind")).toBeTruthy();
});

it("starts chosen failures again, those that were not started before", async () => {
  const user = userEvent.setup();
  actions.runFunctionsAgain.mockResolvedValue({
    ok: true,
    value: { started: 1, secret: 1, repeated: 0 },
  });
  show(
    <FunctionFailures
      orgSlug="acme"
      users={users}
      runs={[
        failed({ id: "a" }),
        failed({ id: "b", functionName: "Count" }),
        failed({ id: "c", functionName: "Old", retried: true }),
      ]}
    />,
  );
  expect(screen.getByRole("button", { name: "Run Again" }).hasAttribute("disabled")).toBe(true);
  await user.click(screen.getByRole("checkbox", { name: "Select all failures" }));
  await user.click(screen.getByRole("button", { name: "Run Again (2)" }));
  expect(actions.runFunctionsAgain).toHaveBeenCalledWith("acme", ["a", "b"]);
  expect((await screen.findByRole("status")).textContent).toBe(
    "1 function was started again. 1 was left out: its secret values are not kept.",
  );
  expect(router.refresh).toHaveBeenCalled();
});

it("says so when older failures are left out", () => {
  const many = Array.from({ length: 200 }, (_, index) => failed({ id: String(index) }));
  const note = /Yalnızca en yeni 200 hata/;
  const { unmount } = show(
    <FunctionFailures orgSlug="acme" users={users} runs={many.slice(1)} />,
    "tr",
  );
  expect(screen.queryByText(note)).toBeNull();
  unmount();
  show(<FunctionFailures orgSlug="acme" users={users} runs={many} />, "tr");
  expect(screen.getByText(note)).toBeTruthy();
});

it("lists failed schedules and keeps one of them", async () => {
  const user = userEvent.setup();
  show(
    <ScheduleFailures
      orgSlug="acme"
      users={users}
      runs={[failed({}), failed({ id: "b", scheduleId: "w", scheduleName: "Weekly" })]}
    />,
    "tr",
  );
  expect(heads().slice(1, 4)).toEqual(["Zamanlama Adı", "Yürütme Zamanı", "Yanıt Mesajı"]);
  expect(screen.getByRole("heading", { name: "Programlar" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /Program/ }));
  await user.click(await screen.findByRole("option", { name: "Weekly" }));
  expect(screen.getByRole("link", { name: "Weekly" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Nightly" })).toBeNull();
});
