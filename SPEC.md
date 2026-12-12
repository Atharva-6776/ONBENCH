# SPEC.md: On-Demand Engineering Bench (v0.5 thin slice)

Source of truth for what to build. If code and this file disagree, this file wins; change the file first.

## Goal
Clients describe an engineering problem. An admin scopes and quotes it. The client funds it. An engineer is matched, delivers, the client approves, the engineer is paid.

## Roles
client, engineer, admin. Enforced on the server for every request.

## Stack (assumption, change here first if you change it)
- Next.js + TypeScript (App Router)
- Postgres via Supabase (managed auth + row-level security)
- Payments behind a `PaymentProvider` interface. Dev/test uses `FakePaymentProvider`. A real provider is plugged in later.
- Email via a provider behind a `Mailer` interface. Dev uses a console mailer.
- Vitest for unit/integration tests, Playwright for 2-3 end-to-end flows.

## Entities
User(id, role, email, email_verified) | EngineerProfile(user_id, skills[], years, rate_floor, availability, status: applied|active|paused|banned) | Organisation(id, name, billing) | Task(id, client_id, description, scope, quote_amount, quote_cap, state, est_hours, actual_hours, created_at) | Offer(id, task_id, engineer_id, status: pending|accepted|declined|expired, expires_at) | Delivery(id, task_id, link, notes, round) | Payment(id, task_id, provider_ref, amount, status) | Payout(id, task_id, amount, status, release_at) | Rating(task_id, rater_id, score, comment) | Dispute(id, task_id, opener_id, reason, evidence, decision) | ConsentLog(user_id, document, version, at) | AuditLog(actor_id, action, target, at)

## Task state machine (server-enforced; any other transition is rejected and tested)
| From | To | Actor | Money effect |
|---|---|---|---|
| Submitted | Scoped | admin | none |
| Scoped | Quoted | admin | none |
| Quoted | Declined | client | none |
| Quoted | Expired | system (7 days) | none |
| Quoted | Funded | client payment | held |
| Funded | Matching | system | held |
| Matching | Matched | engineer accepts offer | held |
| Matching | Refunded | system (no match in 72h) | full refund |
| Matched | InProgress | engineer | held |
| Matched / InProgress | Cancelled | client (before start) or admin | refund by rule |
| InProgress | Delivered | engineer | held |
| Delivered | ChangesRequested | client (max 2 rounds) | held |
| ChangesRequested | Delivered | engineer | held |
| Delivered | Approved | client, or system after 5 days | holdback starts |
| Delivered / ChangesRequested | Disputed | client or engineer | payout frozen |
| Disputed | Approved / Refunded / PartiallyReleased / Matching (replacement) | admin with reason | per decision |
| Approved | Released | system after 3-day holdback | payout |
| Released | Rated | client and engineer | none |

All durations live in `config/rules.ts` as constants, not scattered in code.

## Hard rules (each has a test)
1. A user can never read or modify another user's tasks, files, or payments.
2. Work cannot start unless the task is Funded.
3. Payment/payout operations are idempotent (a repeated webhook changes nothing).
4. Money moves only through the state machine, never by direct update.
5. Every admin read of personal data writes an AuditLog row.
6. No card numbers, bank account numbers, or ID documents are ever stored.
7. Secrets only in environment variables, never in source.
8. Ratings only for Released tasks, one per party.
9. Admin accounts require 2FA.

## Build slices (one PR each, in order)
1. Auth, roles, email verification, ConsentLog, AuditLog, RLS policies + isolation tests
2. Task model + state machine + full transition tests (valid and invalid)
3. Client intake (text + attachments), admin scope/quote screens
4. Payments via FakePaymentProvider: fund, hold, release, refund, idempotent webhooks
5. Engineer profile, admin search/offers, offer accept/decline/expiry
6. Delivery, changes, approval, auto-approval timer
7. Disputes with payout freeze and admin decision
8. Ratings, email notifications, admin dashboard
9. Later: LLM scoping (backend only, schema-validated, human override), real payment provider

## Definition of done for any slice
Tests written first and passing, CI green, no lint/type errors, no new secrets, README updated, and the author can explain the change.
