import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { tasksScreenDefinition } from "@/modules/tasks/definition";
import { render } from "@/test/render";
import { RecordDetailScreen } from "./record-detail-screen";

const fetchSeries = vi.hoisted(() => vi.fn());
vi.mock("../series/use-series", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchSeries,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});
afterEach(cleanup);

test("Delete stops with a message while it is unknown whether later occurrences exist", async () => {
  const ctx = {
    orgId: "detail-series-check",
    orgSlug: "detail-series",
    orgName: "Detail Series",
    userId: "detail-author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const task = await fixture.create("Tasks", { Owner: ctx.userId, Subject: "Weekly check" });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [{ userId: ctx.userId, name: "Author", email: "a@example.test" }],
  });
  const path = () => "/x";
  render(
    <ToastProvider>
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <RecordDetailScreen
          orgSlug={ctx.orgSlug}
          recordId={task.id}
          definition={tasksScreenDefinition}
          paths={{ defaultList: path, record: path, edit: path, clone: path, merge: path }}
        />
      </ApiProvider>
    </ToastProvider>,
  );
  const user = userEvent.setup();
  const chooseDelete = async () => {
    await user.click(await screen.findByRole("button", { name: "More Options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
  };
  fetchSeries.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await chooseDelete();
  expect(await screen.findByText(/^Nothing was changed/)).toBeTruthy();
  expect(screen.queryByRole("alertdialog", { name: /Delete/ })).toBeNull();
  // The next try gets its answer: later occurrences exist, so the question names them.
  fetchSeries.mockResolvedValueOnce({ seriesId: "s", rule: "FREQ=WEEKLY", upcoming: 2 });
  await chooseDelete();
  expect(await screen.findByRole("button", { name: "This and the later ones" })).toBeTruthy();
});
