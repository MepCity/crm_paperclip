import { createHomePages, type HomePages } from "@crm/core/home-pages";
import { requireActionPermission } from "./access/action-guard";

let pages: HomePages | undefined;

export const getHomePages = (): HomePages =>
  (pages ??= createHomePages({
    assertManager: (ctx) => requireActionPermission(ctx, { admin: "customizeHome" }),
  }));
