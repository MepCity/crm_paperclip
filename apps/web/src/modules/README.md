# Module screens

1. Add a module package with a `ModuleScreenDefinition` (see `leads/definition.ts`).
   Keep only rules missing from service metadata here: label overrides, composite
   fields, menu inventory, optional status ribbon, form rules and timeline mapping.
   Fields, layout, views, picklists, business-card field order and users still come
   from the existing record service.
2. Add its definition to `moduleScreens` in `registry.ts` (code of the server and tests) and to
   `screens` in `module-pages.tsx` (pages), its names to `directory.ts`, which enables the
   routes, the shell links, create menu and page titles, and, when it has conditions or a link
   label of its own, to `picker-filters.ts`. `registry.test.ts` compares them. A record page that
   is not the shared one is named in `record-pages.tsx`. `tab` controls page URLs; `apiName`
   controls service requests and list context.
3. Use the shared list, detail and form clients. The `page.tsx` files take their page from
   `routes/<kind>.tsx`, on the server: it checks the tab and the access to the organization and
   sends only serializable arguments. `pages/<kind>.tsx` draws it in the browser with
   `usePageDefinition()`.
4. Add focused definition tests and reuse the existing screen tests. Unknown tabs
   reach the existing not-found boundary. Register unfinished modules only when
   their screens are ready; Leads and Contacts are registered.

Modules made by administrators are not in the registry: `modules/made/definition.ts` is the screen
of all of them. Pickers add them with `useWithMadeModules`, server pages with `madeModuleNames`.

The small Leads adapters preserve existing component-test entry points. Production
routes use the shared clients directly; `ModuleRouteClient` checks the permission before them.

## What a page brings to the browser

- The bundler sends every client file that a `page.tsx` reaches, also those it does not draw. So
  each kind of page has a file of its own in `routes/`, and none reaches the registry.
- `ScreensOf` fetches the definition of the module a page shows with `next/dynamic`: the server
  names those files in the page, so nothing waits for them. Code that did not arrive is offered
  again (`orTryAgain`), like a window that opens late (`lateWindow`).
- The list, the form and the record page are fetched the same way (`late-pages.tsx`,
  `record-pages.tsx`). Once a page has its data, `PagesAhead` fetches the two others of the same
  module, and those of another module when the pointer or the focus reaches a link to it, so the
  click does not wait for code. Nothing is fetched ahead for who saves data. It draws the same
  `dynamic()` pages with `ahead`: an `import()` beside them would fetch other files
  (`page-code.spec.ts`).
- Whatever stands on every page (the shell, fields, pickers) asks `directory.ts`. Windows that few
  people open come through `lateWindow` when they open.
- The styles of lists, forms and record pages are one file, `components/parts.css`: nothing is
  drawn before the last style file is there, and many small ones cost a slow connection more than
  the few kilobytes a page does not use. Its order is part of the look; add new files at the end.
- Code that also runs in the browser imports nothing from `node:`; the bundler would add stand-ins
  (`node:crypto` alone is 130 KB).

`page-code.test.ts` and `shell-code.test.ts` name the way by which a file comes back.
