import { english } from "@/i18n/catalogs";
import { getModuleEntries } from "@/modules/directory";

/**
 * English toolbar titles that `PageTitle` translates; browser tab titles come from
 * `titleMetadata` in `page-language.ts`.
 */
export const shellPageTitle = {
  home: english.shell.home,
  settings: english.shell.settings,
  myJobs: english.shell["my-jobs"],
  recycleBin: english.shell["recycle-bin"],
  ...Object.fromEntries(
    getModuleEntries().map((definition) => [definition.navigation.id, definition.pageTitle]),
  ),
  loading: english.shell.loading,
  pageNotFound: english.shell.pageNotFound,
  somethingWentWrong: english.shell.somethingWentWrong,
} as const;

export type ShellPageTitle = (typeof shellPageTitle)[keyof typeof shellPageTitle];
