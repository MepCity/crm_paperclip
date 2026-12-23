import path from "node:path";
import { backupInstallation } from "./installation/backup";
import {
  fromHere,
  megabytes,
  openInstallation,
  readArguments,
  runCommand,
} from "./installation/command";
import { contentsOf } from "./installation/format";
import { repositoryRoot, storageRoots } from "./installation/settings";

const args = readArguments(process.argv.slice(2), ["--to"], []);
if (!args) {
  console.error("Usage: pnpm installation:backup [--to <folder>]");
  process.exit(1);
}

await runCommand(async () => {
  const to = args.get("--to");
  const installation = await openInstallation("read");
  try {
    const { folder, manifest } = await backupInstallation({
      to: to ? fromHere(to) : path.join(repositoryRoot, ".data/installation-backups"),
      databaseUrl: installation.databaseUrl,
      roots: storageRoots(process.env),
      env: process.env,
      log: console.log,
    });
    const rows = manifest.tables.reduce((sum, table) => sum + table.rows, 0);
    const bytes = [...contentsOf(manifest)].reduce((sum, [, file]) => sum + file.size, 0);
    const { attachments = [], backups = [], exports = [] } = manifest.files;
    console.log(`\nBackup:    ${folder}`);
    console.log(`Database:  ${rows} rows in ${manifest.tables.length} tables`);
    console.log(
      `Files:     ${attachments.length} stored files, ${backups.length} archives, ${exports.length} exports`,
    );
    console.log(`Size:      ${megabytes(bytes)}`);
    console.log("\nNot in the backup, keep these values in a safe place of their own:");
    for (const { name, kind, set, note } of manifest.settings)
      if (kind === "secret" && set) console.log(`  ${name}: ${note}`);
    if (!manifest.keyChecks.some(({ setting }) => setting === "APP_SECRET"))
      console.error(
        "\nWarning: APP_SECRET is not set here, so a restore cannot check that it has the right one.",
      );
    for (const { root, path: name, problem } of manifest.fileProblems)
      console.error(
        `Warning: ${root}/${name} ${problem === "missing" ? "is missing on the disk" : "has another content than when it was stored"}`,
      );
  } finally {
    await installation.stop();
  }
});
