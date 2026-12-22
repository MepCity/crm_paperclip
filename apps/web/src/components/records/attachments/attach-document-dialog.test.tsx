// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { createFixtureDocumentsPort } from "@/modules/documents/fixture-port";
import { AttachDocumentDialog } from "./attach-document-dialog";

vi.mock("@/lib/api/client/provider", () => ({ useOrgSlug: () => "acme" }));
afterEach(cleanup);

test("attaches the picked documents and keeps the ones that failed", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  const onAttach = vi
    .fn<(id: string) => Promise<void>>()
    .mockResolvedValueOnce()
    .mockRejectedValueOnce(new Error("gone"))
    .mockResolvedValueOnce();
  render(
    <AttachDocumentDialog
      port={createFixtureDocumentsPort()}
      onAttach={onAttach}
      onClose={onClose}
    />,
  );
  // Files that are already on records are not offered again.
  await screen.findByRole("button", { name: "Projects" });
  expect(screen.queryByRole("button", { name: "My Folders" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Projects" }));
  await user.click(await screen.findByRole("checkbox", { name: "Price list.pdf" }));
  await user.click(screen.getByRole("button", { name: "Proposals" }));
  await user.click(await screen.findByRole("checkbox", { name: "Draft proposal.docx" }));
  await user.click(screen.getByRole("button", { name: "Attach 2 files" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Draft proposal.docx");
  expect(onClose).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Attach 1 file" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onAttach.mock.calls).toEqual([["d1"], ["d2"], ["d2"]]);
});
