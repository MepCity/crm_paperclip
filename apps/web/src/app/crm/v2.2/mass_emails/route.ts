import { apiRoute } from "@/lib/api/server";
import { readMailJson } from "@/server/mail/write";
import { createMassMail, listMassMails } from "@/server/mass-mail/service";

export const dynamic = "force-dynamic";
const massEmail = { moduleList: "massEmail", module: "$module" } as const;

/** The mass e-mails of `?module=` and how many messages may still leave today. */
export const GET = apiRoute(({ ctx, query }) => listMassMails(ctx, query.module ?? ""), {
  permission: massEmail,
});

export const POST = apiRoute(
  async ({ ctx, query, request }) => ({
    data: await createMassMail(ctx, query.module ?? "", await readMailJson(request)),
  }),
  { permission: massEmail },
);
