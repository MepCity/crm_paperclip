import type { PageScript } from "@crm/core/client-code/model";
import type { CommandWindowChange, CommandWindowState } from "@crm/core/command-window/model";
import { apiFetch } from "@/lib/api/client/fetch";

export const COMMAND_WINDOW_PATH = "/crm/v2.2/command_window";
const pathOf = (id: string) => `${COMMAND_WINDOW_PATH}/${encodeURIComponent(id)}`;

export async function readCommandWindow(orgSlug: string): Promise<CommandWindowState> {
  const answer = (await apiFetch(orgSlug, COMMAND_WINDOW_PATH, {
    background: true,
  })) as Partial<CommandWindowState> | null;
  return {
    shortcuts: answer?.shortcuts === true,
    recent: Array.isArray(answer?.recent) ? answer.recent : [],
    commands: Array.isArray(answer?.commands) ? answer.commands : [],
    manages: answer?.manages === true,
  };
}
export const changeCommandWindow = async (orgSlug: string, change: CommandWindowChange) => {
  await apiFetch(orgSlug, COMMAND_WINDOW_PATH, { method: "PATCH", body: change });
};
export const fetchCommand = async (orgSlug: string, id: string) =>
  (await apiFetch(orgSlug, pathOf(id))) as PageScript;
export const saveCommandKeys = async (orgSlug: string, id: string, keys: string | null) =>
  (
    (await apiFetch(orgSlug, pathOf(id), { method: "PUT", body: { keys } })) as {
      keys: string | null;
    }
  ).keys;
