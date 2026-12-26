# Calendar leave periods

`leave-periods.mjs` derives continuous display periods from half-day records or legacy date ranges. It never writes requests, approvals or balances. Adjacent compatible absences can cross a weekend; a missing working half-day, different status/type/person or intervening absence keeps periods separate. The existing paid-leave Saturday convention is retained.

`leaveDays` is the single source for deducted days (counters, monthly recap, CSV, calendar, dashboard). Public holidays are not deducted. Exception, paid leave only: a Thursday off (at least its afternoon) before a Friday holiday also deducts that Friday and the Saturday (one day requested, three deducted). A Friday afternoon (alone or with the morning) also deducts the Saturday, even when that Saturday is a holiday; a Friday morning alone does not. Rows added by these rules carry `source`, the recorded day that causes them; nothing is stored.

The portal calendar clips these periods at week and month boundaries, just like trips. Clicking a period shows its recorded days and opens the existing day management dialog.

The main calendar/list, balance management and trip/leave forms now live in `platform/client/agenda*.tsx` with explicit TypeScript contracts. Build with `node platform/build.mjs`. The adapters in `index.html` retain the existing persistence, session, version checks, notifications, custom catalog selections and leave calculations. The period/day detail dialogs and catalog controller remain in the legacy service layer for the next migration. Responsive auto-selection follows the viewport until the user chooses month or list explicitly. No new polling or backend dependency is added.

`PORTAL_QA=<private directory> node platform/agenda-browser-test.mjs` tests seven viewport sizes (320–2560 px), the keyboard drawer, trip CRUD and version conflicts, custom projects, leave half-days and approval, CSV, employee scopes and late module loading after logout. All records and API responses are local fixtures; external requests and real notifications are blocked.

Build the embedded browser helper with `node agenda/install.mjs`. It needs `esbuild`; `MARCHES_BUILD_PACKAGE` can point to a package.json whose node_modules contains it. Run this after changes to the helper. Run `node marches/install.mjs` after changes to the market UI. Both installers must be idempotent and retain the shared billing navigation.

Run `node --test agenda/leave-periods.test.mjs` for the grouping rules. For the full navigation/calendar/Smartsheet UI regression, set `PORTAL_QA` to a private screenshot output directory and run `node agenda/browser-test.mjs`; `PLAYWRIGHT_PACKAGE` may point to the Playwright package.json. It uses Edge and an ephemeral loopback server with synthetic data and blocked external requests. Its fixture boot is injected only into the local response, never into published files.
