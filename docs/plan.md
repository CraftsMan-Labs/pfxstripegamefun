# Delivery plan

1. **Collaborative room:** Host sets character count and base plot; players join with characters. A secret imposter is assigned when the room fills. Each page collects one free action per player, optional bounded paid miracle, and one imposter disruption per ten pages. The host publishes an anonymous ledger; each character retains a private diary. This is the current local prototype. It does **not** generate story prose.
2. **Payments:** Wire one Stripe Price for a 10-credit pack and a reachable signature-verified webhook. Test paid Checkout, duplicate webhook delivery, canceled Checkout, and refunds before inviting payments. Tailscale-only local URLs cannot receive Stripe callbacks.
3. **Story narration:** Only after the room loop and purchases are tested, derive authored prose from the saved base plot, published actions and character diaries. Preserve past pages and do not let miracles guarantee outcomes. The user-specified Qwen4 Flash endpoint can be evaluated later; it is not called now.
4. **Art:** Keep ComfyUI character sheets as offline reference material. Only after page narration and visual identity are reliable, review and bind immutable images to a published page.

The backend owns admission, phases, balances, the anonymous ledger and private role. Neither the model nor a browser may assign the imposter, spend credits, or rewrite history. See [architecture.md](architecture.md) and [task.md](task.md).
