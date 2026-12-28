"use client";

import {
  type CommandWindowState,
  type CustomCommand,
  commandKeysSchema,
  shortcutKey,
  showKeys,
  WINDOW_KEYS,
} from "@crm/core/command-window/model";
import { isAppError } from "@crm/core/errors";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { useDisplay } from "@/components/display/display-provider";
import { useActionName } from "@/components/display/shortcut-names";
import type { NavConfig } from "@/components/shell/nav";
import {
  renderShellPanel,
  usePanelOpening,
  usePanelReturnFocus,
} from "@/components/shell/panel-opening";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useGlobalSearch } from "@/lib/api/client/hooks";
import { ApiProvider } from "@/lib/api/client/provider";
import { moduleTabPath } from "@/lib/crm-paths";
import { clashesWithCommands, setCommandKeys } from "@/lib/display/command-keys";
import { keysInUse } from "@/lib/display/shortcuts";
import { moduleEntry } from "@/modules/directory";
import { changeCommandWindow, readCommandWindow, saveCommandKeys } from "./api";
import { type CommandEntry, findCommands, OFFERED } from "./entries";
import { useCommandRunner } from "./run-command";
import { useCommandEntries } from "./use-entries";
import { useShortcuts } from "./use-shortcuts";

const NOTHING: CommandWindowState = { shortcuts: false, recent: [], commands: [], manages: false };
/** Shorter words find too much; the search of the top bar waits for as many. */
const RECORD_TEXT = 3;
const SEARCH_MS = 300;
const KEYS_CLASS =
  "rounded border border-border bg-surface-hover px-1.5 py-0.5 font-mono text-xs text-text";

