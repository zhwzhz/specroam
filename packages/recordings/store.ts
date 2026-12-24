import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { canonical, Compiled, requireRule, Fault } from '../compiler';

export type Slot = 'locate' | 'shop';
export interface Binding {
  key: string;
  previous: string;
  source: 'selector' | 'provider' | 'cache';
}
export type Bindings = Record<Slot, Binding>;
export const defaults = { locate: 'preview', shop: 'search' };
export const validKey = (key: unknown): key is string =>
  typeof key === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key) && key !== 'submit';
export type Status = 'draft' | 'verified' | 'approved' | 'rejected';
export interface Revision {
  id: string;
  number: number;
  scope: string;
  parent: string;
  generation: number;
  created: number;
  runId: string;
  status: Status;
  active: boolean;
  compatibility: string;
  platform: string;
  layout: string;
  digest: string;
  bindings: Bindings;
  actions: ReturnType<typeof actions>;
  check?: { positive: string; negative: string };
}
export interface SelectorSession {
  strict: boolean;
  keys: Record<Slot, string>;
  bindings: Partial<Bindings>;
  revision: string;
  generation: number;
}
type Row = Record<string, any>;
const sha = (data: string) => createHash('sha256').update(data).digest('hex');
function actions(c: Compiled, bindings: Bindings) {
  return c.levels.flatMap((steps, layer) =>
    steps.map((s) => ({
      layer,
      step: s.id,
      actor: s.actor,
      op: s.op,
      platform: c.plan.actors[s.actor].platform,
      effect: s.effect,
      reads: s.reads,
      after: s.after,
      target: s.id === 'locate' || s.id === 'shop' ? bindings[s.id].key : s.id === 'submit' ? 'submit' : s.op,
    })),
  );
}
function scope(c: Compiled) {
  return sha(
    canonical({
      id: c.plan.caseId,
      tenant: c.plan.inputs.tenant,
      actors: c.plan.actors,
      protocol: 'checkout/1',
    }),
  );
}
const compatibility = 'fixture-v1/playwright-1/uiautomator2-6/policy-1';

