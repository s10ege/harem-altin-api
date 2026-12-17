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
How the service obtained a **Quote**, for example the Anlık relay or another republisher of Harem's prices.
_Avoid_: Feed, upstream, provider

**Stale**:
A **Quote** older than the service's freshness limit.
_Avoid_: Old, expired, outdated

**Fallback**:
Serving **Quotes** from a backup **Source** while the primary **Source** is quiet or failing.
_Avoid_: Failover, backup mode
