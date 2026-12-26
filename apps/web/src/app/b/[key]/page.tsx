import { headers } from "next/headers";
import { PageLanguage } from "@/i18n/language";
import { visitorLanguage } from "@/lib/public-language";
import { PublicBooking } from "@/modules/calendar-booking/public-booking";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

function colour(value: string | undefined) {
  return value && /^[\da-f]{6}$/i.test(value) ? `#${value}` : undefined;
}

export default async function PublicBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ theme?: string; color?: string; background?: string }>;
}) {
  const { key } = await params;
  const language = visitorLanguage((await headers()).get("accept-language"));
  const appearance = await searchParams;
  return (
    <PageLanguage language={language}>
      <PublicBooking
        publicKey={key}
        language={language}
        appearance={{
          theme: appearance.theme === "dark" ? "dark" : "light",
          color: colour(appearance.color),
          background: colour(appearance.background),
        }}
      />
    </PageLanguage>
  );
}
