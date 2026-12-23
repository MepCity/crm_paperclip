import type { ApiFetchFn } from "@/lib/api/client/fetch";
import { fetchConversations } from "@/lib/mail/http-port";
import type { InboxLoader } from "./inbox-client";

export function createHttpInboxLoader(fetcher?: ApiFetchFn): InboxLoader {
  return async (folder, after) => {
    const { data, ...rest } = await fetchConversations(folder, fetcher, after);
    return { ...rest, conversations: data };
  };
}

export const loadInboxHttp = createHttpInboxLoader();
