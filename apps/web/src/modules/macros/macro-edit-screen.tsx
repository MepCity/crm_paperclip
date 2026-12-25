"use client";

import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { MacroForm } from "./macro-form";
import { MacroPageFrame, type MacroPageProps, useMacroPage } from "./macro-page";
import type { MacroDetail } from "./port";

/** Makes a macro, or changes the one of `id`. */
export function MacroEditScreen({ id, ...props }: MacroPageProps & { id?: string }) {
  const t = useUiTranslations();
  const { port, messageOf, path, go } = useMacroPage(props);
  const [macro, setMacro] = useState<MacroDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!id) return;
    let live = true;
    port.get(id).then(
      (found) => {
        if (!live) return;
        // Only its creator is told what to change.
        if (found.input) setMacro(found);
        else setError(t("macros.form.notYours"));
      },
      (failure) => live && setError(messageOf(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, id, messageOf, t]);
  if (id && !macro)
    return (
      <MacroPageFrame
        title={t("macros.form.editTitle")}
        back={{ href: path(), label: t("macros.view.back") }}
      >
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : (
          <Spinner />
        )}
      </MacroPageFrame>
    );
  return (
    <MacroForm
      orgSlug={props.orgSlug}
      port={port}
      module={props.module}
      {...(macro ? { macro } : {})}
      messageOf={messageOf}
      onCancel={() => (id ? go(id) : go())}
      onSaved={(saved) => (id ? go(saved) : go())}
    />
  );
}
