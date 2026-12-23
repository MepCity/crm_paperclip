"use client";

import { HOME_LIMITS, type HomeComponent, isHomeLink } from "@crm/core/home-pages/model";
import { X } from "lucide-react";
import { useRef, useState } from "react";
import { NoteColorPicker } from "@/components/records/notes/note-color-picker";
import { NoteFormatToolbar } from "@/components/records/notes/note-format-toolbar";
import { NoteLinkPopover } from "@/components/records/notes/note-link-popover";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { newKey } from "@/modules/automation-rules/draft";
import { RichTextEditor, type RichTextEditorHandle } from "@/modules/emails/rich-text-editor";
import type { NewHomeComponent } from "./component-palette";

const emptyLink = () => ({ key: newKey(), label: "", url: "" });

/** The title of a component, and the content of a text or a list of links. */
export function ComponentForm<T extends HomeComponent | NewHomeComponent>({
  component,
  onApply,
  onClose,
}: {
  component: T;
  onApply(component: T): void;
  onClose(): void;
}) {
  const t = useUiTranslations();
  const editor = useRef<RichTextEditorHandle>(null);
  const [title, setTitle] = useState(component.title);
  const [html, setHtml] = useState(component.kind === "text" ? component.html : "");
  const [links, setLinks] = useState(() =>
    component.kind === "links" && component.links.length
      ? component.links.map((link) => ({ ...link, key: newKey() }))
      : [emptyLink()],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const setLink = (key: string, patch: Partial<{ label: string; url: string }>) =>
    setLinks(links.map((link) => (link.key === key ? { ...link, ...patch } : link)));

  function apply() {
    const named = { ...component, title: title.trim() };
    if (component.kind === "text") {
      if (html.length > HOME_LIMITS.text) return setProblem(t("homePages.problem.text"));
      return onApply({ ...named, html });
    }
    if (component.kind === "links") {
      const filled = links.map(({ label, url }) => ({ label: label.trim(), url: url.trim() }));
      if (!filled.every(({ label, url }) => label && isHomeLink(url)))
        return setProblem(t("homePages.problem.links"));
      return onApply({ ...named, links: filled });
    }
    onApply(named);
  }

  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="home-component-title"
      onOpenChange={(open) => !open && onClose()}
      panelStyle={{ width: "min(680px, 95vw)" }}
    >
      <div className="space-y-5 p-8 text-left">
        <h2 id="home-component-title" className="text-xl font-semibold text-text">
          {t("homePages.editComponent")}
        </h2>
        {problem && (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        )}
        <div className="space-y-1">
          <Labeled label={t("homePages.componentTitle")}>
            <input
              className={controlClass}
              value={title}
              maxLength={HOME_LIMITS.title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Labeled>
          <p className="text-sm text-text-muted">{t("homePages.titleHint")}</p>
        </div>
        {component.kind === "text" && (
          <div className="rounded-md border border-border">
            <div className="border-b border-border p-1">
              <NoteFormatToolbar
                colorPicker={NoteColorPicker}
                linkPopover={NoteLinkPopover}
                onCommand={(command, value, text) => editor.current?.command(command, value, text)}
              />
            </div>
            <RichTextEditor
              ref={editor}
              label={t("homePages.text")}
              initial={html}
              onChange={setHtml}
              className="min-h-40 overflow-auto p-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
        )}
        {component.kind === "links" && (
          <div className="space-y-2">
            {links.map((link, index) => {
              const number = index + 1;
              return (
                <div key={link.key} className="flex items-center gap-2">
                  <input
                    className={`${controlClass} w-48`}
                    aria-label={t("homePages.linkName", { number })}
                    placeholder={t("homePages.name")}
                    value={link.label}
                    maxLength={100}
                    onChange={(event) => setLink(link.key, { label: event.target.value })}
                  />
                  <input
                    className={`${controlClass} min-w-0 flex-1`}
                    aria-label={t("homePages.linkUrl", { number })}
                    placeholder={t("homePages.linkUrl", { number })}
                    value={link.url}
                    maxLength={2000}
                    onChange={(event) => setLink(link.key, { url: event.target.value })}
                  />
                  {links.length > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("homePages.removeLink", { number })}
                      onPress={() => setLinks(links.filter(({ key }) => key !== link.key))}
                    >
                      <X className="size-3" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              );
            })}
            <p className="text-sm text-text-muted">{t("homePages.linkHint")}</p>
            <Button
              variant="secondary"
              size="sm"
              isDisabled={links.length >= HOME_LIMITS.links}
              onPress={() => setLinks([...links, emptyLink()])}
            >
              {t("homePages.addLink")}
            </Button>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button onPress={apply}>{t("homePages.apply")}</Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
