"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { DeleteMacroDialog } from "./macro-manage-screen";
import { MacroPageFrame, type MacroPageProps, useMacroPage } from "./macro-page";
import { MacroCards } from "./macro-steps";
import type { MacroDetail } from "./port";

/** One macro to read, with the buttons to change and delete it. */
export function MacroViewScreen({ id, ...props }: MacroPageProps & { id: string }) {
  const t = useUiTranslations();
  const { port, messageOf, path, go } = useMacroPage(props);
  const [found, setFound] = useState<{ macro: MacroDetail; canCreate: boolean } | null>(null);
  const [error, setError] = useState("");
  const [isRemoving, setIsRemoving] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([port.get(id), port.list()]).then(
      ([macro, { canCreate }]) => live && setFound({ macro, canCreate }),
      (failure) => live && setError(messageOf(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, id, messageOf]);
  const macro = found?.macro;
  return (
    <MacroPageFrame
      title={t("macros.view.title")}
      back={{ href: path(), label: t("macros.view.back") }}
      actions={
        <>
          {macro?.canDelete ? (
            <Button
              variant="secondary"
              className="border-danger! text-danger!"
              onPress={() => setIsRemoving(true)}
            >
              {t("macros.list.delete")}
            </Button>
          ) : null}
          {macro?.isMine && found?.canCreate ? (
            <Button onPress={() => go(id, "edit")}>{t("macros.list.edit")}</Button>
          ) : null}
        </>
      }
    >
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {!macro && !error ? <Spinner /> : null}
      {macro ? (
        <>
          <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-3">
            <dt className="text-text-muted">{t("macros.form.name")}</dt>
            <dd>{macro.name}</dd>
            <dt className="text-text-muted">{t("macros.form.description")}</dt>
            <dd className="whitespace-pre-wrap">{macro.description || "-"}</dd>
          </dl>
          <h2 className="text-lg font-semibold text-text-strong">{t("macros.form.actions")}</h2>
          <MacroCards module={props.module} steps={macro.steps} />
        </>
      ) : null}
      {macro && isRemoving ? (
        <DeleteMacroDialog
          macro={macro}
          port={port}
          messageOf={messageOf}
          onClose={() => setIsRemoving(false)}
          onDeleted={() => go()}
        />
      ) : null}
    </MacroPageFrame>
  );
}
