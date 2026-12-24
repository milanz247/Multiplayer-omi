# Rules version omi-1

This implementation follows the Sri Lankan partnership rules documented by Pagat. Play and dealing move counterclockwise, with the seat to the dealer’s right denoted by `(dealer + 1) % 4`. The first dealer is chosen uniformly, then the dealer advances by one seat per hand. [Pagat’s Omi rules](https://www.pagat.com/whist/omi.html)

Seats 0 and 2 form team 0, seats 1 and 3 form team 1. The 32 cards use suits `S H D C` and descending ranks `A K Q J 10 9 8 7`. Cards use the concatenated rank and suit, such as `10S`. A cryptographically random Fisher–Yates shuffle supplies the digital deck. The shuffle makes a separate physical cutting step unnecessary.

Each deal proceeds in four-card batches starting to the dealer’s right. In the first batch each player receives four cards. The first recipient selects any suit as trump before the second four-card batch, then leads the first trick. Players follow the led suit whenever possible. A player who is void can discard or trump. The highest trump wins when present. Otherwise, the highest card of the led suit wins. The winner leads the next trick.

| Result after eight tricks | Tokens |
| --- | --- |
| Trump partnership wins 5–7 | 1 |
| Other partnership wins 5–7 | 2 |
| Either partnership takes all eight (Kapothi) | 3 |
| 4–4 | No immediate tokens |

The next outright hand winner gets the accumulated carry in addition to the base award. The default `accumulate` rule adds one per tied hand, including consecutive ties. The alternative `single` caps the carried bonus at one. The first team to reach or pass the configured target of 5 or 10 wins. Kapothi requires no declaration in this variant.

Cards are never played automatically. At the deadline, a turn pauses and the current player may resume within the grace period. A disconnect reserves every seat for its grace period. If the disconnected player is required to act, play pauses. Expiry abandons the match and preserves the recorded score and public history. Players may explicitly leave to abandon a match immediately.
