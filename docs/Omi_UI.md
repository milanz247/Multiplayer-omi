# OMI table, cards and sound

OMI uses a compact game menu, a four-seat waiting room and a table with the local hand nearest the player. Seats, public card counts, legal cards, turn deadlines, scores and rematch votes come from the existing server. Presentation effects are scoped by game ID and keyed by server event ID. Current snapshots render immediately. A new play can supersede the visual residue of a completed trick.

## Artwork

Omi uses 32 faces. President uses all 52. The [shared deck](../frontend/src/assets/classic/SOURCE.md) includes two traditional backs. Vite rasterizes court SVGs during production builds. Keep the source SVGs and their license together.

## Sound effects

The [audio folder](../frontend/audio) contains local effects. The sound manager maps additional cues to existing clips, and skips missing files. It starts after a user gesture and respects mute and volume settings.

## Visual audit

Use Chromium and a local frontend. The deterministic suite intercepts browser traffic for presentation only. It captures screenshots as Playwright test output and checks eight matched viewports, all four seats, card art loading, card bounds, legal controls, sound preferences, and table overflow.

```sh
# From the repository root
npm --prefix frontend ci
cd frontend
npx playwright install chromium
npm run dev
```

In a second terminal, from the repository root:

```sh
OMI_E2E_URL=http://127.0.0.1:5173 npm --prefix frontend run test:visual
```

For a real match, start the integrated server against an authorized disposable MySQL database and run:

```sh
OMI_E2E_URL=http://127.0.0.1:8080 OMI_E2E_DISPOSABLE=1 npm --prefix frontend run test:e2e -- game.spec.ts
```

Verify touch input, card readability and safe areas on Android Chrome, Safari, and their installed app modes with a real device. Screenshots from running tests are saved under `frontend/test-results`.
