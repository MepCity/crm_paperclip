import { DEFAULT_MAIL_FONT, MAIL_FONTS, type MailFont } from "@crm/core/mail/mail-font";
import { type ApiFetchFn, apiFetch } from "@/lib/api/client/fetch";
import type {
  ComposeMailbox,
  ComposeSenderSelection,
  ComposeSendingLimit,
  ComposeSignature,
  MailComposePort,
} from "./port";

export type ComposeResult = {
  id: string;
  status: "queued" | "sending" | "sent" | "failed" | "cancelled";
  scheduledAt: string | null;
};

export function browserComposeOrg(): string | undefined {
  const slug =
    typeof window === "undefined"
      ? undefined
      : window.location.pathname.match(/^\/crm\/([^/]+)\//)?.[1];
  return slug ? decodeURIComponent(slug) : undefined;
}

const browserFetch: ApiFetchFn = (path, options) => {
  const slug = browserComposeOrg();
  if (!slug) throw new Error("Mail requests require an organization-bound fetcher.");
  return apiFetch(slug, path, options);
};

export function readComposeMailboxesResponse(response: unknown): ComposeMailbox[] {
  if (typeof response !== "object" || response === null || Array.isArray(response)) {
    throw new Error("Malformed compose mailboxes response");
  }
  const keys = Object.keys(response);
  if (keys.some((key) => !["data", "selection", "sending", "permission"].includes(key))) {
    throw new Error("Malformed compose mailboxes response");
  }
  const { data } = response as { data?: unknown };
  if (!Array.isArray(data)) {
    throw new Error("Malformed compose mailboxes response");
  }
  return data.map((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Error("Malformed compose mailbox item");
    }
    const itemKeys = Object.keys(item);
    for (const key of itemKeys) {
      if (key !== "id" && key !== "address" && key !== "name") {
        throw new Error(`Unexpected field in compose mailbox item: ${key}`);
      }
    }
    const { id, address, name } = item as { id?: unknown; address?: unknown; name?: unknown };
    if (typeof id !== "string" || !id.trim()) {
      throw new Error("Invalid compose mailbox id");
    }
    if (typeof address !== "string" || !address.trim()) {
      throw new Error("Invalid compose mailbox address");
    }
    if (name !== undefined && typeof name !== "string") {
      throw new Error("Invalid compose mailbox name");
    }
    const mailbox: ComposeMailbox = { id, address };
    if (name !== undefined) mailbox.name = name;
    return mailbox;
  });
}

export async function fetchComposeSenders(fetchFn: ApiFetchFn = browserFetch): Promise<{
  data: ComposeMailbox[];
  selection?: ComposeSenderSelection;
  sending?: ComposeSendingLimit;
  /** Names the present permission to send; a later one has another name. */
  permission?: string;
}> {
  const response = await fetchFn("/crm/v2.2/mail/mailboxes");
  const data = readComposeMailboxesResponse(response);
  const {
    selection: value,
    sending,
    permission,
  } = response as {
    selection?: Partial<ComposeSenderSelection> | null;
    sending?: unknown;
    permission?: unknown;
  };
  if (sending !== undefined && sending !== "closed" && sending !== "test")
    throw new Error("Malformed compose sending state");
  if (permission !== undefined && typeof permission !== "string")
    throw new Error("Malformed compose permission");
  const limit = {
    ...(sending ? { sending: sending as ComposeSendingLimit } : {}),
    ...(permission ? { permission } : {}),
  };
  if (value === undefined) return { data, ...limit };
  if (
    !value ||
    typeof value.canChoose !== "boolean" ||
    typeof value.defaultUnavailable !== "boolean" ||
    (value.defaultId !== null &&
      (typeof value.defaultId !== "string" || !data.some(({ id }) => id === value.defaultId)))
  )
    throw new Error("Malformed compose sender selection");
  return {
    data,
    selection: {
      defaultId: value.defaultId,
      canChoose: value.canChoose,
      defaultUnavailable: value.defaultUnavailable,
    },
    ...limit,
  };
}

export async function fetchComposeMailboxes(
  fetchFn: ApiFetchFn = browserFetch,
): Promise<ComposeMailbox[]> {
  return (await fetchComposeSenders(fetchFn)).data;
}

export async function fetchSignatures(
  fetchFn: ApiFetchFn = browserFetch,
): Promise<ComposeSignature[]> {
  const response = await fetchFn("/crm/v2.2/mail/signatures");
  const data = (response as { data?: unknown } | null)?.data;
  if (
    !Array.isArray(data) ||
    !data.every(
      (item: Partial<ComposeSignature> | null) =>
        typeof item?.id === "string" &&
        typeof item.name === "string" &&
        typeof item.bodyHtml === "string" &&
        typeof item.isDefault === "boolean",
    )
  )
    throw new Error("Malformed signatures response");
  return data;
}

/** The writer's font for new messages; the usual one when the answer has none. */
export async function fetchMailFont(fetchFn: ApiFetchFn = browserFetch): Promise<MailFont> {
  const font = ((await fetchFn("/crm/v2.2/mail/signatures")) as { font?: MailFont } | null)?.font;
  return font && MAIL_FONTS.includes(font.family) ? font : DEFAULT_MAIL_FONT;
}

export function createHttpComposePort(
  orgSlug: string,
  fetcher: ApiFetchFn = (path, options) => apiFetch(orgSlug, path, options),
): MailComposePort {
  return {
    async send(input): Promise<ComposeResult> {
      const response = await fetcher("/crm/v2.2/mail/messages", {
        method: "POST",
        body: input,
      });
      const data =
        typeof response === "object" && response !== null && "data" in response
          ? response.data
          : null;
      if (
        typeof data !== "object" ||
        data === null ||
        !("id" in data) ||
        typeof data.id !== "string" ||
        !data.id ||
        !("status" in data) ||
        (data.status !== "queued" &&
          data.status !== "sending" &&
          data.status !== "sent" &&
          data.status !== "failed" &&
          data.status !== "cancelled") ||
        !("scheduledAt" in data) ||
        (data.scheduledAt !== null &&
          (typeof data.scheduledAt !== "string" || !Number.isFinite(Date.parse(data.scheduledAt))))
      ) {
        throw new Error("Malformed compose response");
      }
      return { id: data.id, status: data.status, scheduledAt: data.scheduledAt };
    },
  };
}
