import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { RecordChoice } from "./record-choice";

afterEach(cleanup);
const options = [
  { value: null, label: "-None-" },
  { value: "a", label: "Alpha" },
];

test("muted empty value uses placeholder ink on the value span only", () => {
  render(
    <RecordChoice
      label="Salutation"
      value={null}
      onChange={() => {}}
      options={options}
      mutedEmpty
    />,
  );
  const trigger = screen.getByRole("button", { name: "Salutation" });
  const value = trigger.querySelector("[data-part=empty-value]");
  expect(value).toBeTruthy();
  expect((value as Element).classList.contains("record-prefix-empty")).toBe(true);
  expect(trigger.classList.contains("record-prefix-empty")).toBe(false);
});

test("selected muted choice drops empty marker and uses value ink", async () => {
  const user = userEvent.setup();
  function Controlled() {
    const [value, setValue] = useState<string | null>(null);
    return (
      <RecordChoice
        label="Salutation"
        value={value}
        onChange={setValue}
        options={options}
        mutedEmpty
      />
    );
  }
  render(<Controlled />);
  await user.click(screen.getByRole("button", { name: "Salutation" }));
  await user.click(screen.getByRole("option", { name: "Alpha" }));
  const trigger = screen.getByRole("button", { name: "Salutation" });
  const span = document.getElementById(trigger.getAttribute("aria-describedby") ?? "");
  expect(span?.getAttribute("data-part")).toBeNull();
  expect(span?.classList.contains("record-prefix-empty")).toBe(false);
});

test("arrow opens a choice panel and Escape restores the trigger", async () => {
  const user = userEvent.setup();
  render(<RecordChoice label="Choice" value={null} onChange={() => {}} options={options} />);
  const trigger = screen.getByRole("button", { name: "Choice" });
  expect(document.getElementById(trigger.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
    "-None-",
  );
  trigger.focus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("listbox")).toBeTruthy();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});
test("isolated open example and disabled state respect controlled selection", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  const result = render(
    <RecordChoice label="Choice" value="a" onChange={change} options={options} defaultOpen />,
  );
  expect(screen.getByRole("option", { name: "Alpha" }).getAttribute("aria-selected")).toBe("true");
  await user.click(screen.getByRole("option", { name: "Alpha" }));
  expect(change).toHaveBeenLastCalledWith("a");
  result.rerender(
    <RecordChoice
      label="Choice"
      value="a"
      onChange={change}
      options={options}
      disabled
      defaultOpen
    />,
  );
  expect(screen.queryByRole("listbox")).toBeNull();
  expect((screen.getByRole("button", { name: "Choice" }) as HTMLButtonElement).disabled).toBe(true);
});

test.each([false, true])("choice keeps one selected marker with inline=%s", (inline) => {
  render(
    <RecordChoice
      label="Choice"
      value="a"
      onChange={() => {}}
      options={options}
      defaultOpen
      inline={inline}
    />,
  );
  const selected = screen.getByRole("option", { name: "Alpha" });
  const empty = screen.getByRole("option", { name: "-None-" });
  expect(selected.getAttribute("aria-selected")).toBe("true");
  expect(selected.querySelectorAll("svg")).toHaveLength(1);
  expect(empty.querySelectorAll("svg")).toHaveLength(0);
  expect(selected.querySelector(".record-inline-choice-check") !== null).toBe(inline);
  expect(selected.querySelector(".record-choice-check") !== null).toBe(!inline);
  expect(empty.querySelector(".record-inline-choice-check") !== null).toBe(inline);
});

