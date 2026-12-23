import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { GameScreen } from "@/modules/motivator/game-screen";
import { motivator } from "@/server/motivator";

export const generateMetadata = titleMetadata("shell.motivator");

export default async function GamePage({
  params,
}: {
  params: Promise<{ orgSlug: string; gameId: string }>;
}) {
  const { orgSlug, gameId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const [game, currency] = await Promise.all([
    motivator()
      .game(ctx, gameId)
      .catch((error: unknown) => {
        if (isAppError(error) && error.code === "not_found") notFound();
        throw error;
      }),
    getRecordService(ctx).getHomeCurrency(),
  ]);
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.motivator")} />
      <GameScreen orgSlug={orgSlug} game={game} currency={currency.isoCode} />
    </>
  );
}
