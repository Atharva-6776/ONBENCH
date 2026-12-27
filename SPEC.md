# SPEC.md: OnBench (v0.5, booking marketplace)

Source of truth for what to build. If code and this file disagree, this file wins; change the file first.

## Product
OnBench is a booking platform for verified engineers' time. Clients browse engineers by skill, price and availability, book a session by the hour or by the day, meet, and pay through the platform. OnBench verifies that engineers are real and capable, holds the payment until the session happens, and charges a fee on each booking.

OnBench guarantees three things only: the engineer is verified, the money is handled safely, and the session actually happens. OnBench does NOT own or guarantee the outcome of any work done in a session.

Starting niche: backend, DevOps and security engineers. Market: Indian startups first. Currency: INR only.

## Roles
client, engineer, admin. Enforced on the server for every request.

## Stack (change here first if you change it)
- Next.js (App Router) + TypeScript strict, already set up
- Postgres via Supabase (managed auth + row-level security)
- Payments behind a `PaymentProvider` interface. Dev/test uses `FakePaymentProvider`.
- Email behind a `Mailer` interface. Dev uses a console mailer.
- Meetings: engineer pastes a meeting link (Google Meet, Zoom, etc.) on the booking. No built-in video in v0.5.
- Vitest for unit/integration tests. Playwright later for 2-3 end-to-end flows.

## Entities
- User(id, role, email, email_verified)
- EngineerProfile(user_id, headline, bio, skills[], years_experience, hourly_rate_inr, github_url, linkedin_url, verification_status: draft|in_review|verified|rejected|paused|banned, review_note, submitted_at, reviewed_at). Statuses changed in slice 3: 'draft' replaces 'applied' (an engineer saves a draft, then submits it to enter 'in_review'). Tier is deferred.
- VerificationRecord(engineer_id, stage, result, reviewer_id, notes, at). Stages: identity, technical test, live interview, profile review.
- AvailabilitySlot(engineer_id, start_at, end_at)
- Booking(id, client_id, engineer_id, start_at, end_at, rate_snapshot_inr, amount_inr, platform_fee_inr, state, meeting_url, client_notes)
- Payment(id, booking_id, provider_ref, amount_inr, status)
- Payout(id, booking_id, amount_inr, status, release_at)
- Review(booking_id, rater_id, score 1-5, comment)
- Dispute(id, booking_id, opener_id, reason: no_show|session_not_held|other, evidence, decision)
- ConsentLog(user_id, document, version, at)
- AuditLog(actor_id, action, target, at)

## Rules and timings (constants live in `src/config/rules.ts`, never scattered)
Placeholders, to adjust after real use:
- Engineer response to a booking request: 24 hours
- Client payment window after the engineer accepts: 24 hours
- Free cancellation by client: more than 24 hours before the session
- Client confirmation window after session end: 24 hours, then auto-confirm
- Payout holdback after confirmation: 24 hours
- Dispute window after session end: 24 hours
- Platform fee: 15% of the booking amount (placeholder)
- Session lengths: 30, 60, 90, 120 minutes, or a day block (8 hours)

## Booking state machine (server-enforced; any other transition is rejected and tested)
| From | To | Actor | Money effect |
|---|---|---|---|
| Requested | Accepted | engineer | none |
| Requested | Declined | engineer | none |
| Requested | Expired | system (24h) | none |
| Accepted | Paid | client payment | held |
| Accepted | Expired | system (payment window) | none |
| Paid | Cancelled | client (free window) or engineer | full refund |
| Paid | NoShow | client reports engineer no-show | full refund |
| Paid | Completed | system after session end | held |
| Completed | Confirmed | client, or system after 24h | holdback starts |
| Completed | Disputed | client or engineer within window | payout frozen |
| Disputed | Confirmed / Refunded / PartiallyReleased | admin with written reason | per decision |
| Confirmed | Released | system after holdback | payout to engineer |
| Released | Reviewed | both parties | none |

