import {
  addUp,
  type CategoryFigures,
  type ForecastModel,
  type ForecastTarget,
  mergeFigures,
} from "./model";

/**
 * In a forecast by territory the roles are the territories, and somebody who is in two of them is
 * there twice: the id of such a user is the person's and the territory's.
 */
export interface ForecastPeople {
  territories?: boolean;
  /** Everybody by their own id, where `users` has other ids. */
  names?: readonly { id: string; name: string }[];
  roles: readonly { id: string; name: string; parentId: string | null }[];
  users: readonly { id: string; name: string; roleId: string }[];
}
export const COMPANY_NODE = "company";
/** Deals of people who are no longer members. */
export const FORMER_NODE = "former";
/** What a viewer sees when their own row and the roles below them have no common row. */
export const SCOPE_NODE = "scope";
export const roleNode = (id: string) => `role:${id}`;
export const userNode = (id: string) => `user:${id}`;
export const memberOf = (userId: string, territoryId: string) => `${userId}@${territoryId}`;
/** Deals of a territory whose owner is not in it. */
export const othersNode = (territoryId: string) => `others:${territoryId}`;
/** Deals in no territory. */
export const UNASSIGNED_NODE = "unassigned";
const personOf = (nodeId: string) => nodeId.slice("user:".length).split("@")[0];

/** The row a deal counts in: a user of `people`, or one of the rows above. */
export function dealRow(
  people: ForecastPeople,
): (deal: { owner: string; territory?: string | null }) => string {
  if (!people.territories) return (deal) => deal.owner;
  const members = new Set(people.users.map((user) => user.id));
  const territories = new Set(people.roles.map((role) => role.id));
  return ({ owner, territory }) => {
    if (!territory || !territories.has(territory)) return UNASSIGNED_NODE;
    const member = memberOf(owner, territory);
    return members.has(member) ? member : othersNode(territory);
  };
}

export interface ForecastNode {
  id: string;
  kind: "company" | "role" | "user" | "former" | "scope" | "others" | "unassigned";
  /** Empty for rows named by the interface. */
  name: string;
  figures: CategoryFigures;
  target: ForecastTarget;
  /** Sum of the targets right below; null while none of them has one. */
  split: number | null;
  children: ForecastNode[];
  /** Whether the viewer may set this target. */
  editable: boolean;
  /** Whether the viewer may propose this target. */
  own: boolean;
}

const NO_TARGET: ForecastTarget = { amount: null, proposed: null, status: null };

/** Every row of the hierarchy; the top role is the company itself. */
export function forecastTree({
  people,
  figures,
  targets,
  model,
}: {
  people: ForecastPeople;
  figures: Readonly<Record<string, CategoryFigures>>;
  targets: Readonly<Record<string, ForecastTarget>>;
  model: ForecastModel;
}): ForecastNode {
  const row = (
    id: string,
    kind: ForecastNode["kind"],
    name: string,
    children: ForecastNode[],
    own?: CategoryFigures,
  ): ForecastNode => {
    const below = children.flatMap((child) => child.target.amount ?? []);
    const split = below.length ? addUp(below) : null;
    return {
      id,
      kind,
      name,
      children,
      figures: own ?? mergeFigures(children.map((child) => child.figures)),
      target:
        model === "bottom_up" && kind !== "user"
          ? { ...NO_TARGET, amount: split }
          : (targets[id] ?? NO_TARGET),
      split,
      editable: false,
      own: false,
    };
  };
  const ids = new Set(people.roles.map((role) => role.id));
  const roots = people.roles.filter((role) => !role.parentId || !ids.has(role.parentId));
  const members = (roleId: string) =>
    people.users
      .filter((user) => user.roleId === roleId)
      .map((user) => row(userNode(user.id), "user", user.name, [], figures[user.id] ?? {}));
  const others = (roleId: string) => {
    const own = figures[othersNode(roleId)];
    return own ? [row(othersNode(roleId), "others", "", [], own)] : [];
  };
  const below = (roleId: string): ForecastNode[] => [
    ...members(roleId),
    ...others(roleId),
    ...people.roles
      .filter((role) => role.parentId === roleId)
      .map((role) => row(roleNode(role.id), "role", role.name, below(role.id))),
  ];
  const known = new Set(people.users.map((user) => user.id));
  const former = people.territories
    ? []
    : Object.keys(figures).filter((owner) => !known.has(owner));
  const unassigned = people.territories && figures[UNASSIGNED_NODE];
  const [root] = roots;
  return row(COMPANY_NODE, "company", "", [
    ...(roots.length === 1 && root && !people.territories
      ? below(root.id)
      : roots.map((role) => row(roleNode(role.id), "role", role.name, below(role.id)))),
    ...(former.length
      ? [
          row(
            FORMER_NODE,
            "former",
            "",
            [],
            mergeFigures(former.map((owner) => figures[owner] ?? {})),
          ),
        ]
      : []),
    ...(unassigned ? [row(UNASSIGNED_NODE, "unassigned", "", [], unassigned)] : []),
  ]);
}

