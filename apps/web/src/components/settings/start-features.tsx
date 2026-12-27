import type { ReactNode } from "react";

interface StartFeature {
  title: string;
  description?: ReactNode;
  illustration?: ReactNode;
}

function FeatureIllustration({ index }: { index: number }) {
  return (
    <svg viewBox="0 0 240 180" className="h-full w-full" aria-hidden>
      <g
        fill="var(--color-illustration-paper)"
        stroke="var(--color-illustration-line)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {index === 0 ? (
          <>
            <path d="M74 111V91h92v20m-46-20V71" fill="none" />
            <rect x="96" y="45" width="48" height="26" rx="5" />
            <rect x="51" y="111" width="46" height="26" rx="5" />
            <rect x="143" y="111" width="46" height="26" rx="5" />
          </>
        ) : index === 1 ? (
          <>
            <rect x="67" y="43" width="106" height="94" rx="7" />
            <path d="m81 67 4 4 7-8m10 5h52m-73 21 4 4 7-8m10 5h44m-65 21 4 4 7-8m10 5h34" />
          </>
        ) : (
          <>
            <circle cx="120" cy="68" r="17" />
            <circle cx="78" cy="82" r="12" />
            <circle cx="162" cy="82" r="12" />
            <path d="M53 119a25 22 0 0 1 50 0zm84 0a25 22 0 0 1 50 0z" />
            <path d="M87 128a33 32 0 0 1 66 0z" />
          </>
        )}
      </g>
    </svg>
  );
}

export function SettingsStartFeatures({ features }: { features: readonly StartFeature[] }) {
  return (
    <ul className="mx-auto grid w-full max-w-4xl gap-8 text-center md:grid-cols-3">
      {features.map(({ title, description, illustration }, index) => (
        <li key={title} className="flex flex-col items-center gap-2">
          <div className="relative isolate mb-2 aspect-4/3 w-(--size-settings-illustration-width) max-w-full">
            <div
              aria-hidden
              className="absolute inset-x-0 inset-y-[12%] -z-10 rounded-[52%_48%_62%_38%/55%_60%_40%_45%] bg-(--color-settings-illustration-blob)"
            />
            {illustration ?? <FeatureIllustration index={index} />}
          </div>
          <h3 className="font-semibold text-text-strong">{title}</h3>
          {description && (
            <p className="text-sm leading-(--leading-settings-body) text-(--color-settings-description)">
              {description}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
