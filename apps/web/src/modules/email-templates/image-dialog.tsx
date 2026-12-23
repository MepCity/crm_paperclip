"use client";

import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/number-field";
import { TextField } from "@/components/ui/text-field";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { DialogActions, DialogFrame, ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import type { ChosenImage } from "@/modules/emails/rich-text-editor";
import { PAGE_WIDTH } from "./blocks";
import { type EmailTemplatesPort, TEMPLATE_IMAGE_MAX_BYTES } from "./port";

const REFUSED: MessageKey = "modules.templates.imageRefused";
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif"];

/** The image's own width; null when this browser cannot tell. */
async function imageWidth(file: File): Promise<number | null> {
  if (typeof createImageBitmap !== "function") return null;
  const bitmap = await createImageBitmap(file).catch(() => null);
  return bitmap?.width ?? null;
}

/** Uploads one image as soon as it is chosen. */
export function useImageUpload(
  port: EmailTemplatesPort,
  onUploaded: (imageId: string, file: File, width: number | null) => void,
): { button: ReactNode; error: MessageKey | null; pending: boolean } {
  const t = useUiTranslations();
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  async function upload(file: File) {
    if (!IMAGE_TYPES.includes(file.type) || file.size > TEMPLATE_IMAGE_MAX_BYTES) {
      setError(REFUSED);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const width = await imageWidth(file);
      onUploaded((await port.uploadImage(file)).imageId, file, width);
    } catch (failure) {
      setError(documentErrorKey(failure, "upload"));
    } finally {
      setPending(false);
    }
  }
  return {
    pending,
    error,
    button: (
      <>
        <input
          ref={input}
          type="file"
          hidden
          accept={IMAGE_TYPES.join(",")}
          aria-label={t("modules.templates.imageFile")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          isPending={pending}
          onPress={() => input.current?.click()}
        >
          {t("modules.templates.chooseImage")}
        </Button>
      </>
    ),
  };
}

/** Adds an image to the text, or changes the one that was clicked. */
export function ImageDialog({
  port,
  chosen,
  onInsert,
  onClose,
}: {
  port: EmailTemplatesPort;
  chosen: ChosenImage | null;
  onInsert: (image: { imageId: string; alt: string; width: number | null }) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [image, setImage] = useState<{ id: string; name: string } | null>(null);
  const [alt, setAlt] = useState(chosen?.alt ?? "");
  const [width, setWidth] = useState(chosen?.width ?? Number.NaN);
  const upload = useImageUpload(port, (id, file) => setImage({ id, name: file.name }));
  return (
    <DialogFrame
      title={t(chosen ? "modules.templates.editImage" : "modules.templates.insertImage")}
      onClose={onClose}
    >
      {chosen ? null : (
        <div className="flex items-center gap-3">
          {upload.button}
          <span className="truncate text-sm text-text-muted">
            {image?.name ?? t("modules.templates.imageLimit")}
          </span>
        </div>
      )}
      <ErrorText error={upload.error} />
      <TextField
        label={t("modules.templates.imageAlt")}
        description={t("modules.templates.imageAltHint")}
        maxLength={300}
        value={alt}
        onChange={setAlt}
      />
      <NumberField
        label={t("modules.templates.imageWidth")}
        minValue={10}
        maxValue={PAGE_WIDTH * 2}
        value={width}
        onChange={setWidth}
      />
      <DialogActions
        label={t(chosen ? "modules.templates.applyImage" : "modules.templates.insertImage")}
        pending={upload.pending}
        disabled={!chosen && !image}
        onClose={onClose}
        onPress={() => {
          const size = { alt: alt.trim(), width: Number.isFinite(width) ? width : null };
          if (chosen) {
            chosen.change(size);
            onClose();
          } else if (image) onInsert({ ...size, imageId: image.id });
        }}
      />
    </DialogFrame>
  );
}
