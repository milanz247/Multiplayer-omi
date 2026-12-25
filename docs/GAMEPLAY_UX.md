# Gameplay usability

The online table and local practice page share a sorted private hand, card
preview, vibration feedback and Kapothi celebrations. No moves, ranks, team
scoring or legality are changed by the frontend.

- The display groups suits S/H/D/C and sorts ranks A/K/Q/J/10/9/8/7. Sorting
  operates on a copy, keeping stable card keys for animation.
- Press and hold a card for 450 ms to inspect its face; close the preview to
  return to play. Unplayable cards can also be inspected. A short tap plays an
  eligible card. Keyboard users can use Shift+Enter to preview playable cards
  and Enter on previewable unavailable cards.
- The online active player's ring shows remaining seconds using the server
  deadline, clock offset and configured `turn_duration_ms`. It turns amber
  at ten seconds and red at five seconds, disappears during pauses and does
  not submit a move on expiry. Practice mode has no enforced time limit.
- Turn and successful-play vibration is available in browsers implementing
  the Vibration API and can be disabled in Settings. Unsupported devices
  (including iOS Safari where vibration is unavailable) retain visual feedback.
- Only a verified 8–0 hand result triggers a Kapothi celebration. The
  opponent's sweep is displayed differently. The effect does not block the
  next online turn and respects reduced-motion preferences.
