---
name: modern-web-guidance
description: |
  Modern web platform best practices from the Google Chrome team. Read it FIRST for HTML, CSS and client-side JavaScript or TypeScript work: dialogs, popovers, responsive layout, container queries, view transitions, forms, validation, autofill, accessibility, Core Web Vitals, image loading, browser security, passkeys, WebAssembly, dates and time zones.
  Do not use it for backend code, database work, CI or tooling.
---

# Modern Web Guidance (offline copy)

Source: npm package `modern-web-guidance` 1.0.5 by GoogleChrome, Apache-2.0 (see `LICENSE`).

Changes from the original: this copy contains the guides only. The CLI, its
telemetry and its scanner were left out, and links that ran
`npx modern-web-guidance@latest` now point to local files. Do not run that
command: it would execute an unpinned version from the network.

## How to use it

1. Search `INDEX.md` for the capability you need (for example "light dismiss dialog").
2. Read the matching file in `guides/`, plus the general guide for the area
   (`guides/js/js.md`, `guides/css/css.md`, `guides/forms/forms.md`...).
3. Before finishing, check the code against the guide, including its fallbacks.

## Rules

- Features that are Baseline Widely available need no fallback. For newer ones,
  follow the fallback in the guide.
- `AGENTS.md` takes precedence over these guides. Do not add polyfills or
  dependencies that a guide mentions without approval.
- The guides use plain HTML, CSS and JavaScript. Adapt them to React and strict
  TypeScript; for typing questions use the `typescript-advanced-types` skill.
- Guard `window` and other browser globals during server rendering.

## Updating

Download a specific version from npm, review it, and replace `guides/`.
