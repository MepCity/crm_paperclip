import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { StatusRibbon } from "./status-ribbon";
import { demoGroups, demoLabels, demoStages } from "./status-ribbon.demo";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(options: { value?: string | null; isDisabled?: boolean } = {}) {
  const { value = "stage-4", isDisabled = false } = options;
  const onSelect = vi.fn();
  render(
    <>
      <StatusRibbon
        stages={demoStages}
        value={value}
        terminalGroups={demoGroups}
        labels={demoLabels}
        isDisabled={isDisabled}
        onSelect={onSelect}
      />
      <p>Outside panel</p>
    </>,
  );
  return { onSelect, user: userEvent.setup() };
}

test("stages retain metadata order, exclude None, and mark only current stage", () => {
  setup();
  const stages = screen.getAllByRole("listitem");
  expect(stages.map((item) => item.textContent)).toEqual(
    demoStages.slice(1).map((stage) => stage.label),
  );
  expect(stages.filter((item) => item.hasAttribute("aria-current"))).toHaveLength(1);
  expect(stages[4]?.getAttribute("aria-current")).toBe("step");
  expect(stages[3]?.querySelector(".status-stage-thumb")).toBeTruthy();
  expect(stages[7]?.querySelector(".status-stage-thumb")).toBeTruthy();
  const thumb = stages[3]?.querySelector(".status-stage-thumb");
  expect(thumb?.getAttribute("fill")).toBe("currentColor");
  const terminal = screen.getByRole("button", { name: "Choose terminal stage" });
  expect(terminal.querySelector('svg[fill="currentColor"]')).toBeTruthy();
  expect(terminal.querySelector(".status-terminal-caret")).toBeTruthy();
});

