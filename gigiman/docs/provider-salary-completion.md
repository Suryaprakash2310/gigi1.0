# Provider earnings preview and booking completion

## Scope and checkpoints

This change adds the shadow earnings and target experience to the Provider app. The Provider checkout started at e72a7a7 on dev, one commit behind its local origin/dev reference. Backend inspection used dev at 8e018d5, nine commits ahead of its tracking reference. Admin inspection used dev at 0967bee, one commit ahead of its tracking reference. The existing edit in src/screens/EmpBooking/index.tsx and the untracked ../c --noEmit and .idea/ entries are owner work.

## Open the preview

Sign in with a supported solo helper account in the approved isolated environment. Use any of these entry points.

| Location | Control | Destination |
| --- | --- | --- |
| Profile | Earnings preview | Targets in the Profile stack |
| Home | Today’s service progress → View earnings preview | Targets in the Profile stack |
| My Shifts | Service targets → View earnings preview | Targets in the Profile stack |

The Home card shows today's verified service, target, remaining service, and the posted preview amount. My Shifts shows today's service target as context beside the shift experience. Continue to use the existing reservation, check-in, checkout and break controls for attendance.

### Review targets

1. Switch between **Today**, **This Week**, and **This Month** for one current IST snapshot. Weeks start Monday. The period card shows the selected range and the date through which progress counts.
2. Enter an IST date as **YYYY-MM-DD** and press **Show date** to open a dated report. Use **Day**, **Week**, or **Month** to change the view for that date. Press **Current periods** to return to the shared live snapshot. You can also explicitly select today's date to view the current period's daily rows.
3. **Show target and attendance details** displays the recorded reservation and attendance coverage, expected reserved time, recorded breaks and net attendance. A dated report also shows daily classifications, such as rest day, holiday, outside enrollment and unavailable target types.
4. Pull down to refresh. A confirmed zero displays as **0 min**. Missing or incomplete target information displays as unavailable. Open attendance is provisional. Percentages can exceed 100%, and the progress bar fills to its maximum width.

A current date outside enrollment may still have historical reports or services. A successful summary with empty periods keeps the preview entry hidden. The backend uses this shared unavailable shape for accounts outside the pilot and does not supply a detailed enrollment reason for that shape. Successful reports with an outside-enrollment target provide historical navigation. A forbidden account, disabled reporting, an expired session and a temporary request failure have distinct handling. The entry points stay hidden when the session has no supported summary. An already-open preview shows the corresponding error, with retry available for temporary and unavailable reads.

### Review service earnings

1. Open **Service history**. It starts with the last seven IST dates.
2. Change **From date** and **Through date**, then press **Apply date range**. Both displayed dates are inclusive. The request sends the next day as the exclusive end. Choose up to 31 dates.
3. Read the safe booking reference, verified time, posted preview amount and posting or review status. A service crossing midnight can have records on two dates.
4. Use **Load more services** to request the next cursor page. Pull down to restart the list from its first page. After an invalid or expired cursor, refresh before paging again.

Attendance measures recorded shift time. Verified service is based on accepted completion evidence. Posted preview earnings are shadow amounts already recorded by the posting process. An awaiting-posting row can still contribute verified service. A delivery review can make verified duration unavailable. Earnings under review can make the posted amount unavailable.

### Worked example

| Backend metric | Value |
| --- | --- |
| Daily target | 360 minutes |
| Verified service | 300 minutes |
| Posted service time | 240 minutes |
| Verified time awaiting posting | 60 minutes |
| Remaining target | 60 minutes |
| Achievement | 8,333 basis points, displayed as 83.33% |

The backend uses all 300 enrolled verified minutes for achievement, including the 60 minutes awaiting posting. The app displays the returned remaining minutes and basis points. The posted preview amount comes from the backend's integer paise field.

## Read flow and data handling

| Screen or action | Authenticated request | Query |
| --- | --- | --- |
| Profile eligibility, Home, My Shifts and current target tabs | GET /api/provider/salary/targets/summary | None |
| Show date and dated period changes | GET /api/provider/salary/targets/progress | period and date |
| Service history | GET /api/provider/salary/targets/services | fromDate, toDateExclusive, limit and optional cursor |

The shared Axios client resolves the /api prefix against its configured base and attaches its normal bearer token. Salary requests bind to the active session so a queued request cannot switch accounts while resolving the stored token. The request query carries no provider identity. The Provider stack holds a single memory-only summary per authenticated session, coalesces overlapping reads, and reuses the snapshot for 30 seconds. Focus, foreground and socket reconnect can refresh it. Confirmed completion invalidates the snapshot using the existing completion screen and socket signal. Superseded reads are aborted and their results discarded. Logout or an actor change disposes the session and its screens.

