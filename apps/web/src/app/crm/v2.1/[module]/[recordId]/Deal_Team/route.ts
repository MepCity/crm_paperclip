import { type OrgContext, userNameMap } from "@crm/core";
import { NotFoundError, ValidationError } from "@crm/core/errors";
import { DEAL_TEAM_MODULE, type DealTeamService, SPLIT_KINDS } from "@crm/core/records/deal-team";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { parseBody } from "@/lib/api/wire/chat";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

type Params = { module: string; recordId: string };
const text = z.string().max(100);
/** The service checks the values and says what is wrong with them. */
const share = z.strictObject({ by: text, value: z.number() }).nullable().optional();
const member = z.strictObject({
  ...{ user: text, role: text, access: text },
  ...{ revenue: share, overlay: share },
});
const added = z.union([
  z.strictObject({ members: z.array(member).min(1).max(50) }),
  z.strictObject({ preferred: z.literal(true) }),
]);

function teams(ctx: OrgContext, { module }: Params): DealTeamService {
  const service = getRecordService(ctx).dealTeams;
  if (module !== DEAL_TEAM_MODULE || !service) throw new NotFoundError();
  return service;
}

/** The team of a deal and its shares as they are right now, with what the viewer may change. */
export const GET = apiRoute<Params>(
  async ({ ctx, params }) => {
    // A record that is not visible is not found, with the feature on or off.
    await getRecordService(ctx).get(params.module, params.recordId);
    if (params.module !== DEAL_TEAM_MODULE) return { Deal_Team: null };
    const team = await teams(ctx, params).of(params.recordId);
    if (!team) return { Deal_Team: null };
    const names = await userNameMap(ctx);
    const people = new Set([...team.lines.map(({ user }) => user), ...team.candidates]);
    return {
      Deal_Team: {
        ...team,
        people: [...people]
          .flatMap((id) => {
            const name = names.get(id);
            return name ? [{ id, name }] : [];
          })
          .sort((a, b) => a.name.localeCompare(b.name)),
      },
    };
  },
  { permission: { module: "$module", action: "view" } },
);

/**
 * Changes need the permission to manage teams and an editable deal besides, which the service asks
 * for. This one adds members, all of them or none, or the preferred team of the caller.
 */
export const POST = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    const body = await parseBody(request, added);
    const service = teams(ctx, params);
    if ("preferred" in body) return { added: await service.addPreferred(params.recordId) };
    await service.add(params.recordId, body.members as never);
    return { added: body.members.length };
  },
  { permission: { module: "$module", action: "edit" } },
);

export const PUT = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    await teams(ctx, params).change(params.recordId, (await parseBody(request, member)) as never);
    return { status: "success" };
  },
  { permission: { module: "$module", action: "edit" } },
);

/** Takes a member out of the team, or with `split` out of that split alone. */
export const DELETE = apiRoute<Params>(
  async ({ ctx, params, request }) => {
    const query = new URL(request.url).searchParams;
    const wanted = query.get("split");
    const split = SPLIT_KINDS.find((kind) => kind === wanted);
    if (wanted !== null && !split) throw new ValidationError({ split: ["Unknown split."] });
    await teams(ctx, params).remove(params.recordId, query.get("user") ?? "", split);
    return { status: "success" };
  },
  { permission: { module: "$module", action: "edit" } },
);
