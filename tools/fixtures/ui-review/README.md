# Review the extension pages

From the repository root, run `node node_modules/vite/bin/vite.js tools/fixtures/ui-review --config tools/fixtures/ui-review/vite.config.ts`.
Open `http://localhost:5173/?view=popup`, `?view=settings`, `?view=onboarding`, or `?view=picker`.

This fixture mounts production components, styles, localization, and picker models over synthetic data. It does not connect to YouTube or extension storage and does not ship in the extension.
The fixture supplies `crypto.randomUUID` from `getRandomValues` when an HTTP preview proxy lacks the secure-context method; production extension pages use the browser's own method.

- Popup and settings scenarios: `ready` (default), `fresh`, `held`, `private`, `signed-out`, `paused`, and `error` (feature switches refuse the write).
- `long-list` supplies 12 playlists for the auto-add search. `choice-refusal` supplies the same list and refuses auto-add choices with `sync-full`; both work in the popup's expanded Auto-add row and in Settings.
- `theme=light|dark` and `site=www|music` set the initial theme and active site.
- Onboarding uses the scenarios from `ui-foundation`; picker uses those from `picker-ui`.
- Settings sections use their production hashes, such as `?view=settings#appearance`.

Feature switches, themes, percentage changes, Pause, and skipping the current video update synthetic state. Other option writes return an unconfirmed refusal. Unsupported writes throw a fixture error. External links record their destination in `document.documentElement.dataset.lastOpenedUrl`. Onboarding and picker actions use their existing synthetic owners. These simulations support visual and interaction review; the production behavioral tests verify real operation outcomes.
Each view loads its production stylesheet separately, preserving the production CSS cascade.

`?view=onboarding-host` uses production `OnboardingPage`, `startFirstRun`, the backend owner, and `PickerHost`. Select Auto-add and Quick-save, continue, agree, then use each Finish-step Choose button. Unlike the basic onboarding fixture, this opens the real lazy-mounted modal and saves choices through production picker adapters. Destination and auto-add writes update synthetic records; `scenario=choice-refusal` returns sync-full instead. This proves the host and its wiring, not authenticated YouTube writes.

The same view shows the upgrade note with `scenario=note` (a kept setup with its percentage and key), `note-question` (the 50 % question, a 1.x shortcut with no key, and no site access) or `note-never` (1.4.5 never got access, and a Ctrl key that never fired). `note-recovery` adds an earlier version's choices waiting for review, `note-claimed` writes a claim result shortly after Agree, and `note-other-account` keeps a 1.x setup that the signed-in account doesn't own. `scenario=held-agreement` shows the review after a withdrawal, with two paused changes.
