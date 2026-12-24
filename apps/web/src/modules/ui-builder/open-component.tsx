"use client";

import { createContext, lazy, type ReactNode, Suspense, useContext, useState } from "react";
import type { Opening } from "./run-api";

// Loaded on use: this stands on every page, and few of them ever open a component.
const ComponentDialog = lazy(async () => ({
  default: (await import("./component-host")).ComponentDialog,
}));

interface Request {
  orgSlug: string;
  title: string;
  opening: Opening;
  /** What was made in the window can belong on the page behind it. */
  onClosed?: () => void;
}
const OpenContext = createContext<(request: Request) => void>(() => {});
/** Opens a component in a window, from wherever a button stands on the page. */
export const useOpenComponent = () => useContext(OpenContext);

export function ComponentWindow({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  return (
    <OpenContext.Provider value={setRequest}>
      {children}
      {request ? (
        <Suspense fallback={null}>
          <ComponentDialog
            orgSlug={request.orgSlug}
            title={request.title}
            opening={request.opening}
            onClose={() => {
              setRequest(null);
              request.onClosed?.();
            }}
          />
        </Suspense>
      ) : null}
    </OpenContext.Provider>
  );
}
