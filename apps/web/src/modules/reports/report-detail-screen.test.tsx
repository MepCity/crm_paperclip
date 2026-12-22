import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ReportDetailScreen } from "./report-detail-screen";

afterEach(cleanup);

it("shows a finished text table, reloads it and offers no control without a function", async () => {
  const getReport = vi.fn(async () => ({
    id: "summary",
    name: "Summary",
    updatedAt: new Date().toISOString(),
    headings: ["Name", "Count"],
    rows: [["Spring", "3"]],
  }));
  render(<ReportDetailScreen orgSlug="org" reportId="summary" port={{ getReport }} />);
  expect(await screen.findByRole("cell", { name: "Spring" })).toBeTruthy();
  expect(document.querySelector("[aria-disabled=true]")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Refresh report" }));
  expect(getReport).toHaveBeenCalledTimes(2);
});

it("says when the report cannot be read or does not exist", async () => {
  const port = { getReport: vi.fn().mockRejectedValueOnce(new Error("private")) };
  render(<ReportDetailScreen orgSlug="org" reportId="x" port={port} />);
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Reports could not be loaded.".replace("Reports", "Report"),
  );
  cleanup();
  render(<ReportDetailScreen orgSlug="org" reportId="x" port={port} initialReport={null} />);
  expect(screen.getByRole("alert").textContent).toBe("Report not found.");
});
