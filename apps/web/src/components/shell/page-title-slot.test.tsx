import { act, cleanup } from "@testing-library/react";
import { type ReactNode, Suspense, use, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test } from "vitest";
import { BesidePageTitle, createPageTitleSlot, PageTitleSlotContext } from "./page-title";

afterEach(cleanup);

function Shell({ children }: { children: ReactNode }) {
  const [slot] = useState(createPageTitleSlot);
  return (
    <PageTitleSlotContext.Provider value={slot}>
      <div data-testid="slot" ref={slot.set} />
      <main>
        <Suspense fallback={<p>Loading</p>}>{children}</Suspense>
      </main>
    </PageTitleSlotContext.Provider>
  );
}

test("the page the server sent stays while its code is on the way", async () => {
  let arrive: () => void = () => {};
  const code = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const content = (
    <>
      <table aria-label="Records" />
      <BesidePageTitle>
        <button type="button">Views</button>
      </BesidePageTitle>
    </>
  );
  const Late = () => {
    use(code);
    return content;
  };
  const host = document.body.appendChild(document.createElement("div"));
  host.innerHTML = renderToString(<Shell>{content}</Shell>);
  const sent = host.querySelector("table");
  const root = await act(async () =>
    hydrateRoot(
      host,
      <Shell>
        <Late />
      </Shell>,
    ),
  );
  expect(host.querySelector("table")).toBe(sent);
  await act(async () => arrive());
  expect(host.querySelector("table")).toBe(sent);
  expect(host.querySelector("[data-testid=slot] button")?.textContent).toBe("Views");
  await act(async () => root.unmount());
  host.remove();
});
