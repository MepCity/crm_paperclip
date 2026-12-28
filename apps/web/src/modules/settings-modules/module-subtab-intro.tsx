import type { ReactNode } from "react";

export function ModuleSubtabIntro({
  title,
  description,
  action,
  descriptionClassName = "",
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  descriptionClassName?: string;
}) {
  return (
    <header className="mt-(--space-module-subtab-top) mb-(--space-module-subtab-controls)">
      <div className="flex items-center gap-2">
        <h2 className="text-(length:--text-module-subtab-title) font-semibold text-text-strong">
          {title}
        </h2>
        {action}
      </div>
      {description && (
        <p
          className={`mt-2 text-(length:--text-settings-body) leading-(--leading-settings-body) text-text ${descriptionClassName}`}
        >
          {description}
        </p>
      )}
    </header>
  );
}
