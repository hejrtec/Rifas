# Security Specification — Rifa Solidária Ilê Ìṣọ̀kan

## 1. Data Invariants
1. `raffleNumbers/{numberCode}` MUST NEVER store personal data (`fullName`, `whatsapp`, `receiptUrl`, `accessCode`).
2. `raffleNumbers/{numberCode}` status transitions:
   - Public participants may ONLY transition `available` -> `reserved` (or expired `reserved` where `reservedUntil < request.time` -> `reserved` / `available`), atomically paired with a valid `reservations/{reservationId}` document (`existsAfter`) and `reservedAt == request.time`.
   - Public participants may ONLY transition `reserved` -> `pending_review` when the corresponding `reservations/{reservationId}` transitions to `pending_review` (`getAfter(...).data.status == 'pending_review'`).
   - Numbers in `pending_review` or `paid` MUST NEVER be released or modified by non-admins.
   - Only verified admins (`isAdmin()`) may confirm payment (`paid`) or cancel reservations (`available`).
3. `reservations/{reservationId}` contains PII (`fullName`, `whatsappDisplay`, `whatsappNormalized`, `receiptUrl`) and MUST ONLY be readable (`get` and `list`) by `isAdmin()`.
4. `participantLookups/{lookupHash}` MUST forbid `list` (`allow list: if false`) and allow `get` strictly for valid 64-char SHA-256 hex IDs.
5. `auditLogs/{logId}` MUST be append-only by `isAdmin()` and strictly immutable (`update` and `delete` forbidden).
6. `drawResults/{resultId}` MUST be writable only by `isAdmin()` and locked against silent edits unless accompanied by an audited rectification.
7. `admins/{uid}` MUST forbid self-escalation; only bootstrap verified admin or existing admin may create/modify admin docs.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read (`get`/`list`) on `/reservations` or `/reservations/res_123`.
2. Unauthenticated `list` on `/participantLookups`.
3. Participant updating `/raffleNumbers/001` directly to `status: "paid"` (payment bypass).
4. Participant inserting ghost field `isAdmin: true` or `confirmedByUid: "hacker"` on `/reservations/res_123` (shadow update).
5. Participant releasing another person's active reservation before 48h (`reservedUntil > request.time`).
6. Participant releasing a `pending_review` number (`paymentDeclaredAt != null`) back to `available`.
7. Participant reading `/auditLogs` or deleting an `/auditLogs` entry.
8. Non-admin updating `/campaigns/main` (e.g., changing `pixKey` or `ticketPrice` or `demoMode`).
9. Unverified email spoof (`request.auth.token.email == "but.metabolismo.ufs@gmail.com"`, `email_verified: false`) writing to `/campaigns/main` or `/admins/fake`.
10. Participant self-creating `/admins/{theirUid}` to escalate privileges.
11. Oversized ID poisoning (`> 128` chars or invalid characters) on `/reservations/{id}` or `/raffleNumbers/{id}`.
12. Client-forged timestamps (`reservedAt != request.time` or `reservedUntil` > 49h) on `/reservations/res_123`.
