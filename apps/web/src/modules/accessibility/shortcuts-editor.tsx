"use client";

import { Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDisplay } from "@/components/display/display-provider";
import { useActionName, useTabNames } from "@/components/display/shortcut-names";
import { Keys, useShortcutGroups } from "@/components/display/shortcuts-dialog";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { clashesWithCommands, useCommandKeys } from "@/lib/display/command-keys";
import {
  conflictOf,
  isReserved,
  keysInUse,
  MOST_TABS,
  NEVER_EMPTY,
  pressOf,
  STANDARD_KEYS,
} from "@/lib/display/shortcuts";

/** A pause after the last key ends the entry. */
const DONE_AFTER_MS = 1200;

/** Takes one to three keys, pressed one after the other. */
function KeyCapture({
  label,
  onDone,
  onCancel,
}: {
  label: string;
  onDone: (keys: string) => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const [pressed, setPressed] = useState<string[]>([]);
  const box = useRef<HTMLButtonElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => box.current?.focus(), []);
  useEffect(() => {
    if (!pressed.length) return;
    const timer = setTimeout(
      () => done.current(pressed.join(" ")),
      pressed.length === 3 ? 0 : DONE_AFTER_MS,
    );
    return () => clearTimeout(timer);
  }, [pressed]);
  return (
    <button
      ref={box}
      type="button"
      aria-label={`${label}: ${t("display.shortcut.press")}`}
      title={t("display.shortcut.pressHint")}
      className="min-w-48 rounded-md border border-primary bg-surface px-3 py-1 text-left text-sm text-text outline-none ring-2 ring-focus-ring"
      onBlur={() => (pressed.length ? done.current(pressed.join(" ")) : onCancel())}
      onKeyDown={(event) => {
        if (event.key === "Tab") return;
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
        if (event.key === "Escape") onCancel();
        else {
          const press = pressOf(event.nativeEvent);
          if (press && !event.repeat) setPressed((now) => [...now, press].slice(0, 3));
        }
      }}
    >
      {pressed.length ? <Keys keys={pressed.join(" ")} /> : t("display.shortcut.press")}
    </button>
  );
}

/** The person's own keys for each action, and the tabs that have some. */
export function ShortcutsEditor() {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  const groups = useShortcutGroups();
  const name = useActionName();
  const tabs = useTabNames();
  const commandKeys = useCommandKeys();
  const [editing, setEditing] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ action: string; text: string } | null>(null);
  const own = settings.shortcutKeys;
  const keys = keysInUse(own);

  const store = (action: string, next: string) => {
    const { [action]: _, ...others } = own;
    // Only what differs is kept, so a new standard reaches whoever did not choose otherwise.
    const standard = (STANDARD_KEYS[action] ?? "") === next;
    change({ shortcutKeys: standard ? others : { ...others, [action]: next } });
  };
  const take = (action: string, next: string) => {
    setEditing(null);
    const other = conflictOf(keys, action, next);
    const text = isReserved(next)
      ? t("display.shortcut.reserved")
      : other
        ? t("display.shortcut.taken", { name: name(other) ?? other.replace(/^tab:/, "") })
        : clashesWithCommands(next, commandKeys)
          ? t("display.shortcut.takenByCommands")
          : null;
    setProblem(text ? { action, text } : null);
    if (!text) store(action, next);
  };

  const used = groups.find(({ id }) => id === "tabs")?.actions ?? [];
  const free = [...tabs].filter(([module]) => !keys[`tab:${module}`]);
  // A tab that was just picked has a row before it has keys.
  const adding =
    editing?.startsWith("tab:") && !used.some(({ action }) => action === editing) ? editing : null;
  const failedTab =
    problem?.action.startsWith("tab:") && !used.some(({ action }) => action === problem.action)
      ? problem.action
      : null;
  const extra = adding ?? failedTab;

  return (
    <div className="mt-4 flex flex-col gap-5" data-shortcuts-editor>
      {groups.map(({ id, actions }) => (
        <section key={id}>
          <h4 className="mb-1 text-sm font-semibold text-text">{t(`display.shortcut.${id}`)}</h4>
          <ul className="divide-y divide-border">
            {[
              ...actions,
              ...(id === "tabs" && extra
                ? [{ action: extra, label: name(extra) ?? extra, keys: "" }]
                : []),
            ].map(({ action, label, keys: shown }) => (
              <li key={action} className="py-1.5" data-shortcut-row={action}>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="min-w-52 flex-1 text-sm text-text">{label}</span>
                  {editing === action ? (
                    <KeyCapture
                      label={label}
                      onDone={(next) => take(action, next)}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <>
                      <Keys keys={shown} />
                      <Button
                        variant="icon"
                        size="compact"
                        aria-label={t("display.shortcut.change", { name: label })}
                        onPress={() => {
                          setProblem(null);
                          setEditing(action);
                        }}
                      >
                        <Pencil aria-hidden className="size-4" />
                      </Button>
                      <Button
                        variant="icon"
                        size="compact"
                        isDisabled={!shown || action === NEVER_EMPTY}
                        aria-label={t("display.shortcut.remove", { name: label })}
                        onPress={() => {
                          setProblem(null);
                          store(action, "");
                        }}
                      >
                        <Icons.close aria-hidden className="size-4" />
                      </Button>
                    </>
                  )}
                </div>
                {problem?.action === action ? (
                  <p role="alert" className="mt-1 text-sm text-danger">
                    {problem.text}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          {id === "tabs" ? (
            used.length - 1 >= MOST_TABS ? (
              <p className="mt-2 text-sm text-text-muted">
                {t("display.shortcut.most", { count: MOST_TABS })}
              </p>
            ) : (
              <select
                aria-label={t("display.shortcut.addTab")}
                value=""
                className="mt-2 h-8 rounded-md border border-control-border bg-surface px-2 text-sm text-text"
                onChange={(event) => {
                  setProblem(null);
                  setEditing(`tab:${event.target.value}`);
                }}
              >
                <option value="">{t("display.shortcut.addTab")}</option>
                {free.map(([module, label]) => (
                  <option key={module} value={module}>
                    {label}
                  </option>
                ))}
              </select>
            )
          ) : null}
        </section>
      ))}
    </div>
  );
}
