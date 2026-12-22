# API contract

> **This file is the source of truth for the API.** It started as the dashboard's contract.
> When an endpoint changes, update it here first. What is already built: see the README "API so far" table.
> The backend sends phone numbers as 10 digits (the apps add +91).

The endpoints both apps use. The types (`User`, `Job`, …) match `src/types/index.ts` in each app.

## Version 1 decisions (locked 23 Nov 2026)

Both apps (web dashboard and mobile) follow this file. A change goes here first, then into the backend, then into both apps.

- **Account status** is `active | pending | blocked`. There is no `suspended`. Blocking can carry an optional `reason`, which is saved in the admin activity log only.
- **Not in version 1** (can be added later, in this order: contract → backend → both apps): the HR private note on a candidate, the offer "reply by" date, the interview `note`, the "date joined" when hiring, the "Best fit" candidate sort / `match` score, and the `verifiedAadhaar` / `verifiedIti` flags (documents are not verified).
- **Uploads** are real files (`multipart/form-data` with `file` and `type`), never JSON with a link.
- **Changing a candidate's stage** uses one flat body: `PATCH /employer/applications/:id` with `{ stage, note?, notify?, interview?, offer? }`.
- **Admin users list** takes `role` = `worker` or `employer` (there is no "all").

## Conventions

- Base URL: `/api/v1`. JSON in, JSON out.
- Auth: `Authorization: Bearer <token>` (token comes from the login endpoints).
- Errors: HTTP status + body `{ "message": "Human-friendly text", "code": "MACHINE_CODE" }`.
  The UI shows `message` directly to the user, so write it in plain words.
- `401` on any call logs the user out. `403` + `code: "BLOCKED"` means the account is suspended.
- Dates are ISO strings (`2026-11-06T10:00:00.000Z`). Money is whole rupees.

## Auth

