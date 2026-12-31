# Progress

## Done
- **Milestone 1:** project setup, database migrations, accounts, sessions, roles, audit log, clinic settings, Docker Compose with two API instances.
- **Milestone 2:** doctors, weekly hours, breaks, slot calculation, booking, rescheduling and cancelling, with a 100-request concurrency test.
- **Milestone 3:** queue rules, check-in, walk-ins, emergencies, reordering, no-shows, live updates across instances, reception and doctor screens, patient ticket, demo data, browser tests.
- **Milestone 4:** wait-time engine with measured error, wait ranges, in-app notifications, maintenance job.
- **Milestone 5:** chatbot with typo tolerance, dates and times, confirmed changes, clinic questions and emergency warnings.
- **Milestone 6:** admin overview (waits, no-shows, peak hours) and live waiting-room display with check-in code.
- **Milestone 7:** accessibility checks on every page, whole-API permission test, load test, production configuration, CI workflow, documentation.
- **After manual testing:** fixed 11 reported issues, plus double-click walk-ins and phone layout problems found while checking them.
- **Backend review:** 30 findings, 28 fixed. Realistic-volume benchmark and a test that breaks servers under load. See [BACKEND_REVIEW.md](BACKEND_REVIEW.md).
- **UI redesign:** one design system based on the queue drawn as a line, applied to every screen, with keyboard shortcuts and patient search at reception.
- **Public on GitHub:** CI passes there. It runs lint, type checks, the build, every unit and integration test, a dependency audit and the browser tests.

## Next
Ideas, not commitments: SMS or WhatsApp alerts, support for several clinics, a pilot with real consultation times.

## Known issues
- Browser tests need at least an hour left in the clinic's day (India time), because they book visits for today.
