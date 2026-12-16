import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function tickSignature(item) {
  return `${item.rawBuy}|${item.rawSell}|${item.buy}|${item.sell}|${item.providerTimestampRaw ?? ''}`;
}

export function createStore(dbPath = ':memory:') {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }

  // COLLATE NOCASE only applies to newly created tables; existing databases keep
  // a case-sensitive column, so symbols are also upper-cased on write and lookup.
  db.exec(`
    CREATE TABLE IF NOT EXISTS ticks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL COLLATE NOCASE,
      source TEXT NOT NULL,
      buy REAL NOT NULL,
      sell REAL NOT NULL,
      raw_buy REAL NOT NULL,
      raw_sell REAL NOT NULL,
      multiplier REAL NOT NULL,
      raw_json TEXT NOT NULL,
      provider_ts TEXT,
      provider_ts_ms INTEGER,
      provider_ts_raw TEXT,
      ingested_at TEXT NOT NULL,
      ingested_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ticks_symbol_ingested
      ON ticks (symbol, ingested_at_ms);
    CREATE INDEX IF NOT EXISTS idx_ticks_ingested
      ON ticks (ingested_at_ms);
  `);

  const insertStmt = db.prepare(`
    INSERT INTO ticks (
      symbol, source, buy, sell, raw_buy, raw_sell, multiplier,
      raw_json, provider_ts, provider_ts_ms, provider_ts_raw,
      ingested_at, ingested_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const lastRecorded = new Map();
  const latestRows = db.prepare(`
    SELECT t.symbol, t.raw_buy, t.raw_sell, t.buy, t.sell, t.provider_ts_raw
    FROM ticks t
    INNER JOIN (
      SELECT symbol, MAX(id) AS max_id FROM ticks GROUP BY symbol
    ) latest ON t.id = latest.max_id
  `).all();
  for (const row of latestRows) {
    lastRecorded.set(row.symbol.toUpperCase(), tickSignature({
      rawBuy: row.raw_buy,
      rawSell: row.raw_sell,
      buy: row.buy,
      sell: row.sell,
      providerTimestampRaw: row.provider_ts_raw,
    }));
  }

  function appendSnapshot(snapshot) {
    const pending = [];
    for (const item of snapshot.items) {
      const sig = tickSignature(item);
      if (lastRecorded.get(item.symbol.toUpperCase()) !== sig) {
        pending.push({ item, sig });
      }
    }
    if (pending.length === 0) return 0;

    db.exec('BEGIN');
    try {
      for (const { item } of pending) {
        insertStmt.run(
          item.symbol.toUpperCase(),
          snapshot.source,
          item.buy,
          item.sell,
          item.rawBuy,
          item.rawSell,
          item.multiplier,
          JSON.stringify(item.raw),
          item.providerTimestamp,
          item.providerTimestampMs,
          item.providerTimestampRaw,
          snapshot.fetchedAt,
          snapshot.fetchedAtMs,
        );
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    for (const { item, sig } of pending) {
      lastRecorded.set(item.symbol.toUpperCase(), sig);
    }
    return pending.length;
  }

  function queryHistory({ symbol, fromMs, toMs, limit = 1000 } = {}) {
    const clauses = [];
    const params = [];
    if (symbol) {
      clauses.push('symbol = ?');
      params.push(symbol.toUpperCase());
    }
    if (fromMs !== undefined && fromMs !== null) {
      clauses.push('ingested_at_ms >= ?');
      params.push(fromMs);
    }
    if (toMs !== undefined && toMs !== null) {
      clauses.push('ingested_at_ms <= ?');
      params.push(toMs);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit + 1);

    const rows = db.prepare(`
      SELECT
        id, symbol, source, buy, sell, raw_buy, raw_sell, multiplier,
        raw_json, provider_ts, provider_ts_raw, ingested_at
      FROM ticks
      ${where}
      ORDER BY ingested_at_ms DESC, id DESC
      LIMIT ?
    `).all(...params);

    const truncated = rows.length > limit;
    const ticks = rows.slice(0, limit).reverse().map(row => ({
      id: row.id,
      symbol: row.symbol,
      source: row.source,
      buy: row.buy,
      sell: row.sell,
      rawBuy: row.raw_buy,
      rawSell: row.raw_sell,
      multiplier: row.multiplier,
      raw: JSON.parse(row.raw_json),
      providerTimestamp: row.provider_ts,
      providerTimestampRaw: row.provider_ts_raw,
      ingestedAt: row.ingested_at,
    }));
    return { ticks, truncated };
  }

  function close() {
    db.close();
  }

  return { appendSnapshot, queryHistory, close };
}
