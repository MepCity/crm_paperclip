"use client";

import { createContext, type ReactNode, useContext, useState } from "react";
import { ComponentDialog } from "./component-host";
import type { Opening } from "./run-api";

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
        <ComponentDialog
          orgSlug={request.orgSlug}
          title={request.title}
          opening={request.opening}
          onClose={() => {
            setRequest(null);
            request.onClosed?.();
          }}
        />
      ) : null}
    </OpenContext.Provider>
  );
}
