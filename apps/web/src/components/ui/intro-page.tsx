import type { ReactNode } from "react";

export interface IntroFeature {
  heading: string;
  text: string;
  illustration?: ReactNode;
}

const ILLUSTRATIONS = [
  {
    blue: "M25 29h72v55H25zM25 43h72M34 36h3m5 0h3m5 0h3M36 56h25m-25 9h19",
    orange: "M113 74a19 19 0 1 1-38 0 19 19 0 0 1 38 0Zm-12 13 13 13",
  },
  {
    blue: "M25 32h99v53H25zM30 85l-9 10h107l-9-10M40 74V45m0 29h67",
    orange: "m49 64 15-10 13 4 23-14m-9 0h9v9",
  },
  {
    blue: "M43 26h47l15 15v49H43zM90 26v15h15M55 46h22m-22 10h30m-30 10h19",
    orange: "M122 81a19 19 0 1 1-38 0 19 19 0 0 1 38 0Zm-27 0 6 6 10-12",
  },
] as const;

export function IntroPage({
  heading,
  text,
  features,
  layout,
  illustration,
  copyClassName = "max-w-(--size-settings-start-copy)",
  children,
  "data-testid": testId,
}: {
  heading?: string;
  text?: ReactNode;
  features?: readonly IntroFeature[];
  layout?: "settings" | "settings-grid";
  illustration?: ReactNode;
  copyClassName?: string;
  children?: ReactNode;
  "data-testid"?: string;
}) {
  if (layout === "settings" || layout === "settings-grid") {
    const threeColumns = layout === "settings-grid";
    const FeatureHeading = heading ? "h3" : "h2";
    return (
      <div className="flex flex-col items-center gap-4 py-8 text-center" data-testid={testId}>
        {illustration}
        {(heading || text) && (
          <div
            className={`w-full space-y-1 ${copyClassName} ${threeColumns ? "self-start text-start" : ""}`}
          >
            {heading && <h2 className="text-xl font-semibold text-text-strong">{heading}</h2>}
            {text && <p className="text-(length:--text-settings-body) text-text-muted">{text}</p>}
          </div>
        )}
        {features && (
          <ul
            className={`grid w-full gap-8 ${threeColumns ? "md:grid-cols-3" : "max-w-4xl sm:grid-cols-2"}`}
          >
            {features.map((feature) => (
              <li key={feature.heading} className="flex flex-col items-center gap-2">
                {feature.illustration}
                <FeatureHeading
                  className={`font-semibold text-text ${threeColumns ? "text-(length:--text-settings-start-feature)" : "text-(length:--text-settings-body)"}`}
                >
                  {feature.heading}
                </FeatureHeading>
                <p className="max-w-(--size-intro-caption-width) text-(length:--text-settings-body) text-text-muted">
                  {feature.text}
                </p>
              </li>
            ))}
          </ul>
        )}
        {children}
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col bg-bg p-(--size-intro-margin)" data-testid={testId}>
      <section className="flex flex-1 flex-col items-center justify-center gap-4 bg-surface px-4 py-8 text-center motion-reduce:[&_button]:transition-none">
        <h2 className="text-(length:--text-intro-title) font-semibold text-text">{heading}</h2>
        {text ? <p className="max-w-xl text-md text-text-muted">{text}</p> : null}
        <ul className="my-4 grid w-full max-w-4xl gap-6 sm:grid-cols-3">
          {features?.map((feature, index) => {
            const drawing = ILLUSTRATIONS[index % ILLUSTRATIONS.length] ?? ILLUSTRATIONS[0];
            return (
              <li key={feature.heading} className="flex flex-col items-center">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 150 112"
                  className="w-(--size-intro-illustration) max-w-full"
                  fill="none"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path
                    fill="var(--color-intro-illustration-backdrop)"
                    d="M15 66C9 50 25 26 51 24c19-2 25-11 46-6 27 6 43 26 38 49-5 21-20 32-47 31-18-1-28 5-47-1C22 91 19 79 15 66Z"
                  />
                  <path d={drawing.blue} stroke="var(--color-accent-blue)" />
                  <path d={drawing.orange} stroke="var(--color-accent-orange)" />
                </svg>
                <h3 className="mt-2 text-md font-bold text-text">{feature.heading}</h3>
                <p className="mt-1 max-w-(--size-intro-caption-width) text-balance text-md text-text-muted">
                  {feature.text}
                </p>
              </li>
            );
          })}
        </ul>
        {children}
      </section>
    </div>
  );
}
