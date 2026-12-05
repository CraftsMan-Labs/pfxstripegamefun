# Plot Tax checklist

- [x] Host configures the base plot and number of characters (2–14); each participant joins with one character.
- [x] Assign exactly one private imposter when the final character joins; reveal each player's own role immediately in the lobby, never to the host/public state.
- [x] Queue a distinct ComfyUI design sheet for each player when all seats fill, show the result to its owner, and keep generation separate from story prose.
- [x] Accept one free ordinary action per character per page; publish only after all have acted, with identities and submission order removed.
- [x] Allow the imposter one additional free anonymous disruption per ten pages; persist each character's own private diary.
- [x] Keep published pages immutable and continue the page counter; no tale generation yet.
- [x] Implement 2-credit miracles, max 4 credits spent per character per ten pages, with no automatic vote or outcome control.
- [x] Integrate fixed-pack Stripe Checkout creation and signature-verified, once-only paid webhook fulfillment; reject purchases when not configured.
- [ ] Configure an actual Stripe Price, webhook secret and reachable HTTPS route; run a real paid/canceled/refunded Checkout rehearsal before accepting payments. Tailscale-only Serve cannot receive Stripe webhooks.
- [ ] Rehearse a multi-device room across ten pages with disconnected/reconnecting participants and review anonymity of player-authored text.
- [ ] Later: generate narrative prose from the published action track and private continuity rules, then evaluate reviewed ComfyUI art for those pages. Neither narration nor page illustration is active now.
