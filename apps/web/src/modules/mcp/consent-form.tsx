"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { type AuthorizationQuery, answerClient } from "./consent-actions";

/** The two answers. The browser goes to the client itself: its address can be an application. */
export function ConsentForm({ query }: { query: AuthorizationQuery }) {
  const t = useUiTranslations();
  const [state, setState] = useState<{ busy?: boolean; done?: boolean; problem?: string }>({});
  const answer = async (agreed: boolean) => {
    setState({ busy: true });
    const result = await answerClient(query, agreed);
    if (result.url === undefined) return setState({ problem: result.problem });
    window.location.assign(result.url);
    // An application opens beside this page, which then stays as it is.
    setState({ done: true });
  };
  if (state.done)
    return (
      <p role="status" className="auth-text">
        {t("mcp.consent.done")}
      </p>
    );
  return (
    <div className="flex flex-col gap-4">
      {state.problem && <Alert variant="danger">{state.problem}</Alert>}
      <div className="flex gap-3">
        <Button isDisabled={state.busy ?? false} onPress={() => void answer(true)}>
          {t("mcp.consent.allow")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={state.busy ?? false}
          onPress={() => void answer(false)}
        >
          {t("mcp.consent.deny")}
        </Button>
      </div>
    </div>
  );
}
