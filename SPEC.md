SPEC.md: OnBench (v0.5, booking marketplace)

Source of truth for what to build. If code and this file disagree, this file wins; change the file first.

Product

OnBench is a booking platform for verified engineers' time. Clients browse engineers by skill, price and availability, book a session by the hour or by the day, meet, and pay through the platform. OnBench verifies that engineers are real and capable, holds the payment until the session happens, and charges a fee on each booking.

OnBench guarantees three things only: the engineer is verified, the money is handled safely, and the session actually happens. OnBench does NOT own or guarantee the outcome of any work done in a session.

Starting niche: backend, DevOps and security engineers. Market: Indian startups first. Currency: INR only.

Roles

client, engineer, admin. Enforced on the server for every request.

Stack (change here first if you change it)
Next.js (App Router) + TypeScript strict, already set up
Postgres via Supabase (managed auth + row-level security)
Payments behind a PaymentProvider interface. Dev/test uses FakePaymentProvider.
Email behind a Mailer interface. Dev uses a console mailer.
Meetings: engineer pastes a meeting link (Google Meet, Zoom, etc.) on the booking. No built-in video in v0.5.
Vitest for unit/integration tests. Playwright later for 2-3 end-to-end flows.
Entities
User(id, role, email, email_verified)
EngineerProfile(user_id, headline, bio, skills[], years, hourly_rate_inr, github_url, linkedin_url, verification_status: applied|in_review|verified|rejected|paused|banned, tier)
VerificationRecord(engineer_id, stage, result, reviewer_id, notes, at). Stages: identity, technical test, live interview, profile review.
AvailabilitySlot(engineer_id, start_at, end_at)
Booking(id, client_id, engineer_id, start_at, end_at, rate_snapshot_inr, amount_inr, platform_fee_inr, state, meeting_url, client_notes)
Payment(id, booking_id, provider_ref, amount_inr, status)
Payout(id, booking_id, amount_inr, status, release_at)
Review(booking_id, rater_id, score 1-5, comment)
Dispute(id, booking_id, opener_id, reason: no_show|session_not_held|other, evidence, decision)
ConsentLog(user_id, document, version, at)
AuditLog(actor_id, action, target, at)
Rules and timings (constants live in src/config/rules.ts, never scattered)

Placeholders, to adjust after real use:

Engineer response to a booking request: 24 hours
Client payment window after the engineer accepts: 24 hours
Free cancellation by client: more than 24 hours before the session
Client confirmation window after session end: 24 hours, then auto-confirm
Payout holdback after confirmation: 24 hours
Dispute window after session end: 24 hours
Platform fee: 15% of the booking amount (placeholder)
Session lengths: 30, 60, 90, 120 minutes, or a day block (8 hours)
Booking state machine (server-enforced; any other transition is rejected and tested)
From	To	Actor	Money effect
Requested	Accepted	engineer	none
Requested	Declined	engineer	none
Requested	Expired	system (24h)	none
Accepted	Paid	client payment	held
Accepted	Expired	system (payment window)	none
Paid	Cancelled	client (free window) or engineer	full refund
Paid	NoShow	client reports engineer no-show	full refund
Paid	Completed	system after session end	held
Completed	Confirmed	client, or system after 24h	holdback starts
Completed	Disputed	client or engineer within window	payout frozen
Disputed	Confirmed / Refunded / PartiallyReleased	admin with written reason	per decision
Confirmed	Released	system after holdback	payout to engineer
Released	Reviewed	both parties	none
Hard rules (each has a test)
A user can never read or modify another user's bookings, payments or notes.
Only engineers with verification_status = verified appear in search.
An engineer can never have two overlapping paid or accepted bookings (enforced in the database, not only in code).
The rate is copied into the booking at request time. Later rate changes do not affect it.
Money moves only through the state machine, never by direct update.
Payment and payout operations are idempotent (a repeated webhook changes nothing).
A client's email and phone are not shown to the engineer before payment, and the engineer's are not shown to the client at all. Contact happens through the platform.
Reviews are allowed only for Released bookings, one per party.
Every admin read of personal or verification data writes an AuditLog row.
No card numbers, bank account numbers or ID documents are stored. Only verification results and provider references.
Secrets only in environment variables, never in source.
Admin accounts require 2FA.
Out of scope for v0.5

Built-in video, task scoping and quotes, AI estimates or matching, team bookings, prepaid hour packs, "available now" sessions, native apps, multi-currency, public API, enterprise SSO.

Build slices (one PR each, in order)
Foundation: done.
Align rules.ts, its test and AGENTS.md with this spec.
Auth, roles, email verification, ConsentLog, AuditLog, RLS policies + isolation tests.
Engineer profile, verification records, admin verification queue (approve/reject).
Availability slots, search and filters (skill, rate, availability).
Bookings + state machine with a test for every valid and invalid transition, including overlap prevention.
Payments through FakePaymentProvider: fund, hold, release, refund, idempotent webhooks.
Session handling: meeting link, completion, auto-confirm and payout timers.
Reviews, disputes (no-show, session not held), email notifications, admin dashboard.
Later: real payment provider, prepaid packs, "available now" sessions, AI session notes (with consent), team bookings.
Definition of done for any slice

Tests written first and passing, CI green, no lint or type errors, no new secrets, README updated, and the author can explain the change.