export function* forecastNodes(node: ForecastNode): Generator<ForecastNode> {
  yield node;
  for (const child of node.children) yield* forecastNodes(child);
}
export function findNode(root: ForecastNode, id: string): ForecastNode | undefined {
  for (const node of forecastNodes(root)) if (node.id === id) return node;
}

export interface ForecastViewer {
  userId: string;
  roleId: string;
  /** Whether they see their whole role: it shares among peers, or they are alone in it. */
  wholeRole: boolean;
  /** Administrators, and whoever sees the whole top role. */
  company: boolean;
  /** The territories they run; only for forecasts by territory, which their role does not open. */
  territories?: ReadonlySet<string>;
}
/** Rows that add up what nobody has a target for. */
const isRest = ({ kind }: ForecastNode) =>
  kind === "former" || kind === "others" || kind === "unassigned";

/**
 * The part of the hierarchy a viewer may see: their own row, their role with everyone in it when
 * they see the whole role, and everything below it. Only rows below their role can be edited.
 */
export function visibleForecast(
  tree: ForecastNode,
  viewer: ForecastViewer,
  model: ForecastModel,
): ForecastNode {
  const open = (node: ForecastNode, editable: boolean): ForecastNode => ({
    ...node,
    editable: editable && !isRest(node) && (model === "top_down" || node.kind === "user"),
    own: node.kind === "user" && personOf(node.id) === viewer.userId,
    children: node.children.map((child) => open(child, editable)),
  });
  if (viewer.company) return open(tree, true);
  if (viewer.territories) {
    const { territories } = viewer;
    const find = (node: ForecastNode): ForecastNode[] =>
      node.kind === "role" && territories.has(node.id.slice("role:".length))
        ? [
            {
              ...open(node, true),
              // The target of the whole territory comes from above.
              editable: false,
              children: node.children.map((child) => {
                const shown = open(child, true);
                return shown.own ? { ...shown, editable: false } : shown;
              }),
            },
          ]
        : node.kind === "user"
          ? personOf(node.id) === viewer.userId
            ? [open(node, false)]
            : []
          : node.children.flatMap(find);
    return scope(find(tree));
  }
  const role = findNode(tree, roleNode(viewer.roleId));
  // Members of the only top role stand right below the company.
  const place =
    role ?? (tree.children.some((node) => node.id === userNode(viewer.userId)) ? tree : undefined);
  const lower = (node: ForecastNode) =>
    node.children.filter((child) => child.kind === "role").map((child) => open(child, true));
  const self = findNode(tree, userNode(viewer.userId));
  const top: ForecastNode[] = [];
  if (role && viewer.wholeRole) {
    top.push({
      ...open(role, false),
      children: [
        ...role.children
          .filter((child) => child.kind === "user")
          .map((child) => open(child, false)),
        ...lower(role),
      ],
    });
    // A closed forecast can hold the person in another role than today's.
    if (self && !findNode(role, self.id)) top.unshift(open(self, false));
  } else top.push(...(self ? [open(self, false)] : []), ...(place ? lower(place) : []));
  return scope(top);
}

/** The rows of a viewer under one: the only one of them, or a row that adds them up. */
function scope(top: ForecastNode[]): ForecastNode {
  const [only] = top;
  if (only && top.length === 1) return only;
  const amounts = top.flatMap((node) => node.target.amount ?? []);
  return {
    id: SCOPE_NODE,
    kind: "scope",
    name: "",
    figures: mergeFigures(top.map((node) => node.figures)),
    target: { ...NO_TARGET, amount: amounts.length ? addUp(amounts) : null },
    split: null,
    children: top,
    editable: false,
    own: false,
  };
}

/** Whether the targets right below a row add up to something else than its own. */
export const isMismatch = (node: ForecastNode): boolean =>
  node.kind !== "scope" &&
  node.target.amount !== null &&
  node.split !== null &&
  Math.abs(node.target.amount - node.split) > 0.005;

export const openValue = (figures: CategoryFigures) => {
  const { closed: _, omitted: __, ...open } = figures;
  return {
    count: addUp(Object.values(open).map((figure) => figure.count)),
    value: addUp(Object.values(open).map((figure) => figure.value)),
  };
};
