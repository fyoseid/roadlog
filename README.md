# Roadlog

A driving navigation web app that remembers your trips. Search a place and you see the route estimate next to your own history there: last time, average, fastest, visits and speeds.

Live: https://fyoseid.github.io/roadlog/

- Open it on your phone and allow location. Try **Demo drive** to test it without driving (demo trips are kept apart from real ones).
- Trips are stored only in this browser. Top speed is a record, not a target: drive within the limit.
- Code layout, data model and production map options: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Calculation tests: `npm test`.