| Method | Path                        | Body                                     | Returns              | Notable errors                                                                                                                   |
| ------ | --------------------------- | ---------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/auth/signup/worker`       | `{ name, phone, email, password }`       | `AuthResponse` (201) | 409 `EXISTS` / `EXISTS_GOOGLE` / `PHONE_TAKEN`, 422 (password 8–128 characters)                                                  |
| POST   | `/auth/login`               | `{ email, password, role? }`             | `AuthResponse`       | 401 `INVALID_CREDENTIALS` / `USE_GOOGLE`, 409 `WRONG_ROLE`, 403 `BLOCKED`, 429                                                   |
| POST   | `/auth/signup/employer`     | `{ name, email, password, companyName }` | `AuthResponse` (201) | 409 `EXISTS` / `EXISTS_GOOGLE`                                                                                                   |
| POST   | `/auth/google`              | `{ idToken, role, companyName? }`        | `AuthResponse`       | 201 = new account. 422 `COMPANY_NAME_NEEDED`, 409 `WRONG_ROLE` / `GOOGLE_ACCOUNT_MISMATCH`, 401, 403 `BLOCKED`, 503 `GOOGLE_OFF` |
| GET    | `/auth/me`                  |                                          | `User`               | 401                                                                                                                              |
| POST   | `/auth/logout`              |                                          | `{ ok }`             |                                                                                                                                  |
| POST   | `/auth/onboarding/complete` |                                          | `User`               |                                                                                                                                  |

## Notifications (all roles)

| Method | Path                      | Returns                                    |
| ------ | ------------------------- | ------------------------------------------ |
| GET    | `/notifications`          | `AppNotification[]` (newest first, max 30) |
| POST   | `/notifications/:id/read` | `{ ok }`                                   |
| POST   | `/notifications/read-all` | `{ ok }`                                   |

## Worker (role = worker)

| Method        | Path                                | Body / query                                                                                                                                                                                                                                 | Returns                                                                                                     | Notable errors                                           |
| ------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| GET           | `/worker/summary`                   |                                                                                                                                                                                                                                              | `WorkerSummary` (incl. `missing[]` that drives the profile banner)                                          |                                                          |
| GET           | `/jobs`                             | query: `JobSearchParams`                                                                                                                                                                                                                     | `Paginated<JobForWorker>` (page size 10, only active jobs whose `deadline` hasn't passed, unpaid jobs last) |                                                          |
| GET           | `/jobs/:id`                         |                                                                                                                                                                                                                                              | `JobForWorker` (**never includes `hrPhone`**)                                                               | 404 `NOT_FOUND`                                          |
| GET           | `/companies/:id`                    |                                                                                                                                                                                                                                              | `CompanyForWorker` (company **without `gstNumber` and `hrPhone`** + its open jobs)                          | 404                                                      |
| POST / DELETE | `/jobs/:id/save`                    |                                                                                                                                                                                                                                              | `{ saved }`                                                                                                 |                                                          |
| GET           | `/worker/saved`                     |                                                                                                                                                                                                                                              | `JobForWorker[]`                                                                                            |                                                          |
| POST          | `/jobs/:id/apply`                   | `{ sentWith: "profile" \| "document", documentId? }`                                                                                                                                                                                         | `Application`                                                                                               | 410 `JOB_CLOSED`, 409 `ALREADY_APPLIED`, 409 `WITHDRAWN` |
| GET           | `/worker/applications`              |                                                                                                                                                                                                                                              | `WorkerApplication[]`. `contact` is set only when stage ≥ shortlisted **and** `job.allowCalls`              |                                                          |
| GET           | `/worker/applications/:id`          |                                                                                                                                                                                                                                              | `WorkerApplication`                                                                                         | 404                                                      |
| POST          | `/worker/applications/:id/withdraw` |                                                                                                                                                                                                                                              | `WorkerApplication`                                                                                         | 409 `CLOSED`                                             |
| GET / PATCH   | `/worker/profile`                   | PATCH: `Partial<WorkerProfile>` (phone and verification can't be changed). `trade: "other"` needs `customTrade` (2–50 characters): 422 `CUSTOM_TRADE_NEEDED`; any other trade clears it; a typed name that is in the list becomes that trade | `WorkerProfile`                                                                                             |                                                          |
| GET           | `/worker/documents`                 |                                                                                                                                                                                                                                              | `WorkerDocument[]` (no review status: documents are not verified)                                           |                                                          |
| POST          | `/worker/documents`                 | `multipart/form-data`: `file`, `type` (DocType). PDF/JPG/PNG/WEBP, max 5 MB                                                                                                                                                                  | `WorkerDocument` (with a `url` to the stored file)                                                          | 415 `BAD_TYPE`, 413 `TOO_BIG`                            |
| DELETE        | `/worker/documents/:id`             |                                                                                                                                                                                                                                              | `{ ok }`                                                                                                    |                                                          |
| POST          | `/worker/documents/:id/default`     |                                                                                                                                                                                                                                              | `{ ok }`                                                                                                    |                                                          |

## Employer (role = employer)

| Method      | Path                              | Body / query                                                                                                                                                                                                                                                                    | Returns                                                                                     | Notable errors                                                                                                    |
| ----------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| GET         | `/employer/summary`               |                                                                                                                                                                                                                                                                                 | `EmployerSummary`                                                                           |                                                                                                                   |
| GET         | `/employer/jobs`                  | query: `status?`                                                                                                                                                                                                                                                                | `Job[]`                                                                                     |                                                                                                                   |
| GET         | `/employer/jobs/:id`              |                                                                                                                                                                                                                                                                                 | `Job`                                                                                       | 404                                                                                                               |
| POST        | `/employer/jobs`                  | `JobInput`                                                                                                                                                                                                                                                                      | `Job`                                                                                       | 422 `VALIDATION`, 403 `NOT_VERIFIED` (publishing before company is approved)                                      |
| PATCH       | `/employer/jobs/:id`              | `Partial<JobInput>`                                                                                                                                                                                                                                                             | `Job`                                                                                       | 422, 403 `NOT_VERIFIED`                                                                                           |
| DELETE      | `/employer/jobs/:id`              |                                                                                                                                                                                                                                                                                 | `{ ok }`                                                                                    | 409 `HAS_APPLICANTS` (close it instead)                                                                           |
| GET         | `/employer/jobs/:id/candidates`   |                                                                                                                                                                                                                                                                                 | `Candidate[]` incl. the worker's `documents` (also resets the job's "new applicants" count) |                                                                                                                   |
| GET         | `/employer/candidates`            | query: `q?`, `stage?`, `jobId?`                                                                                                                                                                                                                                                 | `Candidate[]` across all the company's jobs                                                 |                                                                                                                   |
| PATCH       | `/employer/applications/:id`      | `{ stage, note?, notify?, interview?: { at, place, contactPerson?, bring? }, offer?: { pay, payPeriod, payType?, joiningDate, place, note? } }`. `offer` is required when `stage` is `offer`; sending it again while in `offer` updates the offer and clears the worker's reply | `Candidate`                                                                                 | 409 `WITHDRAWN`, 422 (interview time in the past, offer without pay / joining date / place)                       |
| POST        | `/employer/applications/:id/view` |                                                                                                                                                                                                                                                                                 | `{ ok }`                                                                                    | Adds a `viewed` timeline event once ("Seen by employer" for the worker). Any stage change also adds it if missing |
| GET / PATCH | `/employer/company`               | PATCH: `Partial<Company>` + `resubmit?: boolean`. `sector: "other"` needs `customSector` (2–50 characters): 422 `CUSTOM_SECTOR_NEEDED`; any other sector clears it; a typed name that is in the list becomes that sector. Jobs under `other` carry the company's `customSector` | `Company`                                                                                   | 422 (bad `hrPhone` / `pincode`). Changing `name` or `logoUrl` also updates the company's jobs                     |
| GET         | `/employer/company/documents`     |                                                                                                                                                                                                                                                                                 | `CompanyDocument[]`                                                                         | Verification proof. Only the company and admins see these                                                         |
| POST        | `/employer/company/documents`     | `multipart/form-data`: `file`, `type` (`gst` \| `udyam` \| `cin` \| `other`). PDF/JPG/PNG/WEBP, max 5 MB                                                                                                                                                                        | `CompanyDocument`                                                                           | 415, 413                                                                                                          |
| DELETE      | `/employer/company/documents/:id` |                                                                                                                                                                                                                                                                                 | `{ ok }`                                                                                    | 409 `LOCKED` once the company is approved                                                                         |

Moving a candidate sends the worker a notification (rejection only if `notify` isn't `false`).

## Admin (role = admin)

| Method | Path                               | Body / query                                   | Returns                                                                                                                                              | Notable errors                                  |
| ------ | ---------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| GET    | `/admin/summary`                   |                                                | `AdminSummary`                                                                                                                                       |                                                 |
| GET    | `/admin/verifications`             | query: `status?` (default pending)             | `VerificationItem[]` (companies only). `documents` = the company's uploaded `CompanyDocument`s; `details` include HR mobile, address and "Hiring as" |                                                 |
| POST   | `/admin/verifications/company/:id` | `{ decision: "approve" \| "reject", reason? }` | `{ ok }`                                                                                                                                             | 422 (reject without reason), 409 `ALREADY_DONE` |
| GET    | `/admin/jobs`                      | query: `q?`, `status?`, `state?`               | `AdminJobRow[]`                                                                                                                                      |                                                 |
| POST   | `/admin/jobs/:id/remove`           | `{ reason }`                                   | `{ ok }` (closes the job, tells the company)                                                                                                         | 422                                             |
| GET    | `/admin/users`                     | query: `role`, `q?`, `status?`, `state?`       | `AdminUserRow[]`                                                                                                                                     |                                                 |
| PATCH  | `/admin/users/:id`                 | `{ status, reason? }`                          | `{ ok }`                                                                                                                                             | 400 `SELF`                                      |
| GET    | `/admin/user-impact/:id`           |                                                | `{ activeJobs, applicants }` (shown before blocking a company)                                                                                       |                                                 |
| GET    | `/admin/audit`                     |                                                | `AuditEntry[]`                                                                                                                                       |                                                 |

Every admin decision is written to the audit log.

## Added after the gap review

Shapes are in the apps' `src/types/index.ts`.

### Public (no login)

| Method | Path                    | Body / query                          | Returns                 | Notes                                                                                                               |
| ------ | ----------------------- | ------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| GET    | `/public/jobs/:id`      |                                       | `Job` without `hrPhone` | The page a shared WhatsApp link opens. 404 for drafts or blocked companies.                                         |
| GET    | `/public/feed`          |                                       | `JobFeed`               | Open jobs and counts for the landing site, without company names or phones. Any site may read it; cached 5 minutes. |
| POST   | `/support`              | `{ topic, message, name?, contact? }` | `{ ok }`                | Help request. If logged in, contact comes from the account.                                                         |
| POST   | `/auth/password/forgot` | `{ email }`                           | `{ ok }`                | Same reply whether or not the email exists. The real API emails a link valid for 1 hour.                            |
| POST   | `/auth/password/reset`  | `{ token, password }`                 | `{ ok, role }`          | 410 `EXPIRED`, 422                                                                                                  |

### Any logged-in user

| Method      | Path                       | Body / query                 | Returns                           | Notes                                                                                                                                                                                                                 |
| ----------- | -------------------------- | ---------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST        | `/auth/password/change`    | `{ current?, next }`         | `{ ok }`                          | 422 `WRONG_PASSWORD`. `current` not needed when the account has no password yet (made with Google); that logs nobody out. Changing a password logs out other devices.                                                 |
| PUT         | `/me/phone`                | `{ phone }`                  | `User`                            | Workers only (403 others). 10-digit Indian mobile, not checked by SMS. 409 `PHONE_TAKEN`.                                                                                                                             |
| GET / PATCH | `/me/settings`             | `Partial<UserSettings>`      | `UserSettings`                    | Language, alerts, "let companies find me"                                                                                                                                                                             |
| PUT         | `/me/push-token`           | `{ token, platform, kind? }` | 204                               | This login's phone for push notifications. `platform`: `android` \| `ios` \| `web`; `kind`: `token` (default, FCM registration token) or `fid` (Firebase installation id). One per login: a new one replaces the old. |
| DELETE      | `/me/push-token`           |                              | 204                               | Stop push notifications for this login (logout does this too)                                                                                                                                                         |
| POST        | `/me/delete`               | `{ confirm: "DELETE" }`      | `{ ok }`                          | Worker: personal data erased, open applications withdrawn. Employer: the last HR user leaving hides the company and closes its jobs. (DPDP Act)                                                                       |
| GET         | `/messages`                |                              | `MessageThread[]`                 | One thread per application, from shortlisted onwards                                                                                                                                                                  |
| GET         | `/messages/:applicationId` |                              | `{ thread, messages: Message[] }` | Also marks the thread as read                                                                                                                                                                                         |
| POST        | `/messages/:applicationId` | `{ text }` (max 1000)        | `Message`                         | 403 `NOT_ALLOWED` before shortlisting or after closing, 403 `DISABLED` when admin turned messaging off. Admins can't read messages.                                                                                   |

### Worker

| Method | Path                                          | Body / query                                        | Returns                   | Notes                                                                                    |
| ------ | --------------------------------------------- | --------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------- |
| POST   | `/jobs/:id/report`                            | `{ reason, details? }`                              | `{ ok }`                  | reason: `asks_money \| fake \| wrong_details \| unsafe \| other`. 409 `ALREADY_REPORTED` |
| POST   | `/worker/applications/:id/interview-response` | `{ response: "attending" \| "cant_attend", note? }` | `WorkerApplication`       | Tells HR. Rescheduling clears the reply.                                                 |
| POST   | `/worker/applications/:id/offer-response`     | `{ response: "accepted" \| "declined", note? }`     | `WorkerApplication`       | Declining sets stage `withdrawn`                                                         |
| GET    | `/companies`                                  | query: `q?`, `sector?`                              | `{ company, openJobs }[]` | Approved companies only                                                                  |

`WorkerProfile` gained `languages`, `safetyTrainingHours`, `employmentType` and `photoUrl`, all optional.

### Employer

| Method | Path                                | Body / query                                               | Returns             | Notes                                                                                                                                                                                                                          |
| ------ | ----------------------------------- | ---------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/employer/talent`                  | query: `q?`, `trade?`, `experience?`, `city?`, `relocate?` | `TalentProfile[]`   | Only workers with `visibleToEmployers`. No phone, email or documents. At most 100, newest profiles first; with a `city`, workers living there come first. 403 `NOT_VERIFIED` / `DISABLED`                                      |
| POST   | `/employer/talent/:workerId/invite` | `{ jobId }`                                                | `{ ok }`            | Notifies the worker. 409 `ALREADY_APPLIED` / `ALREADY_INVITED`, 410 `JOB_CLOSED`, 404 if the worker is hidden. 60 invites an hour per HR user                                                                                  |
| GET    | `/employer/analytics`               |                                                            | `EmployerAnalytics` | Counted for all jobs except drafts. Steps count everyone who reached them, also if rejected or withdrawn later. `fillRate`: open jobs only, at most `openings` per job. Weeks are India days; the label is the week's last day |

