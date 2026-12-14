# Portrait Queue

Queue + countdown timer for live portraits at markets and events. Installable on a phone's home screen, works with no signal, and syncs between phones through Firebase.

- `src/` is the source. `docs/` is the built site that GitHub Pages serves.
- Rebuild after changing `src/`: `npm install && ./build.sh`
- Firebase settings live in `docs/config.js` (not secret; access is controlled by the Firestore rules in `firestore.rules`).
