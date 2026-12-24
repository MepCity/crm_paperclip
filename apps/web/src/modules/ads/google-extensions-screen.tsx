"use client";

import { Button } from "@/components/ui/button";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";
import { LocalAdsManager } from "./local-ads-manager";

const TABS = ["contacts", "calendar", "ads", "chat"] as const;
/** The own campaign manager is not part of this page; true brings it back under Google Ads. */
const LOCAL_ADS_SHOWN: boolean = false;

/** The four connections to a Google account; none of them exists yet. */
export function GoogleExtensionsScreen({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  return (
    <section
      aria-label={t("modules.googleExtensions.title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <Tabs>
        <TabList aria-label={t("modules.googleExtensions.title")}>
          {TABS.map((id) => (
            <Tab key={id} id={id}>
              {t(`modules.googleExtensions.tabs.${id}`)}
            </Tab>
          ))}
        </TabList>
        {TABS.map((id) => (
          <TabPanel key={id} id={id}>
            <div className="max-w-3xl space-y-3 py-4">
              <h2 className="text-xl font-semibold text-text">
                {t(
                  id === "ads"
                    ? "modules.googleExtensions.adsTitle"
                    : `modules.googleExtensions.tabs.${id}`,
                )}
              </h2>
              <p className="text-md text-text-muted">{t(`modules.googleExtensions.about.${id}`)}</p>
              <p className="text-md text-text-muted">{t("modules.googleExtensions.notYet")}</p>
              <Button isDisabled>
                {t(
                  id === "ads"
                    ? "modules.googleExtensions.start"
                    : "modules.googleExtensions.authenticate",
                )}
              </Button>
            </div>
            {id === "ads" && LOCAL_ADS_SHOWN ? <LocalAdsManager orgSlug={orgSlug} /> : null}
          </TabPanel>
        ))}
      </Tabs>
    </section>
  );
}
