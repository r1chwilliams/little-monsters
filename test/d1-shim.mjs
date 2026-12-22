/* Minimal stand-in for Cloudflare D1, backed by node:sqlite, so the Worker can be tested offline. */
import { DatabaseSync } from 'node:sqlite';
export function makeD1() {
  const db = new DatabaseSync(':memory:');
  class Stmt {
    constructor(sql, args = []) { this.sql = sql; this.args = args; }
    bind(...a) { return new Stmt(this.sql, a); }
    _run() {
      const s = db.prepare(this.sql);
      if (/^\s*(SELECT|WITH)/i.test(this.sql) || /RETURNING/i.test(this.sql)) return { results: s.all(...this.args).map(r => ({ ...r })), meta: { changes: 0 } };
      return { results: [], meta: { changes: Number(s.run(...this.args).changes) } };
    }
    async all() { return this._run(); }
    async first() { return this._run().results[0] ?? null; }
    async run() { return this._run(); }
  }
  return {
    prepare: sql => new Stmt(sql),
    async batch(stmts) { db.exec('BEGIN'); try { const out = stmts.map(s => s._run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}
