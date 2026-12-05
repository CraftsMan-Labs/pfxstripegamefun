# ToBeHeroX — judging min/max checklist

**Goal:** Make the *existing* TRPG-inspired party game compelling on its own, then prove that Stripe makes a fair cross-border game night possible. **24/25 is a target hypothesis, not a predicted or guaranteed judge score.** We have not reviewed the other 50 ideas; do not claim superiority to them without seeing them.

## Positioning decision

- [ ] Lead with **“ToBeHeroX: a borderless collaborative storytelling party game with a secret saboteur.”** A host sets the premise; friends in different places create characters; every player writes an action; the host reveals an anonymous page. One player has an extra disruptive move. This describes the current product without claiming dice, AI-written stories, or illustrated pages.
- [ ] Use **“TRPG-inspired”**, not “a complete TRPG system”: there are no character stats, dice, resolution mechanics, or game master rules. The advantage is a playable, low-prep game night, not rules depth.
- [ ] State the job to be done: “Our friends live in different countries; we want to make a story together in one sitting, without buying a rulebook or letting the person who pays control the plot.” Validate this with at least one actual mixed-country group before saying it is a proven need.
- [ ] Make the unfairness *the hook*, not a hidden mechanic: **everyone gets one free action; the imposter gets a scarce secret disruption; purchased miracles are capped, visible as suggestions, and cannot override another player's turn.** Demonstrate that a player with zero credits can participate fully.
- [ ] Say “paid suggestion” rather than “buy a miracle that changes the story” unless the product actually changes outcomes. Do not present ComfyUI character sheets as illustrated story pages.

### Alternative narration to test (choose one for the pitch, not all at once)

- [ ] **Recommended — The borderless story table:** “Different countries, one story table. Everyone writes the next move; nobody can buy the ending.” Best match for cross-border, group entertainment, and fairness. Test whether strangers understand the game in 20 seconds.
- [ ] **The hidden-writer party game:** “A social-deduction game where the clues are what the room writes.” Strong originality hook; weaker Stripe/cross-border link. Test whether players actually notice and debate the disruption.
- [ ] **The low-prep TRPG night:** “Your host brings a premise; your friends bring characters; the room turns their choices into a shared manuscript.” Strong entertainment utility; avoid implying dice or AI narration. Test time from landing page to first published page.
- [ ] **The equitable game night:** “Friends in different economies can join the same game; paying for optional flourishes never buys control.” Strong cross-border/payment thesis only if regional pricing and free-player parity are demonstrated, not merely asserted.

## Score hypothesis and required proof

| Criterion | Stretch target | Evidence a judge should see |
| --- | ---: | --- |
| Depth of Stripe usage | 5/5 | Real test-mode Checkout for one Miracle, verified event fulfillment, duplicate-safe token grants, local price/currency disclosure, and failure/cancel/refund handling; explain why each Stripe feature matters. |
| Working demo | 5/5 | Two or more real devices/accounts, joined room, role secrecy, free actions, host publication, paid Miracle token and suggestion reflected live; no manual database edits or mock tokens. |
| Originality | 5/5 | A memorable round with the hidden disruptor and a fair paid suggestion, not a generic checkout attached to a generic game. Players can articulate the twist afterward. |
| Real-world applicability | 4/5 | Friends finish a session without facilitator coaching; clear purchase, Miracle-use limit and unused-token refund policy; at least one honest playtest with feedback. |
| Cross-border focus | 5/5 | Two supported countries go through the same room with distinct, accurately disclosed payment experiences; explain regional price policy, currency, and limitations. |
| **Hypothetical total** | **24/25** | **Target only; judges may weight criteria differently or disagree.** |

## Must ship before calling it a Stripe / cross-border demo