export class RecordingStore {
  private path: string;
  constructor(root: string) {
    mkdirSync(root, { recursive: true });
    this.path = join(root, 'recordings.sqlite');
  }
  private db<T>(work: (db: DatabaseSync) => T, write = false): T {
    const db = new DatabaseSync(this.path);
    try {
      db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS revisions(id TEXT PRIMARY KEY, scope TEXT, number INTEGER, status TEXT,
      body TEXT, digest TEXT, checks TEXT, UNIQUE(scope,number));
    CREATE TABLE IF NOT EXISTS heads(scope TEXT PRIMARY KEY, active TEXT,generation INTEGER);
    CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY, at INTEGER, action TEXT, revision TEXT, prior TEXT);
    `);
      if (write) db.exec('BEGIN IMMEDIATE');
      const result = work(db);
      if (write) db.exec('COMMIT');
      return result;
    } finally {
      db.close();
    }
  }
  private view(row: Row | undefined): Revision {
    requireRule(row, 'REPLAY_MISS');
    requireRule(sha(row.body) === row.digest, 'REPLAY_CORRUPT');
    const body = JSON.parse(row.body);
    requireRule(
      body.id === row.id && body.scope === row.scope && body.number === row.number,
      'REPLAY_CORRUPT',
    );
    return {
      ...body,
      status: row.status,
      active: row.active === row.id,
      check: row.checks ? JSON.parse(row.checks) : undefined,
    };
  }
  private get(db: DatabaseSync, id: string) {
    return this.view(
      db
        .prepare('SELECT r.*,h.active FROM revisions r LEFT JOIN heads h ON r.scope=h.scope WHERE id=?')
        .get(id),
    );
  }
  list() {
    return this.db((db) =>
      db
        .prepare(
          'SELECT r.*,h.active FROM revisions r LEFT JOIN heads h ON r.scope=h.scope ORDER BY r.rowid DESC',
        )
        .all()
        .map((r) => this.view(r)),
    );
  }
  history() {
    return this.db((db) => db.prepare('SELECT * FROM audit ORDER BY seq DESC LIMIT 200').all());
  }
  read(id: string) {
    return this.db((db) => this.get(db, id));
  }
  open(c: Compiled, replay = '', allowDraft = false): SelectorSession {
    return this.db((db) => {
      const head = db.prepare('SELECT active,generation FROM heads WHERE scope=?').get(scope(c));
      const generation = Number(head?.generation ?? 0);
      const id = replay || String(head?.active ?? '');
      const session: SelectorSession = {
        strict: !!replay,
        keys: { ...defaults },
        bindings: {},
        revision: id,
        generation,
      };
      if (!id) return session;
      const r = this.get(db, id);
      if (replay)
        requireRule(
          (r.active && r.status === 'approved') || (allowDraft && ['draft', 'verified'].includes(r.status)),
          'REPLAY_NOT_APPROVED',
        );
      const compatible =
        r.scope === scope(c) &&
        r.digest === c.planDigest &&
        r.compatibility === compatibility &&
        canonical(r.actions) === canonical(actions(c, r.bindings));
      if (!compatible) {
        if (replay) throw new Fault('REPLAY_STALE');
        return session;
      }
      for (const step of ['locate', 'shop'] as const) {
        requireRule(validKey(r.bindings[step].key), 'REPLAY_CORRUPT');
        session.keys[step] = r.bindings[step].key;
      }
      return session;
    });
  }
  save(c: Compiled, session: SelectorSession, runId: string, layout: string): Revision {
    requireRule(!session.strict && session.bindings.locate && session.bindings.shop, 'RECORDING_INCOMPLETE');
    const bindings = session.bindings as Bindings;
    requireRule(validKey(bindings.locate.key) && validKey(bindings.shop.key), 'UNSTABLE_LOCATOR');
    return this.db((db) => {
      const key = scope(c);
      const number = Number(
        db.prepare('SELECT COALESCE(MAX(number),0)+1 AS n FROM revisions WHERE scope=?').get(key)?.n,
      );
      const id = randomUUID();
      const body = canonical({
        id,
        scope: key,
        number,
        created: Date.now(),
        parent: session.revision,
        generation: session.generation,
        platform: c.plan.actors.buyer.platform,
        layout,
        runId,
        bindings,
        actions: actions(c, bindings),
        digest: c.planDigest,
        compatibility,
      });
      db.prepare("INSERT INTO revisions VALUES(?,?,?,'draft',?,?,NULL)").run(
        id,
        key,
        number,
        body,
        sha(body),
      );
      db.prepare("INSERT INTO audit(at,action,revision,prior) VALUES(?,'record',?,?)").run(
        Date.now(),
        id,
        session.revision,
      );
      return this.get(db, id);
    }, true);
  }
  // Only the test orchestrator supplies run IDs, never the browser.
  checked(id: string, positive: string, negative: string) {
    return this.db((db) => {
      const r = this.get(db, id);
      requireRule(['draft', 'verified'].includes(r.status) && positive !== negative, 'REVIEW_STATE');
      db.prepare("UPDATE revisions SET status='verified',checks=? WHERE id=?").run(
        JSON.stringify({ positive, negative }),
        id,
      );
      db.prepare("INSERT INTO audit(at,action,revision,prior) VALUES(?,'verify',?,?)").run(
        Date.now(),
        id,
        r.parent,
      );
      return this.get(db, id);
    }, true);
  }
  change(id: string, action: 'approve' | 'rollback' | 'reject', expected: string) {
    return this.db((db) => {
      const r = this.get(db, id);
      const head = db.prepare('SELECT active,generation FROM heads WHERE scope=?').get(r.scope);
      const current = String(head?.active ?? '');
      const generation = Number(head?.generation ?? 0);
      requireRule(expected === current, 'REVISION_CONFLICT');
      if (action === 'reject') {
        requireRule(r.status === 'draft' || r.status === 'verified', 'REVIEW_STATE');
        db.prepare("UPDATE revisions SET status='rejected' WHERE id=?").run(id);
      } else {
        if (action === 'approve') {
          requireRule(r.status === 'verified' && r.check, 'REVIEW_REQUIRED');
          requireRule(current === r.parent && generation === r.generation, 'REVISION_CONFLICT');
          db.prepare("UPDATE revisions SET status='approved' WHERE id=?").run(id);
        } else
          requireRule(
            action === 'rollback' && r.status === 'approved' && r.check && !r.active,
            'REVIEW_STATE',
          );
        db.prepare('INSERT OR REPLACE INTO heads VALUES(?,?,?)').run(r.scope, id, generation + 1);
      }
      db.prepare('INSERT INTO audit(at,action,revision,prior) VALUES(?,?,?,?)').run(
        Date.now(),
        action,
        id,
        current,
      );
      return this.get(db, id);
    }, true);
  }
}