test("stage menu opens by keyboard, checks current value and selects null", async () => {
  const { onSelect, user } = setup();
  const trigger = screen.getByRole("button", { name: "Choose stage" });
  trigger.focus();
  await user.keyboard("{Enter}");
  const search = screen.getByRole("textbox", { name: "Search stages" });
  expect(document.activeElement).toBe(search);
  const options = screen.getAllByRole("menuitemradio");
  expect(options.map((item) => item.textContent)).toEqual(demoStages.map((stage) => stage.label));
  expect(
    screen.getByRole("menuitemradio", { name: "Lost Lead" }).getAttribute("aria-checked"),
  ).toBe("true");
  expect(
    screen.getByRole("menuitemradio", { name: "Lost Lead" }).querySelector("svg"),
  ).toBeTruthy();
  await user.keyboard("{ArrowDown}{Home}");
  expect(document.activeElement).toBe(screen.getByRole("menuitemradio", { name: "-None-" }));
  expect(onSelect).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

test("search filters by case-insensitive substring, supports empty state and stored payload", async () => {
  const { onSelect, user } = setup();
  await user.click(screen.getByRole("button", { name: "Choose stage" }));
  const search = screen.getByRole("textbox", { name: "Search stages" });
  await user.type(search, "qU");
  await user.paste("aLi");
  expect(screen.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
    "Pre-Qualified",
    "Not Qualified",
  ]);
  await user.clear(search);
  await user.paste("unmatched");
  expect(
    screen.queryAllByRole("menuitemradio").filter((option) => option.hasAttribute("data-key")),
  ).toHaveLength(0);
  expect(screen.getByText("No matching stages")).toBeTruthy();
  await user.clear(search);
  await user.paste("Contact in");
  await user.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(
    screen.getByRole("menuitemradio", { name: "Contact in Future" }),
  );
  await user.keyboard("{Enter}");
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("stage-1");
});

test("terminal menu focuses search, skips group headers during navigation and closes on select", async () => {
  const { onSelect, user } = setup();
  const trigger = screen.getByRole("button", { name: "Choose terminal stage" });
  trigger.focus();
  await user.keyboard(" ");
  const dialog = screen.getByRole("dialog", { name: "Choose terminal stage" });
  expect(document.activeElement).toBe(within(dialog).getByRole("textbox"));
  await within(dialog).findAllByRole("menuitemradio");
  expect(
    within(dialog)
      .getAllByRole("menuitemradio")
      .map((item) => item.textContent),
  ).toEqual(["Junk Lead", "Not Qualified"]);
  expect(within(dialog).getByText("Junk").getAttribute("role")).not.toBe("menuitemradio");
  await user.keyboard("{ArrowDown}{Home}{ArrowDown}{Enter}");
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("stage-7");
  expect(screen.queryByRole("dialog")).toBeNull();
});

for (const name of ["Choose stage", "Choose terminal stage"]) {
  test(`${name} closes on Escape and outside click without selecting`, async () => {
    const { onSelect, user } = setup();
    const trigger = screen.getByRole("button", { name });
    await user.click(trigger);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox")));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    await user.click(trigger);
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.getAttribute("role")).toBe("menuitemradio");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    await user.click(trigger);
    await user.click(screen.getByText("Outside panel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });
}

test("terminal search preserves only matching groups", async () => {
  const { user } = setup();
  await user.click(screen.getByRole("button", { name: "Choose terminal stage" }));
  await user.paste("junk");
  expect(screen.getAllByRole("menuitemradio")).toHaveLength(1);
  expect(screen.queryByRole("group", { name: "Not Qualified" })).toBeNull();
});

test("mouse selection delivers current or changed stored values once", async () => {
  const { onSelect, user } = setup();
  const trigger = screen.getByRole("button", { name: "Choose stage" });
  await user.click(trigger);
  await user.click(screen.getByRole("menuitemradio", { name: "Lost Lead" }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("stage-4");
  expect(screen.queryByRole("dialog")).toBeNull();
  onSelect.mockClear();
  await user.click(trigger);
  await user.click(screen.getByRole("menuitemradio", { name: /^Contacted$/ }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("stage-2");
});

function stageButtons() {
  return screen
    .getAllByRole("listitem")
    .flatMap((item) => Array.from(item.querySelectorAll("button")));
}

test.each([null, "stage-2"])("with the value %s every step is a button", (value) => {
  setup({ value });
  const steps = demoStages.slice(1);
  expect(stageButtons()).toHaveLength(steps.length);
  for (const stage of steps)
    if (stage.value !== value)
      expect(screen.getByRole("button", { name: stage.label })).toBeTruthy();
  expect(
    screen.getAllByRole("listitem").filter((item) => item.hasAttribute("aria-current")),
  ).toHaveLength(value === null ? 0 : 1);
});

test.each([
  ["an open step", "Contacted", "stage-2"],
  ["a negative step", "Junk Lead", "stage-3"],
])("one click on %s selects its stored value once, without a menu", async (_name, label, value) => {
  const { onSelect, user } = setup();
  await user.click(screen.getByRole("button", { name: label }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(value);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the second click of a double click does not open the menu of the new step", async () => {
  const onSelect = vi.fn();
  function Ribbon() {
    const [value, setValue] = useState<string | null>("stage-4");
    return (
      <StatusRibbon
        stages={demoStages}
        value={value}
        terminalGroups={demoGroups}
        labels={demoLabels}
        onSelect={(next) => {
          onSelect(next);
          setValue(next);
        }}
      />
    );
  }
  render(<Ribbon />);
  const user = userEvent.setup();
  const step = screen.getByRole("button", { name: "Contacted" }).closest("li") as HTMLElement;
  await user.click(within(step).getByRole("button"));
  await user.click(within(step).getByRole("button"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("stage-2");
  // The step has the focus the pressed button lost; a later click opens its menu.
  const current = screen.getByRole("button", { name: "Choose stage" });
  expect(document.activeElement).toBe(current);
  await waitFor(async () => {
    await user.click(current);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

test("a newly chosen step slides to the middle; the first draw stays put when it is in sight", () => {
  const scrollBy = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollBy", {
    value: scrollBy,
    configurable: true,
  });
  const boxes = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      const index = Array.from(this.parentElement?.children ?? []).indexOf(this);
      const box = this.classList.contains("status-stage")
        ? { left: index * 100, width: 100 }
        : { left: 0, width: 500 };
      return { ...box, right: box.left + box.width } as DOMRect;
    });
  const ribbon = (value: string) => (
    <StatusRibbon
      stages={demoStages}
      value={value}
      terminalGroups={demoGroups}
      labels={demoLabels}
      onSelect={() => {}}
    />
  );
  const { rerender, unmount } = render(ribbon("stage-1"));
  expect(scrollBy).not.toHaveBeenCalled();
  rerender(ribbon("stage-6"));
  expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ left: 400, behavior: "smooth" });
  unmount();
  scrollBy.mockClear();
  render(ribbon("stage-7"));
  expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ left: 500, behavior: "auto" });
  boxes.mockRestore();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollBy");
});

test("steps and menus cannot be used while the ribbon is disabled", async () => {
  const { onSelect, user } = setup({ isDisabled: true });
  for (const button of screen.getAllByRole("button")) {
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await user.click(button);
  }
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});
