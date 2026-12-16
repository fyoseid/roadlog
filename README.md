# Roadlog

A driving navigation web app that remembers your trips. Search a place and you see the route estimate next to your own history there: last time, average, fastest, visits and speeds.

Live: https://fyoseid.github.io/roadlog/

- Open it on your phone and allow location. Try **Demo drive** to test it without driving (demo trips are kept apart from real ones).
- Trips are stored only in this browser. Top speed is a record, not a target: drive within the limit.
- Code layout, data model and production map options: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Calculation tests: `npm test`.


### Navigation and map data
- Save or rename a destination using the bookmark, save your current location from Saved, or long-press the map to drop a pin (when GPS is available). Saved places stay in this browser.
- Drag the sheet's handle up or down to expand or collapse it. The compass shows geographic north and GPS travel direction, not the phone's physical orientation.
- Search and reverse geocoding use public services; addresses can be incomplete.
- Routes and reroutes compare up to three practical alternatives returned by OSRM. Estimates do not include live traffic, and not every possible path is returned.
- During real navigation, a separate OpenStreetMap/Overpass request retrieves nearby mapped speed limits and stop/traffic-light locations. Unavailable, ambiguous, conditional or stale speed limits are left blank. The app does not know the live state of traffic signals. Always follow posted signs and actual road conditions. Nearby GPS coordinates are sent to these public mapping services; no new account or paid API is required.
- This is a web navigation prototype: GPS, provider availability, browser background behavior and map coverage vary. Test using a passenger or while parked, not while operating the vehicle.
