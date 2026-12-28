# Harem Altın API

A self-hosted service that serves Harem Altın's live gold and currency prices to apps such as KuyumApp.

## Language

**Quote**:
The buy and sell price of one **Instrument** at one moment.
_Avoid_: Price row, rate, tick

**Instrument**:
One priced thing, such as gram gold, quarter gold or USD, identified by its symbol.
_Avoid_: Product, item, code

**Origin**:
Who set a **Quote**'s price; for this service always Harem Altın.
_Avoid_: Provider, upstream

**Source**:
How the service obtained a **Quote**, primarily Doviz's Harem pages, with the Anlık relay as a verified backup.
_Avoid_: Feed, upstream, provider

**Stale**:
A **Quote** older than the service's five-minute freshness limit, or with no known provider time.
_Avoid_: Old, expired, outdated

**Fallback**:
Serving at least one verified Anlık **Quote** while Doviz is unavailable for that **Instrument**. Buy and sell must agree with Doviz within 0.5% in a fresh comparison; proof lasts at most 30 minutes.
_Avoid_: Failover, backup mode

**Calculated Quote**:
HAS derived from the served GRAM **Quote**, with its **Source** and provider time. Buy is divided by 0.995 and sell by 1.004, rounded half up to the kuruş before applying HAS's own multiplier. Marked `calculated: true`. ATA5 and ATA5_ESKI are not calculated or served.

**Second Opinion**:
The timed GRAM buy and sell prices read independently from canlialtinfiyatlari.com's public front page every five minutes while alerting is enabled. Used only for alerts and evidence of market stillness, never as a served **Quote** or a **Fallback**.

**Deviation**:
Either GRAM price in the **Second Opinion** differs from Doviz by more than 0.5% of Doviz's corresponding price, before multipliers, using exact decimals. Readings must be within five minutes of each other. A separate ten-minute delay shares the alert issue with **Stale** and **Fallback** reasons.

**Market Stillness**:
At least two successful **Second Opinion** readings, the latest after the last dated Doviz GRAM **Quote**, with no observed second-opinion movement after that quote. Suppresses only the **Stale** alert reason, never price freshness flags. Movement starts a new Stale alert delay; unreadable or expired evidence restores normal alert rules. This is observed evidence, not a market calendar.