/** The bottom-bar button of the command window, the window and the keys that open it. */
export function CommandWindowTool({
  orgSlug,
  userId,
  config,
  onReminders,
}: {
  orgSlug: string;
  userId: string;
  config: NavConfig;
  onReminders: () => void;
}) {
  const t = useUiTranslations();
  const pathname = usePathname();
  const [state, setState] = useState(NOTHING);
  const panelOpening = usePanelOpening();
  const [view, setView] = useState<"closed" | "commands" | "keys">("closed");
  // Reopened while it still fades out, the window starts empty as at any other opening.
  const [opening, setOpening] = useState(0);
  const returnTo = useRef<HTMLElement | null>(null);
  const trigger = usePanelReturnFocus(view !== "closed", returnTo);
  const { run, question } = useCommandRunner(orgSlug, userId);

  const refresh = useCallback(() => readCommandWindow(orgSlug).then(setState, () => {}), [orgSlug]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The shortcuts of the pages leave these keys to the window.
  const live = state.shortcuts
    ? [WINDOW_KEYS, ...state.commands.flatMap(({ keys }) => keys ?? [])].join(" ")
    : "";
  useEffect(() => {
    setCommandKeys(live ? live.split(" ") : []);
    return () => setCommandKeys([]);
  }, [live]);

  const runCommand = (id: string) => run(id, pathname);
  const used = (id: string) => {
    setState((before) => ({
      ...before,
      recent: [id, ...before.recent.filter((one) => one !== id)],
    }));
    void changeCommandWindow(orgSlug, { used: id }).catch(() => {});
  };
  const show = () => {
    if (view === "closed") {
      const active = document.activeElement;
      returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null;
      setOpening((count) => count + 1);
    }
    panelOpening();
    setView("commands");
    void refresh();
  };
  useShortcuts(
    state.shortcuts
      ? new Map([
          [WINDOW_KEYS, show],
          ...state.commands.flatMap(({ id, keys }): [string, () => void][] =>
            keys
              ? [
                  [
                    keys,
                    () => {
                      used(`script:${id}`);
                      runCommand(id);
                    },
                  ],
                ]
              : [],
          ),
        ])
      : null,
  );
  return (
    <>
      <Button
        ref={trigger}
        variant="icon"
        size="compact"
        aria-label={t("commands.title")}
        aria-expanded={view !== "closed"}
        onPress={show}
      >
        <Icons.command aria-hidden className="size-4" />
      </Button>
      <ModalOverlay
        render={renderShellPanel}
        isOpen={view !== "closed"}
        onOpenChange={(open) => {
          if (!open) setView("closed");
        }}
        isDismissable
        className="shell-command-overlay fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
      >
        <Modal className="w-full max-w-lg overflow-hidden rounded-md border border-border bg-surface shadow-lg outline-none">
          <Dialog data-testid="command-window" className="flex max-h-[70vh] flex-col outline-none">
            {view === "keys" ? (
              <KeysView
                orgSlug={orgSlug}
                state={state}
                onState={setState}
                onBack={() => setView("commands")}
              />
            ) : (
              <ApiProvider orgSlug={orgSlug}>
                <CommandsView
                  key={opening}
                  orgSlug={orgSlug}
                  config={config}
                  state={state}
                  runCommand={runCommand}
                  onReminders={onReminders}
                  onKeys={() => setView("keys")}
                  onUsed={used}
                  onClose={() => setView("closed")}
                />
              </ApiProvider>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
      {question}
    </>
  );
}

function CommandsView({
  orgSlug,
  config,
  state,
  runCommand,
  onReminders,
  onKeys,
  onUsed,
  onClose,
}: {
  orgSlug: string;
  config: NavConfig;
  state: CommandWindowState;
  runCommand: (id: string) => void;
  onReminders: () => void;
  onKeys: () => void;
  onUsed: (id: string) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const id = useId();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const all = useCommandEntries({
    orgSlug,
    config,
    commands: state.commands,
    runCommand,
    openReminders: onReminders,
    openShortcuts: onKeys,
  });
  const entries = OFFERED.everything ? all : all.filter(({ group }) => group === "script");
  const records = useRecordEntries(orgSlug, query);
  // Commands that are gone or closed to the person are left out here.
  const recent = (OFFERED.everything ? state.recent : []).flatMap((one): CommandEntry[] => {
    const entry = entries.find((known) => known.id === one);
    return entry ? [{ ...entry, group: "recent" }] : [];
  });
  const typed = query.trim();
  const groups = typed
    ? findCommands(entries, query)
    : OFFERED.everything
      ? findCommands([...recent, ...entries], query)
      : [];
  if (records.entries.length) groups.push({ group: "record", entries: records.entries });
  const flat = groups.flatMap((group) => group.entries);
  const chosen = Math.min(at, flat.length - 1);

  useEffect(() => {
    list.current?.querySelector(`[data-row="${chosen}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [chosen]);

  const start = (entry: CommandEntry | undefined) => {
    if (!entry) return;
    if (entry.id !== "do:shortcuts") onClose();
    if (entry.group !== "record") onUsed(entry.id);
    // The window gives the focus back first; what is opened may take it then.
    if (entry.id === "do:shortcuts") entry.run();
    else setTimeout(entry.run, 0);
  };
  let row = -1;
  return (
    <>
      <Heading slot="title" className="sr-only">
        {t("commands.title")}
      </Heading>
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span aria-hidden className="font-mono text-lg font-semibold text-primary">
          {">"}
        </span>
        {/* Focus: the window exists to be typed in. */}
        <input
          // biome-ignore lint/a11y/noAutofocus: opening the window is the request to type.
          autoFocus
          type="text"
          role="combobox"
          aria-label={t("commands.field")}
          aria-expanded={flat.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-describedby={`${id}-help`}
          aria-activedescendant={flat.length ? `${id}-${chosen}` : undefined}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-md text-text outline-none placeholder:text-text-muted"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setAt(0);
          }}
          onKeyDown={(event) => {
            const last = flat.length - 1;
            const next =
              event.key === "ArrowDown"
                ? chosen >= last
                  ? 0
                  : chosen + 1
                : event.key === "ArrowUp"
                  ? chosen <= 0
                    ? last
                    : chosen - 1
                  : event.key === "PageDown"
                    ? Math.min(chosen + 8, last)
                    : event.key === "PageUp"
                      ? Math.max(chosen - 8, 0)
                      : null;
            if (next !== null) {
              event.preventDefault();
              setAt(Math.max(next, 0));
            } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              start(flat[chosen]);
            }
          }}
        />
      </div>
      <div
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-label={t("commands.results")}
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-auto py-1 outline-none"
      >
        {groups.map(({ group, entries: own }) => (
          // biome-ignore lint/a11y/useSemanticElements: a group of options in a listbox.
          <div key={group} role="group" aria-labelledby={`${id}-${group}`}>
            <div
              id={`${id}-${group}`}
              role="presentation"
              className="px-4 pt-3 pb-1 text-sm font-semibold text-text-muted"
            >
              {t(`commands.groups.${group}`)}
            </div>
            {own.map((entry) => {
              row += 1;
              const index = row;
              const Glyph = entry.icon;
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the field above has the keyboard.
                <div
                  key={`${group}-${entry.id}`}
                  id={`${id}-${index}`}
                  data-row={index}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === chosen}
                  className={`flex cursor-pointer items-center gap-3 px-4 py-2 text-md text-text ${index === chosen ? "bg-primary-subtle" : ""}`}
                  onPointerMove={() => {
                    if (index !== chosen) setAt(index);
                  }}
                  // The field keeps the focus.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => start(entry)}
                >
                  {Glyph ? <Glyph aria-hidden className="size-4 shrink-0 text-text-muted" /> : null}
                  <span className="min-w-0 truncate">{entry.label}</span>
                  {entry.hint ? (
                    <span className="min-w-0 flex-1 truncate text-sm text-text-muted">
                      {entry.hint}
                    </span>
                  ) : null}
                  {entry.keys ? (
                    <kbd className={`${KEYS_CLASS} ml-auto shrink-0`}>{showKeys(entry.keys)}</kbd>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {typed || flat.length ? null : (
        <p className="flex items-center justify-center gap-2 px-4 py-6 text-md text-text-muted">
          {t("commands.start")}
          <TooltipTrigger>
            <Button variant="icon" size="compact" aria-label={t("commands.about")}>
              <Icons.help aria-hidden className="size-4" />
            </Button>
            <Tooltip className="max-w-xs">{t("commands.about")}</Tooltip>
          </TooltipTrigger>
        </p>
      )}
      <div role="status" className="px-4">
        {records.searching ? (
          <p className="py-2 text-sm text-text-muted">{t("commands.searching")}</p>
        ) : typed && !flat.length ? (
          <p className="py-2 text-md text-text">{t("commands.none", { query: typed })}</p>
        ) : typed ? (
          <span className="sr-only">{t("commands.count", { count: flat.length })}</span>
        ) : null}
        {records.failed ? (
          <p className="py-2 text-sm text-danger">{t("commands.searchFailed")}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-2 text-sm text-text-muted">
        <span id={`${id}-help`}>{t("commands.help")}</span>
        <Button variant="ghost" size="sm" className="ml-auto" onPress={onKeys}>
          {t("commands.shortcuts")}
        </Button>
        {state.manages ? (
          <Link href={`/crm/${orgSlug}/settings/client-script`} onPress={onClose}>
            {t("commands.manage")}
          </Link>
        ) : null}
      </div>
    </>
  );
}

/** Records with these words, as the search of the top bar finds them for this person. */
function useRecordEntries(orgSlug: string, query: string) {
  const adapter = useMetadataDisplayAdapter();
  const router = useRouter();
  const [settled, setSettled] = useState("");
  const text = query.trim();
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), SEARCH_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const wanted = OFFERED.everything && text.length >= RECORD_TEXT;
  const ready = wanted && settled === text;
  const found = useGlobalSearch({ text, scope: "all", perPage: 3 }, ready);
  const entries = (ready ? (found.data ?? []) : []).flatMap((group): CommandEntry[] => {
    const screen = moduleEntry(group.module);
    return screen
      ? group.records.slice(0, 3).map((record) => ({
          id: `record:${group.module}:${record.id}`,
          group: "record",
          label: screen.detail.header(record).title || record.id,
          hint: adapter.getModuleSingular(group.module, screen.singularLabel),
          icon: screen.navigation.icon,
          words: [],
          run: () => router.push(moduleTabPath(orgSlug, group.module, record.id)),
        }))
      : [];
  });
  return {
    entries,
    searching: wanted && (!ready || found.isFetching),
    failed: ready && found.isError,
  };
}

/** Which keys do what; the person's own choice. */
function KeysView({
  orgSlug,
  state,
  onState,
  onBack,
}: {
  orgSlug: string;
  state: CommandWindowState;
  onState: (next: CommandWindowState) => void;
  onBack: () => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="space-y-4 overflow-auto p-6">
      <div className="flex items-center gap-2">
        <Button variant="icon" size="compact" aria-label={t("commands.back")} onPress={onBack}>
          <Icons.arrowLeft aria-hidden className="size-5" />
        </Button>
        <Heading slot="title" className="text-lg font-semibold text-text">
          {t("commands.keysTitle")}
        </Heading>
      </div>
      <p className="text-md text-text-muted">{t("commands.keysIntro")}</p>
      <Switch
        label={t("commands.keysOn")}
        isSelected={state.shortcuts}
        // Never disabled: the focus would leave the window.
        onChange={async (shortcuts) => {
          try {
            await changeCommandWindow(orgSlug, { shortcuts });
            onState({ ...state, shortcuts });
          } catch {
            toast({ variant: "danger", title: t("commands.keysFailed") });
          }
        }}
      />
      <ul className="divide-y divide-border border-y border-border">
        <li className="flex items-center justify-between py-3 text-md text-text">
          {t("commands.keysOpen")}
          <kbd className={KEYS_CLASS}>{showKeys(WINDOW_KEYS)}</kbd>
        </li>
        {state.commands.map((command) => (
          <KeysRow
            key={command.id}
            orgSlug={orgSlug}
            command={command}
            onSaved={(keys) =>
              onState({
                ...state,
                commands: state.commands.map((one) =>
                  one.id === command.id ? { ...one, keys } : one,
                ),
              })
            }
          />
        ))}
      </ul>
      <p className="text-sm text-text-muted">
        {t(state.commands.length ? "commands.keysHint" : "commands.keysNone")}
      </p>
    </div>
  );
}

function KeysRow({
  orgSlug,
  command,
  onSaved,
}: {
  orgSlug: string;
  command: CustomCommand;
  onSaved: (keys: string | null) => void;
}) {
  const t = useUiTranslations();
  const id = useId();
  const [keys, setKeys] = useState(command.keys ?? "");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { settings } = useDisplay();
  const nameOf = useActionName();
  return (
    <li className="py-3">
      <form
        className="flex items-center gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          const wanted = commandKeysSchema.safeParse({ keys: keys || null });
          if (!wanted.success) return setResult({ ok: false, text: t("commands.keysInvalid") });
          const chosen = wanted.data.keys;
          const [action] =
            (chosen &&
              settings.shortcuts &&
              Object.entries(keysInUse(settings.shortcutKeys)).find(([, one]) =>
                clashesWithCommands(one, [chosen]),
              )) ||
            [];
          if (action)
            return setResult({
              ok: false,
              text: t("commands.keysOfPages", {
                name: nameOf(action) ?? action.replace(/^tab:/, ""),
              }),
            });
          setBusy(true);
          try {
            onSaved(await saveCommandKeys(orgSlug, command.id, wanted.data.keys));
            setResult({ ok: true, text: t("commands.keysSaved") });
          } catch (error) {
            const [reason] = Object.values(
              (error as { fieldErrors?: Record<string, string[]> }).fieldErrors ?? {},
            ).flat();
            setResult({
              ok: false,
              text: reason ?? (isAppError(error) ? error.message : t("commands.keysFailed")),
            });
          }
          setBusy(false);
        }}
      >
        <label htmlFor={id} className="min-w-0 flex-1 truncate text-md text-text">
          {command.name}
        </label>
        <input
          id={id}
          type="text"
          aria-label={t("commands.keysOf", { name: command.name })}
          aria-describedby={result ? `${id}-result` : undefined}
          aria-invalid={result?.ok === false || undefined}
          autoComplete="off"
          className="h-9 w-24 rounded-md border border-control-border bg-surface px-3 text-center font-mono text-md text-text outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          value={showKeys(keys)}
          onChange={(event) => {
            setResult(null);
            setKeys(
              [...event.target.value]
                .flatMap((typed) => shortcutKey(typed) ?? [])
                .slice(0, 3)
                .join(""),
            );
          }}
          onKeyDown={(event) => {
            // The spaces between the keys are only shown.
            if (event.key !== "Backspace") return;
            event.preventDefault();
            setResult(null);
            setKeys(keys.slice(0, -1));
          }}
        />
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          isPending={busy}
          aria-label={t("commands.keysSaveOf", { name: command.name })}
        >
          {t("commands.keysSave")}
        </Button>
      </form>
      {result ? (
        <p
          id={`${id}-result`}
          role={result.ok ? "status" : "alert"}
          className={`mt-1 text-right text-sm ${result.ok ? "text-text-muted" : "text-danger"}`}
        >
          {result.text}
        </p>
      ) : null}
    </li>
  );
}
