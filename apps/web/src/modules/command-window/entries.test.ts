import { expect, it } from "vitest";
import { type CommandEntry, findCommands, PER_GROUP } from "./entries";

const entry = (id: string, label: string, words: string[] = []): CommandEntry => ({
  id,
  group: id.split(":")[0] as CommandEntry["group"],
  label,
  words,
  run: () => {},
});
const turkish = [
  entry("go:leads", "İlgililer", ["Leads", "Git"]),
  entry("go:accounts", "Şirketler", ["Accounts"]),
  entry("go:cases", "Işık Talepleri", ["Cases"]),
  entry("create:Leads", "İlgili oluştur", ["Lead", "Create new", "Yeni oluştur"]),
  entry("settings:tags", "Yönetim › Dağıtım", ["Distribution"]),
];
const ids = (query: string, entries = turkish) =>
  findCommands(entries, query).flatMap((group) => group.entries.map(({ id }) => id));

it("finds words in both languages, whatever Turkish letters are typed", () => {
  for (const query of ["ilgililer", "İLGİLİLER", "ILGILILER", "ılgılıler", "leads"])
    expect(ids(query)[0], query).toBe("go:leads");
  for (const query of ["şirket", "sirket", "ŞİRKET", "accounts"])
    expect(ids(query), query).toEqual(["go:accounts"]);
  for (const query of ["ışık", "isik", "IŞIK"]) expect(ids(query), query).toEqual(["go:cases"]);
  for (const query of ["dağıtım", "dagitim", "DAĞITIM"])
    expect(ids(query), query).toEqual(["settings:tags"]);
  expect(ids("yeni lead")).toEqual(["create:Leads"]);
  expect(ids("nothing like it")).toEqual([]);
});

it("puts the best group first and shortens long ones", () => {
  const many = Array.from({ length: 12 }, (_, index) => entry(`go:${index}`, `My users ${index}`));
  const groups = findCommands([...many, entry("settings:users", "Users")], "users");
  expect(groups.map(({ group, entries }) => [group, entries.length])).toEqual([
    ["settings", 1],
    ["go", PER_GROUP],
  ]);
});

it("shows everything in the usual order while nothing is typed", () => {
  expect(findCommands(turkish, "  ").map(({ group }) => group)).toEqual([
    "go",
    "create",
    "settings",
  ]);
});
