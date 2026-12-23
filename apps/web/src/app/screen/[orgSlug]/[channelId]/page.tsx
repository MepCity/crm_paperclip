import { isAppError } from "@crm/core/errors";
import { idleLimit } from "@crm/core/security";
import { notFound } from "next/navigation";
import { IdleSignOut } from "@/components/shell/idle-sign-out";
import { FormatProvider } from "@/lib/format-context";
import { loadUserFormat } from "@/lib/format-settings";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext, requireUser } from "@/lib/session";
import { ChannelScreen } from "@/modules/motivator/channel-screen";
import { motivator } from "@/server/motivator";

export const generateMetadata = titleMetadata("shell.motivator");

/**
 * A channel of Motivator on a screen of its own, without the menus. Only signed-in people it is
 * shared with can open it; it has no public address (ADR 0042).
 */
export default async function ChannelPage({
  params,
}: {
  params: Promise<{ orgSlug: string; channelId: string }>;
}) {
  const { orgSlug, channelId } = await params;
  const user = await requireUser(`/screen/${orgSlug}/${channelId}`);
  const ctx = await requireOrgContext(orgSlug);
  const [channel, format, idleMinutes] = await Promise.all([
    motivator()
      .channel(ctx, channelId)
      .catch((error: unknown) => {
        if (isAppError(error) && error.code === "not_found") notFound();
        throw error;
      }),
    loadUserFormat(ctx),
    idleLimit(user.id),
  ]);
  return (
    <FormatProvider format={format}>
      {idleMinutes ? <IdleSignOut minutes={idleMinutes} /> : null}
      <ChannelScreen orgSlug={orgSlug} initial={channel} />
    </FormatProvider>
  );
}