## Hard rules (each has a test)
1. A user can never read or modify another user's bookings, payments or notes.
2. Only engineers with verification_status = verified appear in search.
3. An engineer can never have two overlapping paid or accepted bookings (enforced in the database, not only in code).
4. The rate is copied into the booking at request time. Later rate changes do not affect it.
5. Money moves only through the state machine, never by direct update.
6. Payment and payout operations are idempotent (a repeated webhook changes nothing).
7. A client's email and phone are not shown to the engineer before payment, and the engineer's are not shown to the client at all. Contact happens through the platform.
8. Reviews are allowed only for Released bookings, one per party.
9. Every admin read of personal or verification data writes an AuditLog row.
10. No card numbers, bank account numbers or ID documents are stored. Only verification results and provider references.
11. Secrets only in environment variables, never in source.
12. Admin accounts require 2FA.
13. Engineer profiles and verification status change only through database functions (save, submit, admin review). No user has write access to engineer_profiles or verification_records. An engineer can edit only in draft or rejected; admins read other people's profiles only through functions that write an audit row, and have no direct table read.
14. Clients see only public engineer fields (headline, bio, skills, years, rate, availability), never email, GitHub or LinkedIn. Search lists only verified engineers who have upcoming slots, so pausing or banning an engineer hides them at once.
15. An engineer's slots can never overlap (enforced by a database constraint). Only verified engineers can add slots: 30-minute steps, at most 8 hours long, at most 60 days ahead. Slots are written only through functions.
16. Bookings are read and changed only through database functions; no user has table access. Engineers see a short client reference, never a client email. Clients see an engineer's public fields only.
17. Only accepted bookings take time from an engineer; requests block nothing. Two accepted bookings for one engineer can never overlap (database constraint), and accepting a booking declines overlapping requests. A booking must fit inside the engineer's free time (slots merged, minus accepted bookings).
18. Booking states change only along the allowed paths (database trigger): requested to accepted, declined, expired or cancelled; accepted to cancelled. Declined, expired and cancelled are final. Amount, time and parties are frozen once a booking exists.
19. The client pays the full amount (hourly rate pro rata, rate copied at request time). The platform fee (15 percent) is taken from the engineer's payout. A client may have at most 5 open requests, and a request expires after 24 hours or 1 hour before it starts, whichever is sooner.
20. Payments and settings have no table access for any user. Payment confirmation in fake mode is a database function a client can call only for their own payment and only while the setting payments_mode is 'fake'. The setting defaults to 'live', which refuses it. The app never holds the service role key. The browser never supplies a payment reference or an amount: the database creates the reference and takes the amount from the booking. A booking has at most one pending and one succeeded payment, and confirming twice changes nothing.
21. After the engineer accepts, the client must pay by a deadline: 24 hours later, but never later than 30 minutes before the session. An unpaid accepted booking past its deadline holds no time, cannot be paid, and is expired by the sweeper; its pending payment is cancelled. A paid booking blocks the engineer's time like an accepted one.
22. A paid booking can be cancelled before it starts. The engineer may always cancel; the client only more than 24 hours before the start. Either way the payment is refunded in full. A refund is only recorded in fake mode; in live mode the cancellation is refused until a real refund flow exists.
23. Booking states now include paid: accepted can become paid, expired or cancelled; paid can become cancelled. Completion, confirmation and payout (slice 7) and disputes (slice 8) add the later states.

## Out of scope for v0.5
Built-in video, task scoping and quotes, AI estimates or matching, team bookings, prepaid hour packs, "available now" sessions, native apps, multi-currency, public API, enterprise SSO. Engineer display names are deferred: search shows the headline for now, to be revisited with booking in slice 5.

## Build slices (one PR each, in order)
0. Foundation: done.
1. Align `rules.ts`, its test and `AGENTS.md` with this spec.
2. Auth, roles, email verification, ConsentLog, AuditLog, RLS policies + isolation tests.
3. Engineer profile, verification records, admin verification queue (approve/reject). Done in slice 3 (migration 20261215000000_engineer_profiles.sql).
4. Availability slots, search and filters (skill, rate, availability). Done in slice 4 (migration 20261216000000_availability_search.sql).
5. Bookings + state machine with a test for every valid and invalid transition, including overlap prevention. Slice 5 built the part before payment: requested, accepted, declined, expired, cancelled (migration 20261217000000_bookings.sql). The paid and later states arrive with slices 6 to 8.
6. Payments through FakePaymentProvider: fund, hold, release, refund, idempotent webhooks. Done in slice 6 (migrations 20261222000000 and 20261222000100): the fake provider only; the paid state, payment deadline, refunds and the payments_mode setting.
7. Session handling: meeting link, completion, auto-confirm and payout timers.
8. Reviews, disputes (no-show, session not held), email notifications, admin dashboard.
9. Later: real payment provider, prepaid packs, "available now" sessions, AI session notes (with consent), team bookings.

## Definition of done for any slice
Tests written first and passing, CI green, no lint or type errors, no new secrets, README updated, and the author can explain the change.
