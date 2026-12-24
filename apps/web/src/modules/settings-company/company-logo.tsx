"use client";

import { isAppError } from "@crm/core/errors";
import { LOGO_BYTES } from "@crm/core/tenancy/logo-limit";
import { Building2, Camera } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { logoPath } from "@/lib/logo-path";
import { sendUpload } from "@/modules/client-code/upload";

const PATH = "/crm/v2.2/org/logo";
const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** The logo of the company, with the menu that changes or removes it. */
export function CompanyLogo({
  orgSlug,
  name,
  version,
}: {
  orgSlug: string;
  name: string;
  /** Null while the company has no logo. */
  version: string | null;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function upload(file: File) {
    if (!TYPES.includes(file.type)) return setProblem(t("settings.companyLogo.picture"));
    if (file.size > LOGO_BYTES) return setProblem(t("settings.companyLogo.size"));
    setBusy(true);
    setProblem(null);
    const result = await sendUpload(orgSlug, PATH, {}, file);
    setBusy(false);
    if (result.ok) return router.refresh();
    setProblem(
      result.fields.file?.includes("size")
        ? t("settings.companyLogo.size")
        : result.fields.file?.includes("pixels")
          ? t("settings.companyLogo.pixels")
          : result.fields.file
            ? t("settings.companyLogo.picture")
            : (result.message ?? t("settings.saveError")),
    );
  }
  async function remove() {
    setBusy(true);
    setProblem(null);
    try {
      await apiFetch(orgSlug, PATH, { method: "DELETE" });
      router.refresh();
    } catch (error) {
      setProblem(isAppError(error) ? error.message : t("settings.saveError"));
    }
    setBusy(false);
    setRemoving(false);
  }

  return (
    <div className="w-24 shrink-0 space-y-2">
      <MenuTrigger>
        <Button
          variant="ghost"
          isPending={busy}
          aria-label={t("settings.companyLogo.menu")}
          className="group relative size-24 overflow-hidden rounded-lg bg-surface-muted p-0 text-text-muted"
        >
          {version ? (
            // biome-ignore lint/performance/noImgElement: a small picture from an access-checked route.
            <img
              src={logoPath(orgSlug, version)}
              alt={t("homePages.logo", { name })}
              className="size-full object-contain"
            />
          ) : (
            <Building2 aria-hidden="true" className="size-14" />
          )}
          <span
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center bg-black/40 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            <Camera className="size-6" />
          </span>
        </Button>
        <Menu disabledKeys={version ? [] : ["remove"]}>
          <MenuItem id="change" onAction={() => input.current?.click()}>
            {t("settings.companyLogo.change")}
          </MenuItem>
          <MenuItem id="remove" onAction={() => setRemoving(true)}>
            <span className="text-danger">{t("settings.companyLogo.remove")}</span>
          </MenuItem>
        </Menu>
      </MenuTrigger>
      <input
        ref={input}
        type="file"
        hidden
        aria-label={t("settings.companyLogo.change")}
        accept={TYPES.join(",")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be chosen again after a problem.
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      {removing && (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setRemoving(false)}
          title={t("settings.companyLogo.remove")}
          message={t("settings.companyLogo.removeText")}
          confirmLabel={t("settings.companyLogo.confirm")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          busy={busy}
          onConfirm={() => void remove()}
        />
      )}
    </div>
  );
}
