import { defaultLanguage } from "@crm/core/default-language";
import { parseInput } from "@crm/core/errors";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";

import { unsubscribePage } from "@/lib/unsubscribe-html";
import { readMailJson } from "@/server/mail/write";
import { readSavedLanguage } from "@/server/personal-settings/language";

export const dynamic = "force-dynamic";

const body = z.strictObject({
  pageText: z.string().max(2000),
  doneText: z.string().max(2000),
});

/** The two pages a visitor will see, with unsaved text. Nothing is stored. */
export const POST = apiRoute(
  async ({ ctx, request }) => {
    const { pageText, doneText } = parseInput(body, await readMailJson(request));
    const language = (await readSavedLanguage(ctx.userId)) ?? defaultLanguage();
    const organization = ctx.orgName;
    return {
      data: {
        page: unsubscribePage(language, "ask", { organization, text: pageText }),
        done: unsubscribePage(language, "done", { organization, text: doneText }),
      },
    };
  },
  { permission: { admin: "emailSettings" } },
);
