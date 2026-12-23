import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { holdUnsavedWork } from "@/lib/api/client/unsaved-work";
import { LanguageProvider, useUiTranslations } from "./client-provider";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  refresh.mockClear();
});
function Draft() {
  const t = useUiTranslations();
  const [draft, setDraft] = useState("");
  return (
    <>
      <label>
        {t("settings.language")}
        <input value={draft} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <button type="button">{t("common.actions.save")}</button>
    </>
  );
}
describe("language provider", () => {
  it("renders the same language on the server without consulting navigator", () => {
    expect(
      renderToString(
        <LanguageProvider language="tr">
          <Draft />
        </LanguageProvider>,
      ),
    ).toContain("Kaydet");
    expect(
      renderToString(
        <LanguageProvider language="en">
          <Draft />
        </LanguageProvider>,
      ),
    ).toContain("Save");
  });
  it("asks for the session before a refresh while typed work is on the page", async () => {
    const session = vi.spyOn(globalThis, "fetch");
    render(
      <LanguageProvider language="en">
        <Draft />
      </LanguageProvider>,
    );
    const release = holdUnsavedWork(() => true);
    // Signed out: a refresh would move to sign-in and lose the draft.
    session.mockResolvedValueOnce(Response.json(null));
    fireEvent.focus(window);
    await waitFor(() => expect(session).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve));
    expect(refresh).not.toHaveBeenCalled();
    // Still signed in: a language saved in another tab arrives, the draft stays in place.
    session.mockResolvedValueOnce(Response.json({ user: { id: "user-1" } }));
    fireEvent.focus(window);
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    release();
    fireEvent.focus(window);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(session).toHaveBeenCalledTimes(2);
    session.mockRestore();
  });
  it("updates text and document language in place without losing a draft", () => {
    const result = render(
      <LanguageProvider language="en">
        <Draft />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Unsaved draft" } });
    result.rerender(
      <LanguageProvider language="tr">
        <Draft />
      </LanguageProvider>,
    );
    expect(screen.getByRole("button").textContent).toBe("Kaydet");
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Unsaved draft");
    expect(document.documentElement.lang).toBe("tr");
    fireEvent.focus(window);
    expect(refresh).toHaveBeenCalledOnce();
  });
  it("keeps the translator identity between renders so effects depending on it run once", () => {
    let language: "en" | "tr" = "en";
    const wrapper = ({ children }: { children: ReactNode }) => (
      <LanguageProvider language={language}>{children}</LanguageProvider>
    );
    const { result, rerender } = renderHook(() => useUiTranslations(), { wrapper });
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    language = "tr";
    rerender();
    expect(result.current).not.toBe(first);
    expect(result.current("common.actions.save")).toBe("Kaydet");
  });
});
