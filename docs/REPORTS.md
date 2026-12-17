# Hazard and police reports (Phase 3D, local-first)

The owner chose to keep reports **on this phone only** until a shared backend is approved.

- Engine: `js/reports.js`. It handles types, per-type expiry, dedupe within 150 m (a repeat report counts as a confirmation), one report per 10 s, "Still there" (extends the expiry) and "Not there" (removes your own report at once, others after 2 votes). `reportsAhead()` finds reports on the route ahead.
- UI: the triangle button opens the report types. A report is placed at your GPS position, or at the map center when there's no GPS. Tapping a map pin opens Still there / Not there. While driving there is one heads-up per report within 800 m ahead, shown on screen and as a short voice line. Everything is labelled unverified.
- Storage: localStorage `roadlog.reports.v1`. It is re-read on each use, so a shared backend can replace it later without changing callers.
- Before sharing reports between drivers: choose a backend (owner approval), and add moderation, rate limits per user and privacy rules (never publish who reported). Check App Store rules for police reporting before the iPhone version.