Booking offers show employee amounts as **Customer booking price**. Employee Booking History labels its existing figures as booking value. The aggregated values in that screen come from booking prices and can use different boundaries from salary reporting. Tool-shop labels, wallet, commission, and the existing operational payment paths retain their current behavior.

## Finish a prepaid capacity booking

After the normal start OTP, open **Booking → Payment & Completion → Confirm service delivery**. Choose all work completed, only some completed, service interrupted, or disputed delivery. Every outcome requires an explicit selection and **Confirm and complete**. Non-full delivery may go to review. The existing operational guards still apply, including the assigned provider, verified full payment, started timer and consumed OTP. Use normal booking support if an interrupted service cannot pass those checks.

The previous Provider booking reads lacked a durable signal for deciding which payment or completion controls to show. Authenticated booking detail and active-booking responses now expose a derived capability. The API checks persisted capacity and verified capture evidence and identifies the assigned Provider. A normal booking returns LEGACY, a verified capacity booking returns CAPACITY_PREPAID, and inconsistent evidence returns UNAVAILABLE. An unavailable or missing capability shows **Refresh booking**. Deploy the Backend capability before distributing the new Provider binary. The existing compatibility adapter supports older binaries.

~~~json
{"completion":{"method":"CAPACITY_PREPAID","paymentVerified":true}}
~~~

The app checks the authoritative booking detail before calling POST /api/booking/:bookingId/complete. It sends only the explicit declaration.

~~~json
{"deliveryDeclaration":{"version":1,"outcome":"INTERRUPTED"}}
~~~

After an uncertain response, the app reads the same booking. A completed status confirms success. For a still-open eligible booking, **Check and retry completion** checks status first and reuses the same declaration. A declared outcome submitted for retry is stored locally only against the matching booking and signed-in Provider. Session changes clear it. After restart, open the recovered active booking and use **Review completion retry**. A booking already completed during an interrupted session is available in Booking History and drops out of active recovery. Customer payment and the legacy route are separate from this retry flow. Confirmed completion refreshes salary reporting. Posting can finish later.

## Completed service counts and configured shift rates

Earnings preview shows **Verified completed services** through the selected IST date. One fulfillment with verified minutes on two days contributes once to each daily count and once to a weekly or monthly slice containing both dates. Pending posting still counts. If there is no admitted evidence, the count is unavailable. Delivery review can yield zero with partial evidence coverage.

Open **My Shifts → Reserved → Show configured service rate** on your reservation. The authenticated read is GET /api/provider/salary/shifts/:occurrenceId/rate and takes no query. It uses the approved calendar and published policy pinned to the occurrence's enrollment. Existing rate precedence determines each configured window, including special replacements. The screen shows the rate per completed hour and distinguishes missing coverage, no enrollment and unavailable configuration. A shift spanning conflicting enrollments shows unavailable. Rates are previews until the existing booking admission point.

~~~json
{"data":{"status":"CONFIGURED","currency":"INR","frozen":false,"windows":[{"from":"2027-01-15T06:30:00.000Z","to":"2027-01-15T10:30:00.000Z","ratePaisePerHour":10000}]}}
~~~

## Exact Provider files

| File | Change |
| --- | --- |
| src/api/salary.api.ts | Typed request and response validation, date bounds, display formatting and reporting error states |
| src/api/providerCompletion.ts | Capability validation, dedicated submission and recovery |
| src/context/AuthContext.tsx | Clears pending declaration on session change |
| src/screens/EmpBooking/index.tsx | Explicit declaration and restart recovery with legacy payment controls |
| tests/providerCompletion.test.cjs | Completion, recovery and configured rate regression cases |
| src/api/client.ts | Session binding for reporting and suppression of salary response logging |
| src/utils/config/env.ts | Expo public URL overrides for the existing API and socket configuration |
| src/context/SalarySession.tsx | Actor-scoped summary, deduplication, cancellation and completion invalidation |
| src/components/profile/SalaryEntryCard.tsx | Home and My Shifts entry cards |
| src/navigation/EmployeeStack.tsx | Session lifetime and nested entry routing |
| src/navigation/EmpProfileStack.tsx | Earnings route |
| src/screens/profile/SalaryScreen.tsx | Targets, dated details and paginated service history |
| src/screens/profile/ProfileScreen.tsx | Backend-gated active Profile Earnings preview entry |
| src/screens/profile/MyShiftsScreen.tsx | Supplemental service target card |
| src/screens/profile/RecentBookingHistoryScreen.tsx | Neutral employee booking-value copy |
| src/screens/EmpDashboard/index.tsx | Supplemental Home progress card |
| src/screens/EmpDashboard/ClientRequestCard.tsx | Neutral employee offer price label |
| src/screens/EmpBooking/BookingCompleted.tsx | Refresh after confirmed completion |
| tests/providerSalary.test.cjs | Salary client, session, displays and wiring regression cases |
| docs/provider-salary-completion.md | Owner walkthrough and verification |

