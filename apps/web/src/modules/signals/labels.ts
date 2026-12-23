import { isBuiltInSignal, type SignalSource, serviceOf } from "@crm/core/signals/model";
import type { useUiTranslations } from "@/i18n/client-provider";

type Translate = ReturnType<typeof useUiTranslations>;
type Custom = { label: string; service: string } | null;

export const signalName = (t: Translate, source: SignalSource, custom: Custom): string =>
  custom?.label ?? (isBuiltInSignal(source) ? t(`signals.names.${source}`) : t("signals.unknown"));

export const signalService = (t: Translate, source: SignalSource, custom: Custom): string =>
  custom?.service ??
  (isBuiltInSignal(source) ? t(`signals.services.${serviceOf(source)}`) : t("signals.unknown"));