`Company` gained `hrName`, `hrDesignation` and `sites`. Moving an interview that's already scheduled notifies the worker.

### Admin

| Method      | Path                       | Body / query                                         | Returns                                      | Notes                                                     |
| ----------- | -------------------------- | ---------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------- |
| GET         | `/admin/reports`           | query: `status?` (open, dismissed, job_removed, all) | `JobReport[]` + `jobStatus`, `reportsForJob` |                                                           |
| POST        | `/admin/reports/:id`       | `{ action: "dismiss" \| "remove_job", note? }`       | `{ ok }`                                     | Removing closes the job and resolves all its open reports |
| GET         | `/admin/support`           | query: `status?`                                     | `SupportTicket[]`                            |                                                           |
| POST        | `/admin/support/:id/close` |                                                      | `{ ok }`                                     | Notifies the user                                         |
| GET / PATCH | `/admin/settings`          | `Partial<PlatformSettings>`                          | `PlatformSettings`                           | Messaging, Find workers, auto-approve. Logged.            |

`AdminSummary` gained `openReports` and `openTickets`.

## Added for the data gaps (Nov 2026)

**Privacy rule for every worker response:** `rejectionNote` and the `note` on a `rejected` timeline event are for HR only ("only you see this"). Strip them from `WorkerApplication` (list, detail, withdraw, interview / offer replies). Company `gstNumber` and `hrPhone` are never sent to workers.