## Owner verification

Run these from PowerShell with the project's existing dependencies installed. The expected counts are 28 focused tests across the two S01-G files and 47 cases across all four Provider test files, including 19 pre-existing cases. The cases cover request construction, historical selection, partial data, zero, exact amounts, achievement beyond 100%, posting, pagination, response validation, session changes, cancellation, eligibility, navigation, operational wiring and booking price labels. The new completion cases cover capability validation, explicit outcomes, request locking, uncertain responses, saved retries and rate preview.

~~~powershell
Set-Location 'C:\Users\Sugadev\Desktop\gigi1.0-1\gigiman'
git --no-optional-locks status --short --branch
git --no-optional-locks -c core.whitespace=cr-at-eol diff --check
node --test tests/providerSalary.test.cjs tests/providerCompletion.test.cjs
node --test tests/availabilityFreshness.test.cjs tests/providerOperationalRecovery.test.cjs tests/providerSalary.test.cjs tests/providerCompletion.test.cjs
.\node_modules\.bin\tsc.cmd --noEmit
~~~

The TypeScript command checks the full existing app. Compare any baseline diagnostics with the current branch before attributing them to this change. The automated commands above use local mocks and source assertions. They require no emulator or isolated database.

### Interactive verification in the future approved environment

Use a Provider development client with this project's Firebase Auth and native modules installed. Start an Android emulator in Android Studio, then check it with adb. Metro and the emulator both need connectivity to their intended endpoints. Use an approved API origin reachable from the emulator and its corresponding Socket.IO origin. A host loopback address in the device means the device itself. Use the emulator's host mapping or approved port forwarding when the backend is on the host. Set the API URL including /api for existing Provider routes and set the socket URL to the backend origin without /api. The overrides below are local to that PowerShell process and are public client configuration. Enter origins without credentials.

~~~powershell
Set-Location 'C:\Users\Sugadev\Desktop\gigi1.0-1\gigiman'
adb devices
$providerOrigin = (Read-Host 'Approved device-reachable backend origin').TrimEnd('/')
$env:EXPO_PUBLIC_API_BASE_URL = "$providerOrigin/api"
$env:EXPO_PUBLIC_SOCKET_URL = "$providerOrigin/"
npm.cmd start -- --dev-client
~~~

Open the existing development client on the emulator and select the Metro session. If only Metro connects, check the emulator-to-backend route, the API prefix, and the separate Socket.IO origin. Restart Metro after changing the values. The backend's older local salary launcher does not serve Provider reporting. The approved backend setup must meet the reporting readiness checks on the actual isolated ephemeral replica set. See the backend's docs/salary-reporting.md and docs/salary-lifecycle-evidence.md for harness verification.

Use the approved interactive environment to check a current enrolled helper, a historical-only helper, a non-pilot provider and a team worker. Compare the three period targets and service history against the isolated fixtures. Check confirmed zero, a holiday, a rest day, incomplete target coverage, a provisional shift, pending posting, delivery review and an over-target period. Switch actors and verify that the previous actor's report is cleared. Interrupt reporting connectivity and verify that offers, booking, shifts, attendance and payment remain usable. Complete a seeded prepaid booking with each supported declaration. Verify that a timed-out or retryable request refreshes booking state, and restart the app with an uncertain attempt to verify the restored declaration. Confirm an accepted request charges no additional payment and a replay preserves the result. Check that a verified cross-day service counts once for its period. Compare regular and special replacement rate windows on a reserved shift. Verify disabled reporting and the older Provider compatibility path independently. A later posting event can require a pull-to-refresh.

The reporting surface is ready for owner verification in that isolated environment. Full S01-H verification requires the coordinated Backend and Provider versions and the approved interactive fixtures.