test("inline list closes on outside pointer while focus stays on an option", async () => {
  const user = userEvent.setup();
  render(
    <div>
      <button type="button">Outside</button>
      <RecordChoice
        label="Choice"
        value="a"
        onChange={() => {}}
        options={options}
        defaultOpen
        inline
      />
    </div>,
  );
  const selected = screen.getByRole("option", { name: "Alpha" });
  selected.focus();
  expect(screen.getByRole("listbox", { name: "Choice choices" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Outside" }));
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
});

test("inline list closes on Escape while focus stays on an option", async () => {
  const user = userEvent.setup();
  render(
    <RecordChoice
      label="Choice"
      value="a"
      onChange={() => {}}
      options={options}
      defaultOpen
      inline
    />,
  );
  const selected = screen.getByRole("option", { name: "Alpha" });
  selected.focus();
  expect(screen.getByRole("listbox", { name: "Choice choices" })).toBeTruthy();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
});

test("inline list stays open when focused selection scrolls its ancestor", async () => {
  render(
    <RecordChoice
      label="Choice"
      value="a"
      onChange={() => {}}
      options={options}
      defaultOpen
      inline
    />,
  );
  const selected = screen.getByRole("option", { name: "Alpha" });
  selected.focus();
  fireEvent.scroll(window);
  expect(screen.getByRole("listbox", { name: "Choice choices" })).toBeTruthy();
  const user = userEvent.setup();
  await user.click(screen.getByRole("option", { name: "-None-" }));
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("owner defaults to Search Users and keeps name, email, avatar and selected check", async () => {
  render(
    <RecordChoice
      label="Owner"
      value="tester"
      onChange={() => {}}
      options={[
        { value: "tester", label: "Example Tester", secondaryLabel: "tester@example.test" },
      ]}
      searchable
      owner
      defaultOpen
    />,
  );
  expect(screen.getByRole("textbox", { name: "Search Users" }).getAttribute("placeholder")).toBe(
    "Search Users",
  );
  const row = screen.getByRole("option", { name: /Example Tester/ });
  expect(row.querySelector(".record-owner-avatar")).toBeTruthy();
  expect(row.querySelector(".record-owner-name")?.textContent).toBe("Example Tester");
  expect(row.querySelector(".record-owner-email")?.textContent).toBe("tester@example.test");
  expect(row.querySelectorAll(".record-choice-check")).toHaveLength(1);
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

test("an empty inline choice says None in the interface language", async () => {
  const { LanguageProvider } = await import("@/i18n/client-provider");
  render(
    <LanguageProvider language="tr">
      <RecordChoice label="Seçim" value={null} onChange={() => {}} options={options} inline />
    </LanguageProvider>,
  );
  expect(screen.getByText("Hiçbiri")).toBeTruthy();
});

test("finds an option typed without accents", async () => {
  const user = userEvent.setup();
  render(
    <RecordChoice
      label="City"
      value={null}
      onChange={() => {}}
      options={[
        { value: "i", label: "Iğdır" },
        { value: "m", label: "Muş" },
      ]}
      searchable
    />,
  );
  await user.click(screen.getByRole("button", { name: "City" }));
  await user.type(screen.getByRole("textbox"), "igdir");
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Iğdır"]);
});

test.each([false, true])(
  "search navigates and picks without submitting with inline=%s",
  async (inline) => {
    const user = userEvent.setup();
    const change = vi.fn();
    const submit = vi.fn();
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input aria-label="Other field" />
        <button type="submit">Save</button>
        <RecordChoice
          label="Choice"
          value={null}
          onChange={change}
          options={[...options, { value: "al", label: "Alpine" }]}
          searchable
          inline={inline}
        />
      </form>,
    );
    await user.click(screen.getByRole("button", { name: "Choice" }));
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Search" });
    expect(document.activeElement).toBe(input);
    await user.type(input, "alp");
    expect(screen.queryByRole("option", { name: "-None-" })).toBeNull();
    const alpha = screen.getByRole("option", { name: "Alpha" });
    const alpine = screen.getByRole("option", { name: "Alpine" });
    expect(input.getAttribute("aria-activedescendant")).toBe(alpha.id);
    expect(alpha.hasAttribute("data-search-active")).toBe(true);
    await user.keyboard("{ArrowDown}");
    expect(input.getAttribute("aria-activedescendant")).toBe(alpine.id);
    expect(alpine.hasAttribute("data-search-active")).toBe(true);
    expect(alpha.hasAttribute("data-search-active")).toBe(false);
    await user.keyboard("{ArrowUp}");
    expect(input.getAttribute("aria-activedescendant")).toBe(alpha.id);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(change).toHaveBeenCalledExactlyOnceWith("al");
    expect(submit).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
  },
);

test("an empty search cannot choose, clearing restores None, and Escape cancels", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  const submit = vi.fn();
  render(
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <button type="submit">Save</button>
      <RecordChoice label="Choice" value="a" onChange={change} options={options} searchable />
    </form>,
  );
  const trigger = screen.getByRole("button", { name: "Choice" });
  await user.click(trigger);
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Search" });
  await user.type(input, "missing");
  expect(screen.getByRole("status").textContent).toBe("No results found");
  expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  await user.keyboard("{ArrowDown}{Enter}");
  expect(change).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(screen.getByRole("status")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear search query" }));
  expect(input.value).toBe("");
  expect(document.activeElement).toBe(input);
  expect(screen.getByRole("option", { name: "-None-" })).toBeTruthy();
  await user.type(input, "alp");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(change).not.toHaveBeenCalled();
});

test("opening search scrolls its list to a stored option", async () => {
  const user = userEvent.setup();
  const rect = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute("role") === "listbox") return new DOMRect(0, 0, 300, 200);
      if (this.getAttribute("role") === "option" && this.textContent === "Option 20")
        return new DOMRect(0, 640, 300, 32);
      return new DOMRect();
    });
  try {
    render(
      <RecordChoice
        label="Choice"
        value="20"
        onChange={() => {}}
        options={Array.from({ length: 20 }, (_, index) => ({
          value: String(index + 1),
          label: `Option ${index + 1}`,
        }))}
        searchable
      />,
    );
    await user.click(screen.getByRole("button", { name: "Choice" }));
    const list = screen.getByRole("listbox");
    await waitFor(() => expect(list.scrollTop).toBe(472));
    expect(document.documentElement.scrollTop).toBe(0);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Search" }));
  } finally {
    rect.mockRestore();
  }
});
