"use client";

import { useActionState, useRef, useState } from "react";
import { createOrganizationAction } from "@/app/orgs/new/actions";
import { Form, SubmitButton } from "@/components/ui/form";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { initialActionState } from "@/lib/action";
import { slugify } from "@/lib/slugify";

export function OrganizationForm() {
  const [state, formAction] = useActionState(createOrganizationAction, initialActionState);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const slugTouched = useRef(false);
  const t = useUiTranslations();

  return (
    <Form
      action={formAction}
      actionState={state}
      validationBehavior="native"
      aria-label={t("app.orgs.form")}
    >
      <TextField
        name="name"
        label={t("app.orgs.name")}
        isRequired
        autoComplete="organization"
        value={name}
        onChange={(value) => {
          setName(value);
          if (!slugTouched.current) setSlug(slugify(value));
        }}
      />
      <TextField
        name="slug"
        label={t("app.orgs.slug")}
        isRequired
        autoComplete="off"
        description={t("app.orgs.slugHint")}
        value={slug}
        onChange={(value) => {
          slugTouched.current = true;
          setSlug(value);
        }}
      />
      <SubmitButton>{t("app.orgs.submit")}</SubmitButton>
    </Form>
  );
}
