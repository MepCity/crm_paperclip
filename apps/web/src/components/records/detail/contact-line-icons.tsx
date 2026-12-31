import type { ReactNode } from "react";

// Original two-tone drawings; the fill comes from the tokens of the contacts card.
function LineIcon({ fill, children }: { fill: string; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill={fill}
      stroke="currentColor"
      strokeWidth="1.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="mt-[2px] size-[15px] shrink-0"
    >
      {children}
    </svg>
  );
}

export const EnvelopeLineIcon = () => (
  <LineIcon fill="var(--color-record-contact-line-mail)">
    <rect x="1" y="3" width="14" height="10.5" rx="1.5" />
    <path d="m1.5 4 6.5 5 6.5-5" fill="none" />
  </LineIcon>
);

export const DeskPhoneLineIcon = () => (
  <LineIcon fill="var(--color-record-contact-line-phone)">
    <path d="M4 6.5h8l2 5.5a1.5 1.5 0 0 1-1.5 2h-9A1.5 1.5 0 0 1 2 12Z" />
    <path d="M1 5.5C1 3.2 4 2 8 2s7 1.2 7 3.5c0 .8-.4 1.2-1 1.2h-1.7c-.6 0-1-.4-1-1V5.2H4.7v.5c0 .6-.4 1-1 1H2c-.6 0-1-.4-1-1.2Z" />
    <circle cx="8" cy="10.2" r="1.7" fill="none" />
  </LineIcon>
);

export const HandsetLineIcon = () => (
  <LineIcon fill="var(--color-record-contact-line-mail)">
    <path d="M3.3 1.5 5 1.2c.5-.1 1 .2 1.2.7l.9 2c.2.5.1 1-.3 1.3L5.6 6.2c.8 1.8 2.2 3.3 4.1 4.2l1.1-1.2c.3-.4.9-.5 1.3-.3l2 .9c.5.2.8.7.7 1.2l-.3 1.7c-.1.7-.7 1.3-1.5 1.3C6.7 14 2 9.2 2 3c0-.8.6-1.4 1.3-1.5Z" />
  </LineIcon>
);