New optional fields (all optional, so old data still works):

- `Company`: `logoUrl`, `hrPhone`, `address`, `pincode`, `hiringType` (`direct` \| `agency`).
- `Job`: `companyLogoUrl` (copied from the company, like `companyName`), `licences[]` (same list as worker licences), `payType` (`in_hand` \| `ctc`), `workHours`, `contractLength` (contract jobs), `address`, `pincode`. Publishing needs `location.state`.
- `WalkIn`: `endDate`, `endTime`, `contactPerson`, `bring`.
- `Interview`: `contactPerson`, `bring`.
- `Application.offer`: `{ pay, payPeriod, payType?, joiningDate, place, note?, sentAt }`.
- `WorkerProfile.workHistory[]`: `{ company, role, from, to? }` (years; no `to` = still there).

Backend still to do: close jobs automatically at `deadline` (search already hides them), real distance for "Near me" (needs coordinates), email verification for employers.

## Backend notes (applying and hiring, Nov 2026)

- `POST /jobs/:id/apply` returns `WorkerApplication` (201). `sentWith: "document"` needs one of the worker's own `documentId`s, else 422 `NO_DOCUMENT`.
- `POST /worker/applications/:id/interview-response`: 409 `NO_INTERVIEW` when there is no interview. `offer-response`: 409 `NO_OFFER` when there is no offer.
- `PATCH /employer/applications/:id`: `stage` is one of `shortlisted | interview | offer | hired | rejected`. A missing interview or offer gives 422. Rescheduling the interview clears the worker's reply.
- HR gets a notification when a worker applies, withdraws, or replies to an interview or offer.
- `PATCH /employer/company`: if an **approved** company changes its `name` or `gstNumber`, it goes back to `verification: "pending"` for admin review. Its jobs are hidden from workers until it is approved again.

