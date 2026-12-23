"use client";

import { useEffect, useState } from "react";

/**
 * The one-time token of a mailed link, read from the address fragment: undefined until it was
 * looked for, null when there is none. The address is cleaned, so the token does not stay in the
 * browser history or in a copied address.
 */
export function useLinkToken(): string | null | undefined {
  const [token, setToken] = useState<string | null>();
  useEffect(() => {
    const found = /^#t=([A-Za-z0-9_-]+)/.exec(window.location.hash)?.[1];
    // A second run of this effect finds the address already cleaned and keeps the first answer.
    setToken((current) => found ?? current ?? null);
    if (found)
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
  }, []);
  return token;
}
