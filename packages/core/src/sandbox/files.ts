import { rm } from "node:fs/promises";
import path from "node:path";
import { defaultAttachmentsRoot } from "../attachments/local-disk-blob-store";
import { defaultBackupsRoot } from "../data-admin/backup";
import { defaultExportsRoot } from "../transfer/disk-export-files";

const ORGANIZATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Removes the folders of an organization that no longer exists: attachments and exports. */
export async function dropOrganizationFiles(orgId: string): Promise<void> {
  // The name becomes part of a path that is deleted with everything in it.
  if (!ORGANIZATION.test(orgId)) throw new Error("Invalid organization id.");
  const attachments = defaultAttachmentsRoot();
  for (const root of [
    attachments,
    path.join(attachments, ".staging"),
    defaultExportsRoot(),
    defaultBackupsRoot(),
  ])
    await rm(
      path.join(/* turbopackIgnore: true */ path.resolve(/* turbopackIgnore: true */ root), orgId),
      {
        recursive: true,
        force: true,
      },
    );
}