## Backend notes (home screens and notifications, Nov 2026)

- `GET /worker/summary`: `nextStep` is the next upcoming interview, or else an offer waiting for a reply.
- `GET /employer/summary`: `attention` also lists interviews the worker can't attend (`action: "New time"`). `applicantsPerDay` covers the last 7 days in India time.
- `GET /admin/summary`: `signupsPerWeek` uses real sign-ups only (6 weeks).
- `GET /admin/users`: query `role` (`worker` default \| `employer`), `q?`, `status?`, `state?`. Max 300 rows, newest first. An employer whose company is blocked shows as `blocked`.
- `state?` on `/admin/users` and `/admin/jobs` (used by the India map links): a state from the list, old names like "Orissa" work, anything else is 422 "Choose a state from the list.". Workers by their state, companies by their address, jobs by the work site.
- `GET /admin/jobs` `status?`: `active`, `closed`, or `open` = the map's "open now" (active, last date not passed, not removed, company approved and not blocked). Empty = every published job.
- `GET /admin/user-impact/:id`: `{ activeJobs, applicants }` for an employer; zeros for others.
- `POST /notifications/:id/read` answers `{ ok }` even for an unknown id (nothing changes).

## Also available (not in the tables above)

| Method | Path              | Body / query                               | Returns                   | Notes                                                                         |
| ------ | ----------------- | ------------------------------------------ | ------------------------- | ----------------------------------------------------------------------------- |
| GET    | `/public/jobs`    | query: `JobSearchParams`                   | `Paginated<JobForWorker>` | Job search without login (landing site). Same filters as `/jobs`, no `saved`. |
| DELETE | `/jobs/:id/save`  |                                            | `{ saved: false }`        | Unsave a job.                                                                 |
| GET    | `/auth/dev-users` |                                            | demo accounts             | **Development only** (`DEV_LOGIN=true`). Never on the live server.            |
| POST   | `/auth/dev-login` | `{ phone }` or `{ email }` or `{ userId }` | `AuthResponse`            | **Development only.** The apps' "Quick demo login" uses it.                   |

## Backend notes (reports, help, delete account, admin tools – Nov 2026)

- `POST /jobs/:id/report` → 201 `{ ok }`. `details` is required when `reason` is `other`. 409 `ALREADY_REPORTED` while the same worker's report is still open. Every admin gets a notification.
- `POST /admin/reports/:id`: `remove_job` uses `note` as the removal reason (default "Reported by workers and checked by our team"), closes the job and marks every open report for it `job_removed`. 409 `ALREADY_DONE` for a handled report.
- `POST /support` → 201 `{ ok }`. Works with or without login (an expired token counts as a guest). Logged in: name and contact come from the account. Guest: `contact` (email or 10-digit mobile) is required. Limited to 5 per 10 minutes per IP.
- `POST /admin/support/:id/close`: closing twice is fine. The user gets a notification if they have an account.
- `POST /me/delete` with `{ confirm: "DELETE" }`: the account shows as "Deleted user", phone/email/profile/documents/photo/saved jobs are erased, open applications are withdrawn, every login ends. Employer: open jobs close and the company is hidden when no other HR user is left. Admins get 403 `ADMIN`. A deleted account gets 401 `ACCOUNT_DELETED`.
- `GET /admin/audit`: newest 100 entries, in words (e.g. `action: "Blocked user"`, `target: "Raju – Asked workers for money"`).
- `PATCH /admin/settings`: only real changes are logged. `autoApproveCompanies` applies to new employer sign-ups; `messagingEnabled` and `talentSearchEnabled` are used by chat and Find workers.

## Backend notes (login – Nov 2026)

