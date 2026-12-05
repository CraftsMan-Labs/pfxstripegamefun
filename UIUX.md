# ToBeHeroX: Product, UI and UX Plan

**Status:** Entry, player and host layout changes from this plan are implemented. Published room pages now queue four-panel comic art for host and players while retaining readable anonymous text. Room-bound Miracle token Checkout is integrated for test mode but awaits actual Stripe configuration and a real payment/webhook rehearsal. Belief/powers, spectator voting and other paid offerings remain planning only; no redesign should imply they already work.

**Naming risk:** ToBeHeroX closely matches the title of an existing anime. Obtain appropriate permission or choose a distinct name before public release. Take inspiration from the themes and energy, not the anime's characters, logos, names, artwork or exact visual assets.

## Vision

A collaborative story game where characters grow through what others believe about them, while anonymous actions and a hidden imposter make the truth uncertain.

> A story where everyone can shape a hero, but nobody knows who is shaping the story.

The proposed direction builds on the existing game instead of replacing it with a combat game. Collaborative storytelling remains central. Belief, powers and bounded interventions add consequences and tension to that loop.

### Inspiration

*To Be Hero X* connects heroism and power with public belief. The existing game already has relevant ingredients: public character descriptions, anonymous actions, a secret imposter, optional paid suggestions and generated character reference art. The missing link is a system where belief can change what a character can become.

