"use client";

import { MAX_BUTTON_NAME } from "@crm/core/custom-actions/limits";
import type { Kiosk, KioskPlace } from "@crm/core/kiosks/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { placeKiosk, removeKioskPlace } from "./actions";
import { Problem } from "./controls";
import type { KioskResult, Named } from "./types";

/** Where the kiosk opens from, and for whom. Changes count at once, without publishing. */
export function PlacesPanel({
  orgSlug,
  kiosk,
  places: first,
  profiles,
}: {
  orgSlug: string;
  kiosk: Pick<Kiosk, "id" | "name" | "module" | "enabled">;
  places: readonly KioskPlace[];
  profiles: readonly Named[];
}) {
  const t = useUiTranslations();
  const [places, setPlaces] = useState(first);
  const kind = kiosk.module ? "record" : "home";
  const place = places.find((item) => item.kind === kind);
  // On a record page it is a custom button, whose name is shorter.
  const longest = kiosk.module ? MAX_BUTTON_NAME : 100;
  const [title, setTitle] = useState(place?.title ?? kiosk.name.slice(0, longest));
  const [profileIds, setProfileIds] = useState<readonly string[]>(
    place?.profileIds ?? profiles.map(({ id }) => id),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<KioskResult<unknown> | null>(null);

  async function run(work: () => Promise<KioskResult<KioskPlace[]>>, done: string) {
    setBusy(true);
    setMessage("");
    const answer = await work().catch(
      (): KioskResult<KioskPlace[]> => ({ ok: false, message: t("common.error") }),
    );
    setBusy(false);
    setResult(answer);
    if (!answer.ok) return;
    setPlaces(answer.value);
    setMessage(done);
  }
  const buttons = places.filter((item) => item.kind === "button");
  return (
    <section aria-label={t("kiosks.places")} className="space-y-3">
      <h4 className="font-semibold text-md text-text">{t("kiosks.places")}</h4>
      <p className="text-sm text-text-muted">
        {t(kiosk.module ? "kiosks.recordPlace" : "kiosks.homePlace")} {t("kiosks.otherPlaces")}
      </p>
      <Problem result={result} />
      {kiosk.enabled ? (
        <>
          <Labeled label={t("kiosks.placeTitle")}>
            <input
              className={controlClass}
              maxLength={longest}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Labeled>
          <fieldset className="space-y-1 text-md text-text">
            <legend className="mb-1 text-sm text-text-muted">{t("kiosks.placeProfiles")}</legend>
            {profiles.map(({ id, name }) => (
              <label key={id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={profileIds.includes(id)}
                  onChange={(event) =>
                    setProfileIds(
                      event.target.checked
                        ? [...profileIds, id]
                        : profileIds.filter((other) => other !== id),
                    )
                  }
                />
                {accessName(name, t)}
              </label>
            ))}
          </fieldset>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              isDisabled={busy || !title.trim()}
              onPress={() =>
                void run(
                  () => placeKiosk(orgSlug, kiosk.id, { kind, title, profileIds: [...profileIds] }),
                  t("kiosks.placed"),
                )
              }
            >
              {t(place ? "kiosks.updatePlace" : "kiosks.addPlace")}
            </Button>
            {place && (
              <Button
                variant="ghost"
                size="sm"
                isDisabled={busy}
                onPress={() =>
                  void run(
                    () => removeKioskPlace(orgSlug, kiosk.id, place.id),
                    t("kiosks.unplaced"),
                  )
                }
              >
                {t("kiosks.removePlace")}
              </Button>
            )}
          </div>
        </>
      ) : (
        <p className="text-sm text-text">{t("kiosks.placeNeedsPublish")}</p>
      )}
      {buttons.length > 0 && (
        <p className="text-sm text-text-muted">
          {t("kiosks.onButtons", { names: buttons.map((item) => item.title).join(", ") })}
        </p>
      )}
      <p role="status" className="text-sm text-text">
        {message}
      </p>
    </section>
  );
}