- Everyone logs in with **email + password** or **Google** (workers and HR). There is no OTP: the mobile number is only for companies to call.
- `role` on login is the tab the person chose (`worker` or `employer`). With the right password but the wrong tab → 409 `WRONG_ROLE` (the message names the right tab). Admins use `employer` or send no role. A wrong password and an unknown email get the same 401 `INVALID_CREDENTIALS`.
- An account made with Google has no password: login answers 401 `USE_GOOGLE`, sign-up with that email 409 `EXISTS_GOOGLE`. In Settings it can set a password (`/auth/password/change` without `current`) and then use both.
- `User` has `hasPassword` and `hasGoogle` (Settings shows "Change password" or "Set a password").
- Workers give their mobile number when signing up with email. Signing up with Google gives none, so the first welcome step asks for it (`PUT /me/phone`). Until then `POST /auth/onboarding/complete` and `POST /jobs/:id/apply` answer 422 `PHONE_NEEDED`. One number per account (409 `PHONE_TAKEN`); it is not checked by SMS.
- Limits: 50 login / sign-up / Google tries per 10 minutes per IP; 10 wrong passwords per 15 minutes per email (429 `TOO_MANY_REQUESTS`).
- Passwords are stored as scrypt hashes. Forgot password needs the email service (not built yet).
- Demo data: every account's password is `demo1234`; workers are `firstname.lastname@gmail.com` (e.g. `ramesh.kumar@gmail.com`).

## Backend notes (Google sign-in – Nov 2026)

