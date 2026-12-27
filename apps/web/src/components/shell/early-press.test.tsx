import { act, cleanup, screen } from "@testing-library/react";
import { createElement, useEffect, useState } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { EARLY_PRESS_SCRIPT } from "./early-press";
import { RAIL_WIDTH_SCRIPT } from "./rail-width";

let root: Root | undefined;
beforeAll(() => {
  // Only a browser can make trusted events; here a person's press is one with a click count.
  // biome-ignore lint/security/noGlobalEval: the script runs as the document would run it
  (0, eval)(EARLY_PRESS_SCRIPT.replaceAll("event.isTrusted", "Boolean(event.detail)"));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  cleanup();
  document.body.replaceChildren();
});

function Counter() {
  const [presses, setPresses] = useState(0);
  return <Button onPress={() => setPresses(presses + 1)}>Pressed {presses}</Button>;
}

function draw(element = createElement(Counter)) {
  const container = document.createElement("div");
  container.innerHTML = renderToString(element);
  document.body.append(container);
  return {
    container,
    hydrate: () =>
      act(async () => {
        root = hydrateRoot(container, element);
      }),
  };
}

function press(node: Element, types = ["pointerdown", "click"]) {
  for (const type of types)
    node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 }));
}
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 80)));

it("presses again, once, when the code comes after the press", async () => {
  const { hydrate } = draw();
  const button = screen.getByRole("button");
  press(button);
  press(button);
  await hydrate();
  await settle();
  expect(button.textContent).toBe("Pressed 1");
});

it("presses again when the code comes between the press and its release", async () => {
  const { hydrate } = draw();
  const button = screen.getByRole("button");
  press(button, ["pointerdown"]);
  await hydrate();
  press(button, ["click"]);
  await settle();
  expect(button.textContent).toBe("Pressed 1");
});

function Redrawn() {
  const [drawn, setDrawn] = useState(0);
  const [presses, setPresses] = useState(0);
  useEffect(() => setDrawn(1), []);
  return (
    <button type="button" id="tab" key={drawn} onClick={() => setPresses(presses + 1)}>
      Pressed {presses}
    </button>
  );
}

it("presses a control that was drawn anew between the press and its release", async () => {
  const { container, hydrate } = draw(<Redrawn />);
  const before = screen.getByRole("button");
  press(before, ["pointerdown"]);
  await hydrate();
  expect(before.isConnected).toBe(false);
  press(screen.getByRole("button"), ["pointerup"]);
  // The browser gives the click to what holds both elements.
  press(container, ["click"]);
  await settle();
  expect(screen.getByRole("button").textContent).toBe("Pressed 1");
});

it("leaves links and submit buttons to the browser and forgets a press elsewhere", async () => {
  const seen = vi.fn((event: Event) => event.preventDefault());
  const { container, hydrate } = draw(
    <form>
      <a href="/next">Next</a>
      <button type="submit">Send</button>
      <Counter />
      <p>Text</p>
    </form>,
  );
  container.addEventListener("click", seen);
  press(screen.getByRole("link"));
  press(screen.getByRole("button", { name: "Send" }));
  press(screen.getByRole("button", { name: "Pressed 0" }));
  press(screen.getByText("Text"));
  await hydrate();
  await settle();
  expect(seen).toHaveBeenCalledTimes(4);
  expect(screen.getByRole("button", { name: "Pressed 0" })).toBeTruthy();
});

function Entries() {
  const [ticks, setTicks] = useState<readonly string[]>([]);
  const [text, setText] = useState("");
  const [choice, setChoice] = useState("a");
  return (
    <>
      {["One", "Two"].map((name) => (
        <label key={name}>
          <input
            type="checkbox"
            checked={ticks.includes(name)}
            onChange={({ target }) =>
              setTicks((now) => (target.checked ? [...now, name] : now.filter((it) => it !== name)))
            }
          />
          {name}
        </label>
      ))}
      <input
        type="email"
        aria-label="Name"
        value={text}
        onChange={({ target }) => setText(target.value)}
      />
      <select value={choice} onChange={({ target }) => setChoice(target.value)}>
        <option value="a">A</option>
        <option value="b">B</option>
      </select>
      <output>{`${ticks.join("+")} ${text} ${choice}`}</output>
    </>
  );
}

it("keeps every box ticked and every value entered before the code came", async () => {
  const { hydrate } = draw(<Entries />);
  for (const box of screen.getAllByRole("checkbox")) press(box, ["click"]);
  const name = screen.getByRole<HTMLInputElement>("textbox");
  const select = screen.getByRole<HTMLSelectElement>("combobox");
  const byPerson = (type: string) => new UIEvent(type, { bubbles: true, detail: 1 });
  name.value = "ada@example.test";
  name.dispatchEvent(byPerson("input"));
  select.value = "b";
  select.dispatchEvent(byPerson("change"));
  await hydrate();
  await settle();
  expect(screen.getByRole("status").textContent).toBe("One+Two ada@example.test b");
  expect(name.value).toBe("ada@example.test");
  expect(select.value).toBe("b");
  for (const box of screen.getAllByRole<HTMLInputElement>("checkbox"))
    expect(box.checked).toBe(true);
});

it("applies a saved rail width as the server's rail arrives", async () => {
  const key = "crm:pref:team:viewer:shell.railWidth";
  localStorage.setItem(key, "999");
  try {
    // biome-ignore lint/security/noGlobalEval: the script runs as the document would run it
    globalThis.eval(RAIL_WIDTH_SCRIPT);
    const rail = document.createElement("aside");
    rail.dataset.railPreference = key;
    document.body.append(rail);
    await Promise.resolve();
    expect(rail.style.getPropertyValue("--shell-rail-initial-width")).toBe("320px");
  } finally {
    localStorage.removeItem(key);
  }
});
