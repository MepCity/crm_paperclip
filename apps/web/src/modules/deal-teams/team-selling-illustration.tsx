export function TeamSellingIllustration() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 350 230"
      className="h-auto max-h-(--size-team-selling-illustration-height) w-(--size-team-selling-illustration-width) max-w-full"
    >
      <ellipse cx="175" cy="117" rx="142" ry="94" fill="var(--color-surface-selected)" />
      <path
        d="M65 134v31a11 11 0 0 0 11 11h198a11 11 0 0 0 11-11v-31M175 133v43"
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth="2"
        strokeDasharray="5 5"
      />
      <g fill="var(--color-surface)" stroke="var(--color-control-border)" strokeWidth="2">
        <rect x="35" y="74" width="60" height="60" rx="12" />
        <rect x="121" y="23" width="108" height="110" rx="14" />
        <rect x="255" y="74" width="60" height="60" rx="12" />
      </g>
      <g fill="var(--color-primary)">
        <circle cx="65" cy="96" r="8" />
        <path d="M50 120a15 15 0 0 1 30 0z" />
        <circle cx="285" cy="96" r="8" />
        <path d="M270 120a15 15 0 0 1 30 0z" />
      </g>
      <path
        d="M143 108h64m-60-13 16-15 13 5 22-26m-14 0h14v14"
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="175" cy="176" r="25" fill="var(--color-success)" />
      <path
        d="m164 176 7 7 15-15"
        fill="none"
        stroke="var(--color-success-text)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
