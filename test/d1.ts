// A small D1 stand-in on Node's built-in SQLite, so tests run the real SQL
// and migrations without Cloudflare.
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

class Stmt {
  constructor(
    private db: DatabaseSync,
    private sql: string,
    private params: unknown[] = [],
  ) {}
  bind(...params: unknown[]) {
    return new Stmt(this.db, this.sql, params);
  }
  private prepared() {
    return this.db.prepare(this.sql);
  }
  async all<T>() {
    return { results: this.prepared().all(...(this.params as never[])) as T[] };
  }
  async first<T>() {
    return (this.prepared().get(...(this.params as never[])) as T) ?? null;
  }
  async run() {
    const r = this.prepared().run(...(this.params as never[]));
    return { meta: { changes: Number(r.changes) } };
  }
}

/** An empty in-memory database with every migration applied. */
export function makeD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const d1 = {
    prepare: (sql: string) => new Stmt(db, sql),
    batch: async (stmts: Stmt[]) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    exec: async (sql: string) => db.exec(sql),
  };
  return d1 as unknown as D1Database;
}
