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