- One endpoint for "Sign in with Google" and "Sign up with Google", for workers and HR (not admin). Free: the token is checked on our server with Google's public keys.
- `idToken` is the Google ID token: from the Android one-tap sheet (Credential Manager), or `credential` from Google's web button / one-tap prompt. `role` is the tab the person chose: `worker` or `employer`.
- The token must be made for one of our client IDs (`GOOGLE_CLIENT_IDS`), not expired, and the email confirmed by Google. Otherwise 401 `GOOGLE_TOKEN_INVALID` or `GOOGLE_EMAIL_NOT_VERIFIED`. Google unreachable → 503 `GOOGLE_UNAVAILABLE`. Not set up → 503 `GOOGLE_OFF`.
- Known person (by Google id, then by email) → 200 `AuthResponse`. An account made another way with the same email gets Google linked to it. One email is one account: the password and the other devices keep working. Changing the Gmail address later still logs in (Google's id stays the same).
- New person → 201 `AuthResponse` with `user.onboarded: false`, so the apps show the welcome steps:
  - worker: created from Google's name and email. No phone yet (asked in the first welcome step);
  - HR: also needs `companyName`. Without it → 422 `COMPANY_NAME_NEEDED`: ask for the company name and send the same request again with it. The company waits for approval as usual.
- Refused: account of the other role → 409 `WRONG_ROLE` (the message says which tab to use); admin → 403 `GOOGLE_NOT_FOR_ADMIN`; the email is linked to a different Google account → 409 `GOOGLE_ACCOUNT_MISMATCH`; blocked → 403 `BLOCKED`.
- Two taps at once make one account. "Delete my account" removes the Google link, so the same Google account can sign up fresh.
- 30 tries per 10 minutes per IP (429 `TOO_MANY_REQUESTS`).

## Backend notes (push notifications – Nov 2026)

- After login (and whenever Firebase gives a new id) the phone app calls `PUT /me/push-token`. If the same phone was logged in to another account before, that account stops getting pushes on it.
- Logout, blocking, deleting the account or an expired login stops the pushes. Phones where the app was removed are forgotten automatically.
- What is pushed:
  - every bell notification, with the same `title`, `body` and `link`, Android channel `updates`;
  - every new chat message, to the other side (the worker, or all HR users of the company): one notification per chat, like WhatsApp: title = company name or worker name, with `(3 messages)` when several are unread; body = the unread messages, one per line (the last 5, each up to 120 characters); `link` = `/worker/messages?c=<id>` or `/employer/messages?c=<id>`, channel `messages`, `group` = `chat-<applicationId>`. Each new push of a chat replaces the previous one; reading the chat starts the count again.
- Push `data` (strings): `channel`, `link` (when set), `group` and `tag` (messages; on Android the app replaces the notification with the same `tag`). The app opens `link` on tap.
- Pushes are sent even when the app is open: the app decides what to show (a banner, or nothing for the chat on screen).

## Backend notes (chat – Nov 2026)

- One chat per application, between the worker and the company's HR users (they share it). It opens when HR moves the worker to **shortlisted** (or later) and is never deleted. Messages are kept.
- Either side can write first. It stays open through interview, offer and **hired**.
- Read-only (`canSend: false`, sending gives 403 `NOT_ALLOWED`): rejected or withdrawn, job removed by admin, worker blocked or deleted, company blocked. Messaging off gives 403 `DISABLED`. Reading always works.
- Not your chat → 404. Your application but not shortlisted yet → 403 `NOT_ALLOWED`. Admins → 403.
- `GET /messages/:applicationId` → `{ thread, messages, hasMore }`, messages oldest first:
  - no query: the newest 50, and marks the chat read for your side;
  - `?before=<messageId>`: the 50 before it (scrolling up);
  - `?after=<messageId>`: only newer ones (up to 200; refresh / catch-up). Doesn't mark read.
  - A message id from another chat → 422 `BAD_CURSOR`.
- `POST /messages/:applicationId/read` → `{ ok }`: marks read without loading messages.
- `POST /messages/:applicationId` `{ text, clientId? }` → 201 `Message`. Text is trimmed, invisible characters are removed, line breaks are kept (at most 10 in a row), 1–1000 characters. `clientId` (app-made, letters/numbers/`-`/`_`, up to 64): sending the same one again returns the first message with 200 instead of saving a copy. 20 messages a minute per person (429).
- `Message` also has, **only on your own messages**: `clientId?` and `seen` (the other side opened the chat after it was sent).
- `unread` in `MessageThread` is the number of messages from the other side since you last opened the chat. Writing a message also counts as reading.
- Chat messages don't create bell notifications; the Messages badge shows `unread`.
- The inbox answers 304 when nothing changed (ETag), so polling is cheap.

## Live chat updates (WebSocket – Nov 2026)

Address: `ws://<host>/ws` (`wss://` on the live server), same port as the API. Workers and HR only.

1. Connect, then send the login as the **first** message (never in the URL): `{ "type": "auth", "token": "<login token>" }`
2. The server answers `{ "type": "ready" }`. No login within 10 s → closed.
3. Events from the server (only "something changed"; load the data through the normal API):

| Event               | Fields                                       | What the app does                                                                         |
| ------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `message:new`       | `message` (a `Message`, as you would see it) | Add it / refresh the chat and the inbox                                                   |
| `chat:read`         | `applicationId`, `side`, `at`                | `side` = who opened the chat. Refresh: ticks turn ✓✓, or your other device's badge clears |
| `chat:typing`       | `applicationId`, `side`                      | Show "typing…" for about 4 s                                                              |
| `chat:changed`      | `applicationId`                              | The chat opened, closed or changed stage: refresh it                                      |
| `messaging:changed` | `enabled`                                    | Admin switched messaging: refresh chats                                                   |

4. The app may send `{ "type": "typing", "applicationId": "..." }` (the server passes on at most one every 2.5 s). **Sending messages stays on `POST /messages/:applicationId`.**

Close codes: `4001` log in again (logged out, blocked, session ended – don't retry) · `4003` admins (don't retry) · `4008` no login in time · `4029` more than 10 connections for one person. Anything else: reconnect after 1 s, 2 s, 5 s, 10 s, 30 s…, then reload the chats (or use `?after=`), so nothing is missed.

The server pings every 30 s and checks the session again; logging out or blocking closes the connection at once. Browsers from sites not in `CORS_ORIGINS` are refused. The phone app sends no origin or the API's own address (React Native adds it), which is allowed; it must still log in.

## India map stats (Dec 2026, admins only)

| Method | Path                      | Query                                                                                                                      | Returns                                                                                                                                           | Notable errors                                        |
| ------ | ------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| GET    | `/admin/stats/geo`        | `from?`, `to?` (YYYY-MM-DD, India days, both included), `trade?`, `sector?`, `jobs?` (`open` default \| `all`), `refresh?` | `{ asOf, filters, ratioMinWorkers, totals, states[36], unknown }`                                                                                 | 422 (bad date, start after end, unknown trade/sector) |
| GET    | `/admin/stats/geo/:state` | same as above                                                                                                              | `{ state, asOf, filters, counts, jobsPer100Workers, tradesWanted, tradesAvailable, topCities, topCompanies, pay, pfEsi, gender, signupsByMonth }` | 404 (not a state; old names like "Orissa" work)       |

- Each state row: `workers, companies, verifiedCompanies, jobs, openings, applications, hires, jobsPer100Workers`. All 36 states are always listed (zeros included), in the order of `STATE_NAMES`.
- `unknown`: rows with no state or a state not in the list, so `totals` = all states + unknown. `totals.peopleHired` counts each hired worker once.
- `jobsPer100Workers` is `null` when the state has fewer than `ratioMinWorkers` (10) workers.
- What counts (plan M0.3): workers not deleted or blocked; companies not blocked; jobs open now (or every published one with `jobs=all`) from approved, unblocked companies; jobs, applications and hires are placed at the work site, companies at their address.
- `pay.averageMonthly`: daily pay × 26; jobs with no pay are left out (`null` when none show pay). `signupsByMonth`: last 12 months in India time, ignores `from`/`to`.
- Answers are kept for 5 minutes per set of filters; `refresh=true` gets fresh numbers. Only totals, never names of workers.
- `GET /admin/stats/impact` (same filters): `{ asOf, filters, minSample, decentWork, gender, fairAccess }`.
  - `decentWork` (SDG 8): `hires`, `peopleHired`, `daysToHire { median, basedOn }` (applying → hired), `pfEsi { count, of, share }`, `safetyTraining { count, of, share, medianHours }`, `pay { offered, offeredBasedOn, expected, expectedBasedOn, byTrade[] }` (median monthly ₹, daily pay × 26; `byTrade` only trades with 3+ jobs and 3+ workers, top 5).
  - `gender` (SDG 5): `workers` and `hires`, each `{ women, of, share, notGiven }`; `of` counts only people who gave their gender.
  - `fairAccess` (SDG 10): `closeToHome { sameTown, sameState, otherState, of, shareSameState }` (hires where both states are known), `feeJobsRemoved` (removed for asking workers for money), `reports { total, handled, open, medianHoursToHandle }`.
  - Every `share` (percent, one decimal) and median is `null` when based on fewer than `minSample` (5), so the screen says "Not enough data yet". `refresh=true` here, or on `/geo`, clears all map and impact caches.
- `GET /admin/stats/districts` (same filters): Odisha by district: `{ state, asOf, filters, ratioMinWorkers, totals, districts[30], unknown }`, each with `workers, jobs, openings, applications, hires` (+ `jobsPer100Workers` per district). Companies have no district. `totals` (districts + `unknown`) equals Odisha on `/geo`.
- `GET /admin/stats/towns` (same filters): `{ asOf, filters, towns: [{ city, state, workers, jobs }] }`, up to 500 towns, biggest first, "angul"/"Angul " counted as one. The dashboard places the towns it knows as bubbles.
- `GET /admin/stats/flows` (same filters): where hired workers came from. `{ asOf, filters, hires, local: [{ state, hires }], localTotal, routes: [{ from, to, hires }], moved, unknownHome, unknownWork, shareLocal }`. Hired applications only, from the worker's home state to the job's state. Same state on both ends counts as local, not a route. `routes` is every route, biggest first (the dashboard draws the top 15). Hires with no home state or no job state are counted in `unknownHome` / `unknownWork` and left out of the rest, so `localTotal + moved + unknownHome + unknownWork = hires`. `shareLocal` is the percent hired in their own state, `null` when fewer than 5 hires have both states.
- `GET /admin/stats/trades` (same filters; `trade` is ignored): every trade side by side. `{ asOf, filters, trades: [{ trade, workers, jobs, openings, companiesHiring, applications, hires, peopleHired, companiesHired }], workersWithoutTrade }`, one row per trade, most hires first. Workers by their trade; jobs, applications and hires by the job's trade. `companiesHiring` = companies with a counted job (open now by default), `companiesHired` = companies with a hire.
- `GET /admin/stats/trades/:trade` (same filters): one trade in full; 404 when not a trade. `{ trade, asOf, filters, totals, pay, funnel, byMonth, companies, hiredFrom, women, map }`:
  - `totals`: the overview row. `pay { postedMonthly, postedJobs, offeredMonthly, offers }`: average monthly ₹ (daily × 26) of counted jobs (middle of the range) and of hired workers' offers; `null` when none.
  - `funnel { applied, shortlisted, interview, offer, hired }`: applications that reached each step (the stage now, or a timeline entry for ones later turned down or withdrawn; a hire reached every step).
  - `byMonth [{ month, hires, workers }]`: always the last 12 months (date filter ignored).
  - `companies [{ id, name, city, state, verified, hires, jobs, openings, lastHire }]`: companies with a hire or a counted job in this trade, most hires first, up to 50.
  - `hiredFrom { states, unknownState, odishaDistricts, odishaUnknownDistrict, towns, sameStateShare, bothKnown }`: home of hired workers (`[{ name, count }]`, biggest first; towns top 8). `sameStateShare` is the percent hired in their own state, `null` below 5.
  - `women { workers, hires }`: percent of those who gave a gender, `null` below 5.
  - `map { states[], unknown, odisha[30], odishaUnknown }`: per place `workers` (home), `jobs` and `openings` and `hires` (work site), `hiredFromHere` (home of hired workers). Each column plus `unknown` adds up to `totals`.
- Places (Dec 2026): worker `location` and job `location` take an optional `district` (Odisha only for now; old spellings like "Baleshwar" work; unknown text is 422 "We could not find the district …"; "" or null clears it). Left out, it is kept if the town did not change, otherwise filled from the town when certain ("Rourkela" → Sundargarh). Any state other than Odisha saves no district. Responses include `location.district` when set.

### Public counter (Dec 2026)

- `GET /public/reach` (no login): `{ version: 1, asOf, totals: { workers, openJobs, openings, peopleHired, states }, states: [{ state, workers, jobs }] }`. Open jobs now, no filters, counted the same way as the admin map. Only states with a worker or an open job are listed. Every count is rounded down (47 → 45, 312 → 310, 1,234 → 1,200, 12,345 → 12,000) and 1–4 is the text `"<5"`. No names, companies, trades, towns or dates. Kept for 1 hour (`Cache-Control: public, max-age=3600`), 30 requests a minute per address, and browsers may read it only from `LANDING_ORIGINS` (empty = `CORS_ORIGINS`).
