"use client";

import { isAppError } from "@crm/core/errors";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { UnexpectedApiError } from "@/lib/api/wire/errors";
import { refreshMailbox } from "@/lib/mail/http-port";
import type { ConversationChange } from "../conversation-view";
import { loadInboxHttp } from "./http-loader";
import { InboxScreen } from "./inbox-screen";
import { type EmailFolder, emailFolders, type InboxViewModel } from "./view-model";

/** `after` is the `next` of the page before; without it the first page is read. */
export type InboxLoader = (folder: EmailFolder, after?: string) => Promise<InboxViewModel>;

type LoadState = {
  folder: EmailFolder;
  load: InboxLoader;
  status: "loading" | "error" | "denied" | "ready";
  model: InboxViewModel;
  more?: "loading" | "error";
};

const emptyModel: InboxViewModel = { connected: true, conversations: [] };

export function InboxClient({ load = loadInboxHttp }: { load?: InboxLoader }) {
  const params = useSearchParams();
  const folder = emailFolders.find((item) => item.id === params.get("folder"))?.id ?? "inbox";
  const [state, setState] = useState<LoadState | null>(null);
  const [refreshUntil, setRefreshUntil] = useState<{ lastAt: string | null; until: number } | null>(
    null,
  );
  const opened = useRef(false);

  useEffect(() => {
    if (load === loadInboxHttp) void refreshMailbox().catch(() => {});
  }, [load]);

  useEffect(() => {
    let live = true;
    setState((previous) => ({
      folder,
      load,
      status: "loading",
      model: previous?.model ?? emptyModel,
    }));
    async function fetchFolder() {
      try {
        const model = await load(folder);
        if (live) {
          setState({ folder, load, status: "ready", model });
          if (!opened.current && model.sync) {
            opened.current = true;
            setRefreshUntil({ lastAt: model.sync.lastAt, until: Date.now() + 30_000 });
          }
        }
      } catch (error) {
        const denied =
          (isAppError(error) && error.code === "forbidden") ||
          (error instanceof UnexpectedApiError && error.status === 403);
        if (live)
          setState({ folder, load, status: denied ? "denied" : "error", model: emptyModel });
      }
    }
    void fetchFolder();
    return () => {
      live = false;
    };
  }, [folder, load]);

  /** The folder again, without the loading state: what is shown stays until the answer is there. */
  async function refresh(enqueue = false) {
    if (state?.status !== "ready") return;
    const shown = state;
    if (enqueue) {
      await refreshMailbox().catch(() => {});
      if (shown.model.sync)
        setRefreshUntil({ lastAt: shown.model.sync.lastAt, until: Date.now() + 30_000 });
    }
    const model = await load(shown.folder).catch(() => null);
    if (model)
      setState((now) =>
        now?.folder === shown.folder && now.load === load && now.status === "ready"
          ? { ...now, model, more: undefined }
          : now,
      );
  }

  function change(id: string, what: ConversationChange) {
    if (what === "moved") return void refresh();
    setState(
      (now) =>
        now && {
          ...now,
          model: {
            ...now.model,
            conversations: now.model.conversations.map((row) =>
              row.id === id ? { ...row, ...what } : row,
            ),
          },
        },
    );
  }

  async function loadMore() {
    if (!state || state.more === "loading" || !state.model.next) return;
    const shown = state;
    const { next: after } = shown.model;
    // Whatever was loaded meanwhile, such as another folder, wins over this page.
    const change = (update: Partial<LoadState>) =>
      setState((now) =>
        now?.status === "ready" && now.folder === shown.folder && now.model === shown.model
          ? { ...now, ...update }
          : now,
      );
    change({ more: "loading" });
    try {
      const page = await load(folder, after);
      const known = new Set(shown.model.conversations.map(({ id }) => id));
      change({
        more: undefined,
        model: {
          ...page,
          total: shown.model.total,
          conversations: [
            ...shown.model.conversations,
            ...page.conversations.filter(({ id }) => !known.has(id)),
          ],
        },
      });
    } catch {
      change({ more: "error" });
    }
  }

  const loadingInitial = state?.status === "ready" && state.model.sync?.lastAt === null;
  const waitingForRefresh = Boolean(
    refreshUntil && state?.model.sync && state.model.sync.lastAt === refreshUntil.lastAt,
  );
  useEffect(() => {
    if (!loadingInitial && !waitingForRefresh) return;
    let live = true;
    const timer = setInterval(() => {
      if (!loadingInitial && refreshUntil && Date.now() >= refreshUntil.until) {
        setRefreshUntil(null);
        return;
      }
      void load(folder).then(
        (model) => {
          if (!live) return;
          setState((now) =>
            now?.folder === folder && now.load === load && now.status === "ready"
              ? { ...now, model }
              : now,
          );
        },
        () => {},
      );
    }, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [loadingInitial, waitingForRefresh, refreshUntil, folder, load]);

  const status = state?.folder === folder && state.load === load ? state.status : "loading";
  return (
    <InboxScreen
      model={state?.model ?? emptyModel}
      loadState={status === "ready" ? undefined : status}
      more={state?.more}
      onLoadMore={() => void loadMore()}
      onChange={change}
      onSent={() => void refresh()}
      onRefresh={() => void refresh(true)}
      folderParam={params.get("folder")}
      messageParam={params.get("message")}
      onNavigate={(folder, messageId) => {
        const next = new URLSearchParams(params.toString());
        next.set("folder", folder);
        if (messageId) next.set("message", messageId);
        else next.delete("message");
        // Next integrates native history with useSearchParams; message selection stays local.
        window.history.pushState(null, "", `?${next.toString()}`);
      }}
    />
  );
}
