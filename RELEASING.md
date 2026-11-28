# Releasing RPS 10

## Every release
1. `npm run release:check`: server tests, type checks, the build, and a publish to the local test server.
   If the local publish stops with "this will BREAK existing clients", the server change is breaking: see below.
2. `npm run backup`: saves the live database as JSON in `../backups/<date-time>/` (not in git).
3. Bump `const VERSION` in `src/main.ts` and `public/version.json`.
4. `npm run publish:cloud` (if the server changed). It refuses breaking changes on its own.
5. Commit and `git push origin main` (GitHub Pages is live about a minute later).

## Server changes that don't disconnect players
Once players are on the game, every server update must be additive:
- add new tables, new columns at the end with `.default(...)`, new reducers and new views;
- never change the fields of a view row or remove a view in the same update the game starts using its replacement.
  Add the new view first (like `my_match` in 2.6.9), ship the game that reads it, and remove the old one in a later update.

`npm run publish:cloud:breaking` allows a breaking update. It disconnects everyone (the game reloads itself),
so use it only before launch or with a planned maintenance notice. Never pass plain `-y` to a publish: it also
skips the "this will delete ALL data" question.

## If one player stops receiving updates after a server update
On 2026-11-28 the live server kept sending one account an empty `my_game` after a breaking update, while the view
worked for everyone else. The fix was a fresh copy of the view under a new name. The game's automatic bug reports
("[auto] stale screen ... has match data no") point to this.