- [ ] Configure a real **Stripe test-mode** one-time Miracle Price, secret key, and reachable webhook signing secret/route. The app uses Miracle product `prod_Vkj2wAcl2Ep796`, not the separate unsold Belief product. Without credentials and a webhook, purchases are unavailable. Do not accept live money until end-to-end tests and policies are ready.
- [ ] Complete Checkout in a browser with a test payment method; show the signed `checkout.session.completed` event granting **exactly one Miracle token once** to the correct room participant. Return URL alone must never grant tokens. Re-deliver the webhook and demonstrate no second grant.
- [ ] Bind fulfillment to a purchase the server created and verify the paid **Price, amount, currency, mode, and participant/room** before granting one token. The new path implements these checks but awaits an actual Stripe delivery rehearsal. Do not trust submitted currency or metadata alone.
- [ ] Select a *supported* two-country buyer scenario and define transparent regional prices: the same one Miracle suggestion, with disclosed cost and any tax/fees before payment. **Currency conversion is not purchasing-power pricing.** Do not promise a local method or tax behavior until confirmed for the account, country, and Checkout configuration.
- [ ] Test two buyers in different supported countries in the **same room**, using Stripe-supported test methods. Capture the displayed price/currency, completed payment, verified webhook, token change, and one suggestion each. Note when actual country-specific method testing cannot be reproduced in test mode rather than faking it.
- [ ] Define and implement cancellation, delayed/failed payment, duplicate delivery, refunds, and disputes. A canceled or unpaid Checkout grants nothing; a full refund can revoke an unused token, while spent purchases and disputes need a reviewed policy. Stripe-signed test fixtures are not a substitute for a real Stripe delivery rehearsal.
- [ ] Resolve room-locked unused Miracle tokens when a host closes a room: explicit refund or transfer policy backed by implementation. Current late paid sessions require manual refunds; do not claim automatic refund safety.
- [ ] Show Miracle price and currency *before* Buy, identify the buyer's room and one-token quantity, and give distinct pending, canceled, and confirmed states on return. The verified webhook, not the redirect, remains the source of truth.
- [ ] Verify the cross-border policy's legal/operational boundaries for chosen countries (availability, taxes, consumer refund rules). Do not claim worldwide coverage based on two tests. **Do not add Connect or creator payouts unless hosts are actually paid**; a marketplace story without payouts is fiction.

## Make the party-game demonstration unforgettable

- [ ] Rehearse a **single 3–5 minute live script**: host opens a dramatic premise → two or three players join by link/QR → private roles appear → each files a free action → imposter files a subtle disruption → buyer completes test Checkout → webhook credits the right seat → buyer files a capped miracle → host publishes an anonymous page → room discusses the apparent sabotage. Keep free action visibly central throughout.
- [ ] Confirm the exact order of actions, devices, network access, webhook delivery, and character-art readiness before presenting. Character design may take minutes; do not make the core round wait on it. Keep a legitimate ready room as backup, clearly labeled as pre-created—not staged as a live purchase.
- [ ] Make one page genuinely fun to read: use a premise with a dilemma and two conflicting player actions. The current page is an anonymous list, **not a coherent generated comic or resolved outcome**. If this weakens the room reaction, add a lightweight host-guided resolution/ending rule and prove it in a playtest rather than claiming AI narration.
- [ ] Observe at least three outsiders completing a round without explanation; record time-to-first-page, confusion about miracles, whether the imposter twist lands, and whether anyone would play again. Revise the pitch/game rules from that evidence. One successful API/script rehearsal does not prove a party game is fun.
- [ ] Prepare a judge-facing one-page explanation: **problem → unusual mechanic → free-player fairness → why cross-border payments matter → what Stripe actually does → live demo → limits.** Include a short architecture view only if asked; do not lead with infrastructure.

## Explicit non-claims / scope guardrails

- [ ] Do not say **“AI-generated comic,” “full TRPG engine,” “global payments,” “instant regional affordability,” or “refund-safe”** until each is demonstrated. The current published pages are player-written text, and the new Miracle payment path remains unconfigured locally.
- [ ] Do not spend judging time adding subscriptions, Connect, dashboards, or a paid Belief product just to list integrations. One reliable purchase → verified Miracle token → cross-border fairness story beats a broad untested API inventory.
- [ ] Re-score after the actual two-country rehearsal and outsider playtests. If they do not work, present the honest narrower party-game prototype rather than claiming 24/25 readiness.
