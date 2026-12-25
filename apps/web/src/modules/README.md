# Module screens

1. Add a module package with a `ModuleScreenDefinition` (see `leads/definition.ts`).
   Keep only rules missing from service metadata here: label overrides, composite
   fields, menu inventory, optional status ribbon, form rules and timeline mapping.
   Fields, layout, views, picklists, business-card field order and users still come
   from the existing record service.
2. Add its definition to `moduleScreens` in `registry.ts`, which enables all six routes,
   and its names to `directory.ts`, which enables the shell links, create menu and page
   titles; `registry.test.ts` compares the two. The registry brings the code of every
   list, form and record page, so whatever stands on every page (the shell, fields,
   pickers) asks `directory.ts`; `shell-code.test.ts` fails when the shell reaches the
   registry again. Windows that few people open come through `lateWindow` when they open.
   `tab` controls page URLs; `apiName` controls service requests and list context.
3. Use the shared list, detail and form clients. Route server components validate
   the tab, check organization access and send only serializable route arguments
   across the client boundary. The client resolves presentation callbacks locally.
4. Add focused definition tests and reuse the existing screen tests. Unknown tabs
   reach the existing not-found boundary. Register unfinished modules only when
   their screens are ready; Leads and Contacts are registered.

Modules made by administrators are not in the registry: `modules/made/definition.ts` is the screen
of all of them. Pickers add them with `useWithMadeModules`, server pages with `madeModuleNames`.

The small Leads adapters preserve existing component-test entry points. Production
routes use `ModuleRouteClient` and the shared clients directly.
