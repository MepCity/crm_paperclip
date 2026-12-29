"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchRecordConversations } from "@/lib/mail/http-port";
import type { ConversationChange } from "../conversation-view";
import type { EmailParentModule, EmailRecordCardLoader, EmailRecordPage } from "./types";

const EMPTY: EmailRecordPage = { conversations: [] };

/** From the mail service; a card without a record has nothing to ask for. */
export const loadRecordEmails: EmailRecordCardLoader = async (module, recordId, options) => {
  if (!module || !recordId) return EMPTY;
  const { data, next } = await fetchRecordConversations(
    module,
    recordId,
    undefined,
    options.after,
    options.waiting,
  );
  return { conversations: data, next };
};

interface State extends EmailRecordPage {
  key: string;
  status: "loading" | "ready" | "error";
  more?: "loading" | "error";
}

/** The messages of one tab of a record's Emails card, page by page; `tab` null asks for nothing. */
export function useRecordEmails(
  loader: EmailRecordCardLoader,
  module: EmailParentModule | undefined,
  recordId: string | undefined,
  tab: "mails" | "scheduled" | null,
) {
  // Without a record or a tab there is no request, so there is no loading state either.
  const idle = tab === null || (loader === loadRecordEmails && !(module && recordId));
  const waiting = tab === "scheduled";
  const key = `${module}/${recordId}/${tab}`;
  const [state, setState] = useState<State | null>(null);
  /** Only the latest first page counts, and later pages of it. */
  const turn = useRef(0);

  const reload = useCallback(async () => {
    turn.current += 1;
    if (idle) return;
    const mine = turn.current;
    // The same list again stays on the screen until the answer is there.
    setState((now) =>
      now?.key === key && now.status === "ready"
        ? now
        : { key, status: "loading", conversations: [] },
    );
    const next = await loader(module, recordId, { waiting }).then(
      (page): State => ({ key, status: "ready", ...page }),
      (): State => ({ key, status: "error", conversations: [] }),
    );
    if (mine === turn.current) setState(next);
  }, [loader, module, recordId, idle, waiting, key]);

  useEffect(() => {
    void reload();
    return () => {
      turn.current += 1;
    };
  }, [reload]);

  const shown: State = idle
    ? { key, status: "ready", conversations: [] }
    : state?.key === key
      ? state
      : { key, status: "loading", conversations: [] };

  async function loadMore() {
    if (!shown.next || shown.more === "loading") return;
    const mine = turn.current;
    setState({ ...shown, more: "loading" });
    const page = await loader(module, recordId, { waiting, after: shown.next }).catch(() => null);
    if (mine !== turn.current) return;
    setState((now) => {
      if (!now) return now;
      if (!page) return { ...now, more: "error" };
      const known = new Set(now.conversations.map(({ id }) => id));
      return {
        ...now,
        conversations: [
          ...now.conversations,
          ...page.conversations.filter(({ id }) => !known.has(id)),
        ],
        next: page.next,
        more: undefined,
      };
    });
  }

  function change(id: string, what: ConversationChange) {
    if (what === "moved") return void reload();
    setState(
      (now) =>
        now && {
          ...now,
          conversations: now.conversations.map((row) =>
            row.id === id ? { ...row, ...what } : row,
          ),
        },
    );
  }

  return { ...shown, reload, loadMore, change };
}
