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
