import { sql } from "drizzle-orm";
import { isUuid, rowsOf } from "../approvals/shared";
import type { ClientScripts } from "../client-code/scripts";
import { errorText, NotFoundError, ValidationError } from "../errors";
import { isFunctionAdmin, parseInput } from "../functions/service";
import { type OrgContext, withOrg } from "../tenancy";
import {
  COMMAND_LIMITS,
  type CommandWindowState,
  commandKeysSchema,
  commandWindowChangeSchema,
  keysClash,
  WINDOW_KEYS,
} from "./model";

export * from "./model";

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

/** What each person keeps for the command window; every statement names the person. */
export class CommandWindow {
  constructor(private readonly scripts: Pick<ClientScripts, "commands">) {}

  async read(ctx: OrgContext): Promise<CommandWindowState> {
    const [offered, manages] = await Promise.all([
      this.scripts.commands(ctx),
      isFunctionAdmin(ctx),
    ]);
    return withOrg(ctx, async (tx) => {
      const [state] = rowsOf(
        await tx.execute(sql`SELECT recent, shortcuts FROM command_window_state
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}`),
      );
      const keys = new Map(
        rowsOf(
          await tx.execute(sql`SELECT script_id, keys FROM command_shortcuts
            WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}`),
        ).map((row) => [String(row.script_id), String(row.keys)]),
      );
      return {
        shortcuts: state?.shortcuts !== false,
        recent: listOf(state?.recent),
        commands: offered.map((command) => ({ ...command, keys: keys.get(command.id) ?? null })),
        manages,
      };
    });
  }

  /** Turns the shortcuts on or off, or puts a command on top of the recent ones. */
  async change(ctx: OrgContext, raw: unknown): Promise<void> {
    const { shortcuts, used } = parseInput(commandWindowChangeSchema, raw);
    await withOrg(ctx, async (tx) => {
      await tx.execute(sql`INSERT INTO command_window_state (organization_id, user_id)
        VALUES (${ctx.orgId}, ${ctx.userId}) ON CONFLICT DO NOTHING`);
      if (shortcuts !== undefined)
        await tx.execute(sql`UPDATE command_window_state SET shortcuts = ${shortcuts}
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}`);
      if (used === undefined) return;
      const [row] = rowsOf(
        await tx.execute(sql`SELECT recent FROM command_window_state
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId} FOR UPDATE`),
      );
      const recent = [used, ...listOf(row?.recent).filter((id) => id !== used)];
      await tx.execute(sql`UPDATE command_window_state
        SET recent = ${JSON.stringify(recent.slice(0, COMMAND_LIMITS.recent))}::jsonb
        WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}`);
    });
  }

  /** Gives a command keys of the person's own, or takes them away with null. */
  async setKeys(ctx: OrgContext, commandId: string, raw: unknown): Promise<string | null> {
    const { keys } = parseInput(commandKeysSchema, raw);
    if (
      !isUuid(commandId) ||
      !(await this.scripts.commands(ctx)).some(({ id }) => id === commandId)
    )
      throw new NotFoundError(errorText("commandGone", "This command is not available any more."));
    return withOrg(ctx, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`command_keys:${ctx.orgId}:${ctx.userId}`}, 0))`,
      );
      await tx.execute(sql`DELETE FROM command_shortcuts WHERE organization_id = ${ctx.orgId}
        AND user_id = ${ctx.userId} AND script_id = ${commandId}`);
      if (keys === null) return null;
      const others = rowsOf(
        await tx.execute(sql`SELECT keys FROM command_shortcuts
          WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}`),
      ).map((row) => String(row.keys));
      if ([WINDOW_KEYS, ...others].some((other) => keysClash(keys, other)))
        throw new ValidationError({
          keys: [
            errorText(
              "commandKeysTaken",
              "These keys are part of another shortcut. Choose other keys.",
            ),
          ],
        });
      await tx.execute(sql`INSERT INTO command_shortcuts (organization_id, user_id, script_id, keys)
        VALUES (${ctx.orgId}, ${ctx.userId}, ${commandId}, ${keys})`);
      return keys;
    });
  }
}
