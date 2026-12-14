# CLAUDE.md: instructions for AI coding tools in this repo

Read SPEC.md before any task. Do not add features outside the current slice.

## Working rules
- Plan first: list the files you will change and the tests you will add. Wait for approval on slices 1, 2 and 4.
- Write tests before implementation. Run them. Show the output.
- Small PRs: one slice or sub-slice at a time.
- TypeScript strict mode. No any without a comment explaining why.
- Business logic lives in src/domain/, with no framework imports. UI and API routes stay thin.
- All state changes go through src/domain/bookingStateMachine.ts. Never update booking.state directly.
- All money logic goes through the PaymentProvider interface. Never call a provider SDK from route handlers.
- Every API route: authenticate, authorise by role AND ownership, validate input with a schema, then act.

## Never
- Store card numbers, bank details, or ID documents.
- Hardcode secrets or commit .env files.
- Disable or weaken a test, lint rule, or RLS policy to make something pass. If a test seems wrong, say so and ask.
- Call an LLM from the browser (backend only, once LLM scoping exists).
- Invent requirements. If SPEC.md is ambiguous, ask.

## After each change, report
What changed, how to verify it, what you did NOT test, and any assumption you made.

## Commands
install:  npm install
dev:      npm run dev
test:     npx vitest run
lint:     npx eslint .
typecheck: npx tsc --noEmit
format:   npx prettier --check .
build:    npm run build

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
