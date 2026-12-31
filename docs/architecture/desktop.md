# Desktop architecture

`apps/desktop` is a React 19 and Vite workspace. `src/main.tsx` finds the `root` element and renders an empty `<main aria-label="Kara desktop application">` inside React `StrictMode`. The Vite HTML entry is `apps/desktop/index.html`.

Tailwind CSS, PostCSS, and the Vite React plugin are configured. There are currently no implemented pages, conversation UI, stores, API client, WebSocket client, or backend integration. Some source-tree `.js`, `.d.ts`, map, and tsbuildinfo files exist from prior TypeScript output; they are ignored rather than deleted by this documentation task.

## Commands

```bash
npm run dev:desktop
npm run typecheck
npm run build
```

The dev command runs Vite. The build runs TypeScript checking and Vite. A future UI should consume a versioned backend API rather than coupling directly to backend implementation modules.

Related: [backend architecture](backend.md), [limitations](../reference/limitations.md).
