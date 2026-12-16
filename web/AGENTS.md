# Website UI rules (BoardUI)

- Use installed BoardUI components under `components/base` and `components/application` before hand-building anything. Add missing ones with `npx boardui@latest add <name>`.
- Colors are semantic tokens only (`text-text-*`, `bg-background-*`, `border-border-*`, `chart-1`..`chart-9` for data). No raw palette classes or hex values. `accent-*` is for actions and selection.
- Type uses the composite utilities (`text-body-medium`, `text-headline-medium`, ...). Panels are `rounded-3xl`.
- Merge classes with `cx()` from `@/utils/cx`. Icons come from `@remixicon/react`.
- Dark mode is the `.dark` class on `<html>`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
- The bench drawing (`components/bench`) is the one exception to semantic tokens: its colours are the physical materials.
- Charts use MUI X Charts, themed through `components/charts/chart-theme.tsx` with BoardUI tokens. The heatmap (Pro) and radial bar (Premium) charts show a watermark unless `NEXT_PUBLIC_MUI_X_LICENSE_KEY` is set.
- The edge-finding bench on `/algorithm` (`components/algorithm`, drawn with the anatomy kit in `components/iso`) is the second exception: its tones come from the kit's `--anatomy-*` variables, switched to light with `data-theme` from `useDark()`.
