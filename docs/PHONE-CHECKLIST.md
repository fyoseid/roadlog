# RoadLog phone acceptance checklist (Phase 2.1)

Record date, iPhone model, iOS/browser, build identifier (open the search menu; the version appears beneath it), and results. Mark pass/fail/not tested, with a brief reproduction or recording for failures. Test only while parked or as a passenger. Do not deliberately make unsafe maneuvers, enter a garage to force signal loss, or use the phone while operating a vehicle.

## Parked / demo (about 10 minutes)
1. Open https://fyoseid.github.io/roadlog/ in Safari; refresh. Record the build; check map renders, pans, and zooms.
2. Tap Where to?, then outside the menu. Reopen it, tap Done, and verify it closes with no keyboard or late result reopening it.
3. Search for a known full street address, then a business. Verify address or clearly labeled unavailable status; no invented house numbers.
4. Select a destination, save and name it, reopen Saved, rename it, refresh, and confirm the name and location persisted. Remove the test saved place if desired.
5. Choose a nearby destination; start Demo drive, change demo speed, observe the next turn, ETA and arrival. Verify demo history is separate from real history.
6. Open/close results, preview and trips sheets; drag a handle, scroll to content, and ensure you can always recover the map.
7. Test location permission denied: search from map center, choose a route, start a demo. Do not claim real navigation in this state.

## Passenger / normal short drive (when convenient)
8. Set destination before driving; passenger observes GPS/turn timing, mapped speed/traffic-sign landmarks, and actual posted signs. Missing data is acceptable; invented or false certainty is not.
9. Observe ordinary GPS loss/recovery and an ordinary route deviation if encountered; do not intentionally drive unsafely. Verify guidance pauses and a reroute does not replace a recovered route.
10. Confirm arrival and one real trip record. Note any effect from locking the screen or switching apps; web navigation is not guaranteed in background or with the screen locked.

Release verification: confirm the approved source SHA from build.json, stamp using `node scripts/stamp-release.mjs FULL_APPROVED_SHA` in the release tree before publishing, and verify the visible build matches. If the SHA is missing, the static UI build ID is not a substitute for confirming deployment.

## Phase 3B — Custom route templates (draft, requires multi-stop engine)
While parked, select a destination, add two map stops, reorder them, and save a named custom route. Close the preview, reopen Saved, select the named route and verify the ordered markers and fresh route estimate. Reload the page and repeat. Edit the template name and stops, then save; verify the original row is updated. Remove the route and verify saved places and trip history remain unchanged. If routing is unavailable, the saved template should remain accessible and offer a retry, never silently drop its stops.

Templates are browser-local (maximum 50), store the named destination, up to eight ordered stops and any available avoid preferences, and recalculate from the current GPS or selected planning start. They do not store a fixed origin, exact road geometry, live traffic, or trip records. Test on real Safari before release; the draft capability is hidden until the multi-stop engine is present.

With the avoidance engine enabled, choose a general default, then save a named route with different avoid preferences. Reopen it and confirm those preferences and stops are restored together. Editing a saved route must not change the general default. Without Mapbox traffic, check that the preview warns when avoidance cannot be applied.
