import { fromHere, openInstallation, readArguments, runCommand } from "./installation/command";
import { checkBackup } from "./installation/format";
import { restoreInstallation } from "./installation/restore";
import { storageRoots } from "./installation/settings";

const args = readArguments(
  process.argv.slice(2),
  ["--from"],
  ["--check", "--replace", "--without-keys"],
);
const from = args?.get("--from");
if (!args || !from) {
  console.error(
    "Usage: pnpm installation:restore --from <backup folder> [--check | --replace] [--without-keys]",
  );
  process.exit(1);
}

await runCommand(async () => {
  if (args.has("--check")) {
    const manifest = await checkBackup(fromHere(from));
    console.log(`The backup of ${manifest.snapshotAt} is complete and unchanged.`);
    return;
  }
  const installation = await openInstallation("replace");
  try {
    const { manifest, setAside, lostKeys } = await restoreInstallation({
      from: fromHere(from),
      databaseUrl: installation.databaseUrl,
      roots: storageRoots(process.env),
      env: process.env,
      replace: args.has("--replace"),
      withoutKeys: args.has("--without-keys"),
      log: console.log,
    });
    const rows = manifest.tables.reduce((sum, table) => sum + table.rows, 0);
    console.log(`\nRestored the state of ${manifest.snapshotAt} and compared it with the backup:`);
    console.log(`  ${rows} rows in ${manifest.tables.length} tables, content the same`);
    console.log(
      `  ${manifest.migrations.length} migrations, rights and row level security the same`,
    );
    console.log(`  ${manifest.files.attachments?.length ?? 0} stored files, checksums the same`);
    console.log(
      `  ${manifest.files.backups?.length ?? 0} Data Backup archives, checksums the same`,
    );
    console.log(`  ${manifest.files.exports?.length ?? 0} exported files, checksums the same`);
    if (setAside.length) console.log(`Former data, delete it yourself: ${setAside.join(", ")}`);
    if (lostKeys.length)
      console.error(`Warning: secrets sealed with ${lostKeys.join(", ")} cannot be opened.`);
    for (const { root, path } of manifest.fileProblems)
      console.error(`Warning: ${root}/${path} was already missing or damaged before the backup.`);
    const unset = manifest.settings.filter(({ name, set }) => set && !process.env[name]?.trim());
    if (unset.length)
      console.log(
        `Set in the old installation but not here: ${unset.map((s) => s.name).join(", ")}`,
      );
    console.log(
      "\nBefore the first start, read docs/ops/backup-and-restore.md: scheduled work resumes.",
    );
  } finally {
    await installation.stop();
  }
});
