import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { canonical } from '../compiler';
import type { Frame, LocateResult } from './types';

export type CacheReason =
  'expired' | 'viewport' | 'pixels' | 'invalid-entry' | 'confidence' | 'target' | 'stale';
export interface Lookup {
  key: string;
  fingerprint: string;
  width: number;
  height: number;
}
export interface Position {
  x: number;
  y: number;
  confidence: number;
}
export type CacheRead = { hit: true; position: Position } | { hit: false; reason?: CacheReason };
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

export function lookupFor(frame: Frame, scope: Record<string, unknown>): Lookup {
  const { width, height } = frame;
  // Hash the decoded screen, not the PNG encoding or its metadata. Skip the clock on SpecRoam28.
  const start = frame.platform === 'android' ? Math.floor(height * 0.04) * width * 4 : 0;
  const fingerprint = digest(PNG.sync.read(frame.png).data.subarray(start));
  const key = digest(canonical({ version: 1, platform: frame.platform, role: frame.role, scope }));
  return { key, width, height, fingerprint };
}

// Each operation holds a short-lived connection. Requests across SDK processes share a cache.
// Neither screenshots, prompts, device serials nor model secrets are stored in this table.
export class LocationCache {
  constructor(
    private readonly path: string,
    private readonly ttlMs: number,
  ) {}
  private query<T>(fn: (db: DatabaseSync) => T) {
    const db = new DatabaseSync(this.path);
    try {
      db.exec(`PRAGMA busy_timeout=5000;
     CREATE TABLE IF NOT EXISTS locations(
       key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, width INTEGER, height INTEGER,
       x REAL, y REAL, confidence REAL, saved INTEGER
     ) STRICT;`);
      return fn(db);
    } finally {
      db.close();
    }
  }
  read(q: Lookup, threshold: number, now = Date.now()): CacheRead {
    return this.query((db) => {
      const r = db.prepare('SELECT * FROM locations WHERE key=?').get(q.key);
      if (!r) return { hit: false };
      const position = { x: Number(r.x), y: Number(r.y), confidence: Number(r.confidence) };
      const { x, y, confidence } = position;
      const age = now - Number(r.saved);
      const reason: CacheReason | undefined =
        !Number.isSafeInteger(age) ||
        r.x == null ||
        r.y == null ||
        r.confidence == null ||
        r.saved == null ||
        !(x >= 0 && x < 1 && y >= 0 && y < 1 && confidence >= 0 && confidence <= 1)
          ? 'invalid-entry'
          : age < 0 || age >= this.ttlMs
            ? 'expired'
            : r.width !== q.width || r.height !== q.height
              ? 'viewport'
              : r.fingerprint !== q.fingerprint
                ? 'pixels'
                : confidence < threshold
                  ? 'confidence'
                  : undefined;
      if (!reason) return { hit: true, position };
      db.prepare('DELETE FROM locations WHERE key=? AND fingerprint=? AND saved IS ?').run(
        q.key,
        String(r.fingerprint),
        r.saved,
      );
      return { hit: false, reason };
    });
  }
  put(q: Lookup, point: Pick<LocateResult, 'x' | 'y' | 'confidence'>, now = Date.now()) {
    this.query((db) => {
      db.prepare('INSERT OR REPLACE INTO locations VALUES(?,?,?,?,?,?,?,?)').run(
        q.key,
        q.fingerprint,
        q.width,
        q.height,
        point.x,
        point.y,
        point.confidence,
        now,
      );
      db.prepare(
        'DELETE FROM locations WHERE key IN (SELECT key FROM locations ORDER BY saved DESC LIMIT -1 OFFSET 2048)',
      ).run();
    });
  }
  evict(q: Lookup) {
    this.query((db) =>
      db.prepare('DELETE FROM locations WHERE key=? AND fingerprint=?').run(q.key, q.fingerprint),
    );
  }
}