Reference: [official anime site](https://tbhx.net/en/).

## What exists today

The current application is a private, account-based story room:
- Accounts use simple username/password sign-up and sign-in. Registration signs the player in; signing into the same account on another device restores access to its room role. There is no password-reset or account-recovery flow.
- A host creates a room, writes the base plot, selects an art style and sets 2–14 character seats. Players use their own accounts to join with a character.
- When the last seat fills, one player is privately assigned as the imposter. The host cannot see who it is.
- Each page collects one free action from every character. The host publishes a shuffled set without author names or imposter flags, then can open the next page. Published writing is immutable; each page also queues a four-panel illustration using the published actions, plot, cast and room style. Art generation never blocks reading or advancing.
- The imposter can submit one extra free disruption per ten-page block. A disruption is a suggestion, not guaranteed canon.
- Players can submit at most two paid Miracle suggestions per character per ten-page block and one per page. A Miracle token funds one labeled suggestion, not a guaranteed outcome.
- Miracle tokens start at zero. A configured test-mode Stripe Checkout sells one token per purchase; a verified paid webhook grants it once. Belief is independent and not currently sold.
- Cast descriptions are shared. Each player's action diary, role and generated character reference sheet are private to that player. The host chooses graphic-novel, manga or manhwa style for the room's character designs and published comic art; private sheets generate when the cast fills, and public page art starts when each page is published.
- Manual experimental comic-page drafts remain separate: an operator can supply the style from an authenticated room snapshot, four authored scenes and nine uploaded reference filenames to `scripts/build-page-request.mjs`. That script is not called by the room app and its drafts are not canonical published art.
- The app records and publishes player-written material and generates accompanying comic art, not story prose, belief or power levels, or spectator voting. Anonymous publication removes identity metadata, but players can identify themselves in their writing or be inferred from context.

See [README.md](README.md), [docs/architecture.md](docs/architecture.md) and [character art and manual page workflow](docs/characters-and-comfyui.md) for implemented behavior and technical invariants.

### Comic-style presentation boundary

Keep the three existing room choices legible at creation: graphic novel (ink and muted color), manga (monochrome and screentone) and manhwa (color webtoon). Show the chosen style in host and player views; preserve it across sign-in and room reload. Do not imply the style can be switched per page or that generated character sheets are public.

Published text remains the source of truth. Qwen4 storyboards each published page in four panels and ComfyUI renders it asynchronously; host and player history both display queued, generating, ready or error states, then the ready PNG via the authenticated app-origin `/api/rooms/:code/comic?page=N` route. Art failure leaves the writing available. Generated private character sheets are never shown as public page art; standalone manual drafts must be identified as separate experiments. Review style consistency and character continuity with actual outputs before editorial claims.

## Proposed experience

### Story and belief loop

1. The host sets the premise and invites players. Each player creates a character and proposes a starting ability.
2. Players submit their free anonymous actions; the host publishes the page as in the current game.
3. Players express belief in **specific public claims or abilities** associated with characters, rather than voting for an anonymous action or simply ranking favorite people.
4. Belief can unlock new ways for characters to use their abilities in later pages. Any additional action remains a suggestion unless the room's rules explicitly decide otherwise.
5. The imposter can try to influence the story and, if the eventual rules allow it, steer belief without revealing their role.

**Illustrative example, not a committed rule:** A character claims she can hear lies. If the room believes that claim, she unlocks *Echo*: once per three pages she can submit an extra anonymous suggestion about a possible contradiction. The host and players decide what, if anything, becomes part of the story.

Public claims need stable character attribution, while page actions remain author-anonymous. Mockups and any future API must keep those identities separate; in small rooms, timing and writing can still reveal who participated.

### Belief mechanics to explore

- **Belief in claims:** Support a specific claim such as “this character can bend light,” rather than a generic popularity score. This is the recommended starting direction.
- **Conflicting beliefs:** Different groups believe a character is heroic or dangerous; either belief could shape different abilities.
- **Power and pressure:** Increased belief can bring expectations, scrutiny or a weakness as well as power.
- **Baseline progression:** Every character gets a way to grow through participation, even if other players do not vote for them. This means power progression, not free purchase credits.
- **Host-driven world belief:** The host introduces public reactions as story events, especially useful for small rooms.
- **Disbelief as instability:** A power becomes unpredictable instead of simply disappearing when belief falls.

These are alternatives or hypotheses, not approved rules. Avoid a popularity contest where players with more friends consistently dominate. Do not punish someone by removing their ability to participate.

**Audience is undecided:** Start design exploration with room players as the proposed audience. External spectators, if later desired, would require separate decisions about privacy, moderation, voting and abuse prevention.

## Monetization direction

The idea includes multiple optional microtransactions, with restrictions. Favor expression and bounded story suggestions over paid competitive advantage. Prices, availability and exact caps are not decided.

| Idea | Possible purchase | Status |
| --- | --- | --- |
| Character art variants | Alternative portraits, costumes or treatments | Proposed |
| Power effects | Cosmetic presentation for abilities | Proposed |
| Hero identity packs | Titles, emblems and profile frames | Proposed |
| Story presentation | Page themes, layouts and cover art | Proposed |
| Illustrated recap | Artwork or a formatted recap of completed pages | Proposed |
| World-event suggestion | A labeled extra event for the host to consider | Proposed |
| Miracle | A limited, labeled story suggestion | Existing; current rules above |

### Recommended safeguards

- Keep the ordinary action free and equally visible. Do not sell votes, belief, guaranteed story outcomes or control over another player's character.
- Make paid story interventions optional for the room, bounded per player and clearly described before purchase and use. A paid suggestion does not automatically become canon.
- Show the real-money price and credit cost, what is being purchased, applicable limits and that suggestions may not be adopted. Preserve the existing verified-payment boundary; a return from Checkout alone must not grant credits.
- Avoid manipulative timers, hidden odds and pressure to pay. Consider age and payment protections before opening the game to minors.
- If a new paid intervention is publicly labeled, show its nature without exposing the purchaser. In small rooms, even metadata or timing can reveal identities; do not promise absolute anonymity. Existing published miracles are already labeled.
- Keep imposter identity, private diaries and character reference sheets private. A redesign or new economy must not leak them through public counts, purchase indicators or notifications.

## Visual direction

**Working concept: a living story dossier.** Blend theatrical editorial presentation with the energy of anime hero culture. The interface should feel like a story and character dossier, while controls remain readable and familiar during repeated play.

- Use bold editorial typography and graphic panel composition for the entry experience, hero identities and story pages. Use a clear, legible type treatment for forms and controls.
- Reserve expressive typography and panel treatments for entry, character dossiers and published pages. Keep the active writing screen quieter: readable story context, a prominent free-action editor and one clear primary submission control.
- Build a distinctive original visual identity, informed by the room's existing graphic-novel, manga and manhwa choices. Existing character art can support the experience where privacy permits.
- Present evolving characters as hero dossiers. If belief is added, distinguish public reputation from private role and clearly explain the effect of each belief.
- Treat published story history as an episodic manuscript rather than another generic card. Distinguish actual published text from proposed powers or example content.
- Use motion for meaningful state changes and power moments, not constant decoration. Respect reduced-motion preferences.
- Label standalone manual comic drafts as experiments distinct from the live room’s generated published illustrations. Keep generated character sheets private even if they are visually compelling.
- Establish a cohesive palette, spacing scale, typography, component states and responsive rules before implementation. Avoid repetitive equal-weight cards and decorative effects that obscure play.

### Interface implementation

The entry screen now leads with Host a story / Join a story choices, then reveals existing sign-up or sign-in and the selected form. Room-code links open the join path. Player view leads with current-page status and a free action, then separates optional suggestions, shared published history with four-panel art/status, and private role/reference art/diary. Host view prioritizes invite details in the lobby, publication progress during play and room closure separately. Visual direction uses an original inked case-file opening spread, bold chapter lettering, halftone and angled print motifs, and paper treatment for published text and images; active writing remains quiet. No anime characters, artwork or logos are reused.

The in-app mark uses the submitted `logo_assets/8.png` concept, optimized as `public/assets/brand-mark.png` with a matching favicon. This is a speech-panel/action-stroke motif, not a licensed anime symbol; keep the original submission intact for provenance and replace the mark if future recognition testing finds the slash reads as “no chat.”

## Screen plans

### Entry and onboarding

- Lead with clear **Host a story** and **Join a story** paths. Offer existing sign-up and sign-in when needed instead of presenting every form at once. Do not imply password reset or account recovery exists.
- Keep room code and QR-based entry easy to find. Signing into the same account on another device restores access to that account's room role; keep recent-room shortcuts where supported.
- Explain the existing loop briefly: host sets premise, players create characters, everyone submits anonymous actions.
- Preserve art-style selection, field validation, account behavior and existing routes during redesign.
- Explain art-style choices as the direction for private character sheets and generated comic pages, without promising immediate or infallible illustration.
- Make privacy and anonymity limitations understandable before players join.

### Player experience

- Make the current page, phase and next available action immediately visible. Prioritize the free action.
- Present miracle and private disruption as secondary actions, with cost, eligibility, limits and non-guaranteed outcome clear before submission.
- Distinguish public character information from private role, diary and reference art. Never expose the imposter role to other players or the host.
- Make story history readable, with cast and premise available without competing with the current task.
- Design waiting, submitted, reconnecting, offline, art queued/generating/ready/failed, empty and error states. Preserve typed input when an action fails. Show clear status when a seat remains unfilled or a player has not submitted; do not imply automatic skipping or replacement rules exist.
- If belief is added, show exactly what is being believed, what effect follows, and whether a character or action remains anonymous.

### Host console

- Organize controls around the room lifecycle: invite, start, collect, publish, advance and close.
- Make room code, QR code and copyable link prominent during seating, then subordinate them during play.
- Show seat and submission progress without identifying anonymous actions or revealing private roles.
- Separate destructive room closure from routine page controls.
- Design for a host who disconnects before publication: explain that the page is waiting for the host, without promising automatic publication or host transfer.
- If belief or paid events are introduced, show room rules and intervention status without leaking private information.

## Delivery plan

1. **Shape and validate:** Agree on target audience, privacy boundaries, monetization policy and original visual direction. Audit the current UI with OpenDesign's `redesign-skill`; wireframe the phone join → character → action flow with `wireframe-mobile-flow`. Produce desktop and mobile mockups for entry, player and host views, including unfilled seats, missing submissions and a disconnected host; approve them before implementation. Check keyboard paths, focus, contrast, reduced motion, touch targets and phone layout in each phase, not only at the end.
2. **Improve entry:** Simplify existing sign-up, sign-in, hosting and joining while retaining account, room and art-style behavior. Do not add or advertise password recovery without designing and implementing it.
3. **Improve player view:** Prioritize writing and reading; clarify private information, miracles, disruptions and all connection and generation states. Keep the active writing surface calmer than the entry and story presentation. Verify drafts survive submission errors. Show the selected room style and private character-sheet status without presenting it as a generated story page.
4. **Improve host view:** Reorganize around lifecycle and invitations; preserve publication and privacy invariants. Explain stalled states without introducing unsupported skip, replacement or host-transfer behavior.
5. **Explore belief and powers:** Run the paper experiment below before committing to UI or backend rules. Then specify claim attribution, thresholds, vote eligibility, timing, tie handling, small-room behavior, privacy and server-side state transitions before implementation.
6. **Evaluate purchases:** Select optional offerings and explicit spending restrictions after playtesting. Design real payment and fulfillment flows; do not introduce simulated purchases as real functionality.
7. **Polish and verify:** Recheck desktop and phone layouts, keyboard navigation, screen readers, focus, contrast, reduced motion, touch targets, long content, failures and reconnection. Exercise the real host/player journey and payment boundaries before release. If presenting experimental comic-page drafts, label them as manual and verify all four panels match the selected room style.

Keep the existing vanilla HTML, CSS and JavaScript unless a separately justified change is approved. The belief system and additional purchases would require backend and data-contract changes; a visual redesign alone cannot implement them.
Implemented UI scope covers entry and room controls plus the published-page image/status reader. Mockups and manual playtests in step 1 and belief rules in step 5 remain future work; existing sign-up/sign-in and room APIs remain authoritative.

## Early experiment and open decisions

Before building belief or a larger economy, run a short manual session with 3–5 people over three pages. As a test rule, let each character propose one public claim and let each player support one claim per page; the host tracks choices on paper, separate from anonymous action authors. This is an experiment, not a proposed shipping rule. Record whether choices change the story, whether players engage with one another's characters, whether quieter characters feel sidelined and whether participants infer action authors in small rooms. Use the results to decide whether belief mechanics merit implementation.

Questions still open:

1. Are the audience members only players in a private room, or can outside spectators participate?
2. Who can create, support or challenge a claim, and how often? Can players support their own character?
3. How do beliefs translate to powers without exposing anonymous authors or disadvantaging small rooms?
4. Who decides whether a power suggestion affects the story, and how are disputes handled?
5. Which purchases are cosmetic versus story-affecting, and which should a host be able to disable?
6. What public naming and original visual identity can be used without implying affiliation with the anime?

## OpenDesign workflow for this project

Use resources from the local [`open-design`](../open-design/) repository selectively, not as a requirement to change the app's framework:

1. [`skills/redesign-skill`](../open-design/skills/redesign-skill/SKILL.md): audit existing entry, player and host screens; improve hierarchy without replacing working game behavior. Use [`design-templates/wireframe-mobile-flow`](../open-design/design-templates/wireframe-mobile-flow/SKILL.md) to settle the sign-in/join/write path before styling.
2. [`skills/frontend-design`](../open-design/skills/frontend-design/SKILL.md): implement one coherent living-dossier direction with real controls and responsive behavior. Use [`design-systems/warm-editorial`](../open-design/design-systems/warm-editorial/DESIGN.md) for inspiration, not as a copied brand; keep forms and the active writing task simpler than showcase surfaces.
3. [`craft/state-coverage.md`](../open-design/craft/state-coverage.md) and [`craft/form-validation.md`](../open-design/craft/form-validation.md): design loading, empty, populated, error and edge cases, plus accurate sign-up/sign-in validation and preserved inputs. [`craft/accessibility-baseline.md`](../open-design/craft/accessibility-baseline.md) and [`skills/web-design-guidelines`](../open-design/skills/web-design-guidelines/SKILL.md) guide keyboard, focus, touch, contrast and responsive review.

For a judge-facing walkthrough, demonstrate the **real** path: host selects style and invites, player signs in and joins, character sheet queues privately, players submit anonymous actions, host publishes readable story text, then both views show the illustration status and ready four-panel page when background generation completes. If showing a manually generated comic draft afterward, explicitly identify the separate script-driven experiment. Do not use catalog-only OpenDesign entries such as `ui-ux-pro-max` as if their full upstream assets were installed.
