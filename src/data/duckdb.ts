// DuckDB-WASM attached read-only to the stmsn DuckLake catalog.
// This module is imported lazily (its own chunk) so the map paints first.
//
// Worker + wasm come from jsDelivr at the version pinned in package.json: the CDN
// serves the ~35 MB wasm brotli-compressed (~8 MB), which GitHub Pages may not.
import * as duckdb from '@duckdb/duckdb-wasm';
import { CATALOG_URL, DATA_PATH, catalogVersion } from './manifest';
import { rows, type Row } from './rows';

/** Minimal view of an Arrow table, for columnar reads of large results. */
export interface ArrowTable {
  numRows: number;
  getChild(name: string): { toArray(): ArrayLike<unknown> } | null;
  toArray(): Array<{ toJSON(): Record<string, unknown> }>;
}

export interface Db {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** The raw Arrow table, for large results read column by column. */
  table(sql: string, params?: unknown[]): Promise<ArrowTable>;
}

let instance: Promise<Db> | null = null;

export function connect(onStep?: (step: string) => void): Promise<Db> {
  instance ??= open(onStep).catch((e) => {
    instance = null;
    throw e;
  });
  return instance;
}

/**
 * The browser can hold a bad cached range of the catalog (e.g. a download cut
 * off by a page reload), which DuckDB reports as a corrupt block. The catalog
 * is attached under a per-version URL, and on this error it is re-attached
 * once under a URL no cache has seen.
 */
const CORRUPT = /Corrupt database file|checksum/i;

/** Catalog URL keyed by its ETag, so each catalog version has its own cache entries. */
async function catalogUrl(bust?: string): Promise<string> {
  const v = bust ?? (await catalogVersion()) ?? String(Date.now());
  return `${CATALOG_URL}?v=${encodeURIComponent(v.replace(/"/g, ''))}`;
}

interface Conn {
  query(sql: string): Promise<unknown>;
  prepare(sql: string): Promise<{ query(...params: unknown[]): Promise<unknown>; close(): Promise<void> }>;
}

async function attach(con: Conn, url: string): Promise<void> {
  // The catalog stores gs:// paths; WASM needs https, hence the DATA_PATH override.
  await con.query(`
    ATTACH 'ducklake:${url}' AS stmsn
      (READ_ONLY, DATA_PATH '${DATA_PATH}', OVERRIDE_DATA_PATH true);
    USE stmsn;`);
}

async function open(onStep?: (step: string) => void): Promise<Db> {
  performance.mark('duckdb:start');
  onStep?.('Starting the query engine');
  const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
  // Cross-origin worker scripts need a same-origin shim.
  const shim = URL.createObjectURL(
    new Blob([`importScripts("${bundle.mainWorker}");`], { type: 'text/javascript' }),
  );
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(shim));
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  URL.revokeObjectURL(shim);
  // Partial (range) reads: without this every file a query touches downloads whole.
  await db.open({
    filesystem: { reliableHeadRequests: true, allowFullHTTPReads: false, forceFullHTTPReads: false },
  });
  const con = await db.connect();
  onStep?.('Opening the data catalog');
  await con.query('INSTALL ducklake; LOAD ducklake;');
  // DuckDB treats files served through the WASM web filesystem like local ones
  // and skips its Parquet prefetch, so it reads a row group's column chunks in
  // many small sequential reads, and the WASM read-ahead buffer grows with each
  // one (up to 4 MiB a request). Forcing prefetch reads the needed column
  // ranges directly: measured on a 642-unit building lookup, 6.5 MB -> 1.7 MB.
  await con.query('SET prefetch_all_parquet_files = true;');
  await attach(con as unknown as Conn, await catalogUrl());
  performance.mark('duckdb:ready');

  let healed = false;
  const reattach = async () => {
    healed = true;
    console.warn('DuckDB: catalog read came back corrupt; re-attaching without the browser cache');
    await con.query('USE memory; DETACH stmsn;');
    await attach(con as unknown as Conn, await catalogUrl(`fresh-${Date.now()}`));
  };

  // Queries are serialized: one connection, and DuckDB-WASM runs one at a time anyway.
  let chain: Promise<unknown> = Promise.resolve();
  const once = async (sql: string, params: unknown[]): Promise<ArrowTable> => {
    if (params.length === 0) return (await con.query(sql)) as unknown as ArrowTable;
    const stmt = await con.prepare(sql);
    try {
      return (await stmt.query(...params)) as unknown as ArrowTable;
    } finally {
      await stmt.close();
    }
  };
  const run = async (sql: string, params: unknown[]): Promise<ArrowTable> => {
    try {
      return await once(sql, params);
    } catch (e) {
      if (healed || !CORRUPT.test(String(e))) throw e;
      await reattach();
      return once(sql, params);
    }
  };
  const table = (sql: string, params: unknown[] = []): Promise<ArrowTable> => {
    const p = chain.then(() => run(sql, params));
    chain = p.catch(() => undefined);
    return p;
  };
  return {
    table,
    async query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
      return rows<T>(await table(sql, params));
    },
  };
}

