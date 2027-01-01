// Durable storage for the Dukkan single-tenant server.
//
// The application keeps its working state as one in-memory object (`data`). This module persists that
// object. Two backends share one interface:
//
//   sqlite (default)  Node's built-in node:sqlite, WAL journal, synchronous=FULL, exclusive file lock.
//                     Arrays of {id} objects are stored one row per record and only changed rows are
//                     written; every other key is stored as one JSON value. Writes run in a transaction,
//                     so a crash can never leave a half-written database.
//   json (legacy)     The original atomic dukkan.json rewrite. Selected with DUKKAN_STORAGE=json or used
//                     automatically when node:sqlite is unavailable (Node < 22.5).
//
// On first start with sqlite, an existing dukkan.json is imported, verified key by key against the
// database, and only then renamed to dukkan.json.migrated-<timestamp>. It is never deleted.
import fs from 'node:fs';
import path from 'node:path';

// Arrays that are only ever appended to / prepended to / trimmed (never edited in place). For these the
// store skips re-serialising rows it already wrote, which keeps very large logs cheap to persist.
const APPEND_ONLY = new Set(['moves', 'auditLogs', 'syncEvents', 'journalEntries']);
// Very large lists are checked in full only when the server is idle (and on shutdown). Between those
// exact passes just the newest and oldest EDGE rows are re-checked, because that is where edits happen.
const BIG_COLLECTION = 20000;
const EDGE = 1500;
const EXACT_AFTER_MS = 2000;

/** @type {any} */
let DatabaseSync = null;
{
  const original = process.emitWarning;
  process.emitWarning = function patched(warning, ...rest) {
    const text = typeof warning === 'string' ? warning : warning?.message;
    if (text && /SQLite is an experimental/i.test(text)) return;
    return original.call(this, warning, ...rest);
  };
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    DatabaseSync = null;
  } finally {
    process.emitWarning = original;
  }
}

export const sqliteAvailable = Boolean(DatabaseSync);
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

// ---------------------------------------------------------------------------------------------------
// JSON backend (legacy)
// ---------------------------------------------------------------------------------------------------
function createJsonStore(dataDir) {
  const file = path.join(dataDir, 'dukkan.json');
  return {
    kind: 'json',
    file,
    load() {
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    },
    save(data) {
      const fd = fs.openSync(`${file}.tmp`, 'w');
      try {
        fs.writeFileSync(fd, JSON.stringify(data));
        fs.fsyncSync(fd); // on disk before it replaces the old file
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(`${file}.tmp`, file);
    },
    snapshotTo(target) {
      fs.copyFileSync(file, target);
    },
    integrity() {
      try {
        JSON.parse(fs.readFileSync(file, 'utf8'));
        return { ok: true, detail: 'json parses' };
      } catch (e) {
        return { ok: false, detail: e.message };
      }
    },
    info() {
      return { kind: 'json', file, bytes: fs.existsSync(file) ? fs.statSync(file).size : 0 };
    },
    close() {},
  };
}

// ---------------------------------------------------------------------------------------------------
// SQLite backend
// ---------------------------------------------------------------------------------------------------
function createSqliteStore(dataDir) {
  const file = path.join(dataDir, 'dukkan.db');
  const legacyFile = path.join(dataDir, 'dukkan.json');
  let db;
  try {
    db = new DatabaseSync(file);
    // The exclusive lock makes a second server process on the same data folder fail loudly instead of
    // silently overwriting this one's state. It is released by the OS if the process crashes.
    db.exec('PRAGMA locking_mode = EXCLUSIVE');
    db.exec('PRAGMA journal_mode = WAL');
    const syncMode = String(process.env.SQLITE_SYNCHRONOUS || 'FULL').toUpperCase();
    const safeSync = ['OFF', 'NORMAL', 'FULL', 'EXTRA'].includes(syncMode) ? syncMode : 'FULL';
    db.exec(`PRAGMA synchronous = ${safeSync}`);
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA wal_autocheckpoint = 1000');
    db.exec('PRAGMA temp_store = MEMORY');
    db.exec('PRAGMA cache_size = -32000');
    try {
      db.exec('PRAGMA mmap_size = 67108864');
    } catch {
      /* mmap optional on constrained filesystems */
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, json TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS rows (coll TEXT NOT NULL, id TEXT NOT NULL, seq REAL NOT NULL, json TEXT NOT NULL, PRIMARY KEY (coll, id)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS rows_by_seq ON rows (coll, seq);
      PRAGMA user_version = 1;
    `);
  } catch (error) {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
    if (/locked|busy/i.test(String(error.message))) {
      throw new Error(
        `قاعدة البيانات (${file}) مفتوحة من عملية أخرى. لا تشغّل أكثر من خادم على نفس مجلد البيانات. / The database is in use by another process.`
      );
    }
    throw error;
  }

  const q = {
    allKv: db.prepare('SELECT key, json FROM kv'),
    allRows: db.prepare('SELECT coll, id, seq, json FROM rows ORDER BY coll, seq'),
    putKv: db.prepare('INSERT INTO kv (key, json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json'),
    delKv: db.prepare('DELETE FROM kv WHERE key = ?'),
    putRow: db.prepare(
      'INSERT INTO rows (coll, id, seq, json) VALUES (?, ?, ?, ?) ON CONFLICT(coll, id) DO UPDATE SET seq = excluded.seq, json = excluded.json'
    ),
    delRow: db.prepare('DELETE FROM rows WHERE coll = ? AND id = ?'),
    delColl: db.prepare('DELETE FROM rows WHERE coll = ?'),
  };

  const kvCache = new Map(); // key -> json string last written
  const rowCache = new Map(); // coll -> Map(id -> { s, seq })
  const rowMeta = new Map(); // coll -> { minSeq, maxSeq, firstId, lastId, count }
  let shapeWritten = '';

  function hydrate() {
    kvCache.clear();
    rowCache.clear();
    rowMeta.clear();
    const data = {};
    for (const r of q.allKv.all()) {
      kvCache.set(r.key, r.json);
      if (r.key !== '__rowcolls') data[r.key] = JSON.parse(r.json);
    }
    shapeWritten = kvCache.get('__rowcolls') || '';
    const declared = shapeWritten ? JSON.parse(shapeWritten) : [];
    for (const name of declared) {
      data[name] = [];
      rowCache.set(name, new Map());
    }
    for (const r of q.allRows.all()) {
      if (!rowCache.has(r.coll)) {
        rowCache.set(r.coll, new Map());
        data[r.coll] = [];
      }
      rowCache.get(r.coll).set(r.id, { s: r.json, seq: r.seq });
      data[r.coll].push(JSON.parse(r.json));
      const m = rowMeta.get(r.coll);
      if (!m) rowMeta.set(r.coll, { minSeq: r.seq, maxSeq: r.seq, firstId: r.id, lastId: r.id, count: 1 });
      else {
        m.maxSeq = r.seq;
        m.lastId = r.id;
        m.count += 1;
      }
    }
    return data;
  }

  function validId(el) {
    if (!isPlainObject(el)) return null;
    const id = el.id;
    if (typeof id !== 'string' && typeof id !== 'number') return null;
    return String(id);
  }

  // O(k) fast path for append/prepend-only collections (and unchanged collections).
  // Returns null if anything looks like an edit, deletion, reorder, or duplicate, falling back safely to planRows().
  function planRowsFast(name, arr, cache, meta, touched) {
    if (!meta || cache.size === 0 || meta.count !== cache.size) return null;
    const n = arr.length;
    const delta = n - cache.size;
    if (delta < 0) return null;

    if (delta === 0) {
      if (touched && touched.size > 0) return null;
      const firstId = validId(arr[0]);
      const lastId = validId(arr[n - 1]);
      if (firstId !== meta.firstId || lastId !== meta.lastId) return null;
      return { upserts: [], deletes: [], deferred: false, fastMeta: meta };
    }

    let headCount = 0;
    const newSeen = new Set();
    const headItems = [];
    while (headCount < n && headCount <= delta) {
      const sid = validId(arr[headCount]);
      if (sid === null) return null;
      if (cache.has(sid)) break;
      if (newSeen.has(sid)) return null;
      newSeen.add(sid);
      headItems.push([headCount, sid]);
      headCount += 1;
    }
    if (headCount > delta) return null;

    const tailCount = delta - headCount;
    const tailItems = [];
    for (let i = n - tailCount; i < n; i++) {
      const sid = validId(arr[i]);
      if (sid === null || cache.has(sid) || newSeen.has(sid)) return null;
      newSeen.add(sid);
      tailItems.push([i, sid]);
    }

    if (validId(arr[headCount]) !== meta.firstId) return null;
    if (validId(arr[n - 1 - tailCount]) !== meta.lastId) return null;

    if (touched && touched.size > 0) {
      for (const tid of touched) if (!newSeen.has(String(tid))) return null;
    }

    let { minSeq, maxSeq } = meta;
    const upserts = [];
    for (let h = headItems.length - 1; h >= 0; h--) {
      const [idx, sid] = headItems[h];
      minSeq -= 1;
      upserts.push([sid, JSON.stringify(arr[idx]), minSeq]);
    }
    for (let t = 0; t < tailItems.length; t++) {
      const [idx, sid] = tailItems[t];
      maxSeq += 1;
      upserts.push([sid, JSON.stringify(arr[idx]), maxSeq]);
    }
    return {
      upserts,
      deletes: [],
      deferred: false,
      fastMeta: { minSeq, maxSeq, firstId: validId(arr[0]), lastId: validId(arr[n - 1]), count: n },
    };
  }

  // Strictly O(k) explicit change-set planner when the caller supplies exact upserts/deletes.
  function planChanges(name, spec) {
    const cache = rowCache.get(name) || new Map();
    let meta = rowMeta.get(name) || null;
    const upserts = [];
    const deletes = [];
    const removed = new Set();
    if (Array.isArray(spec.remove)) {
      for (const rawId of spec.remove) {
        const sid = String(rawId);
        if (cache.has(sid) && !removed.has(sid)) {
          deletes.push(sid);
          removed.add(sid);
        }
      }
    }
    let nextMax = meta ? meta.maxSeq : 0;
    let nextMin = meta ? meta.minSeq : 0;
    let deltaCount = -removed.size;
    let firstId = meta ? meta.firstId : null;
    let lastId = meta ? meta.lastId : null;
    if (Array.isArray(spec.upsert)) {
      for (const rec of spec.upsert) {
        const sid = validId(rec);
        if (sid === null) return null;
        const s = JSON.stringify(rec);
        const existing = cache.get(sid);
        if (existing && !removed.has(sid)) {
          if (existing.s !== s) upserts.push([sid, s, existing.seq]);
        } else {
          const seq = spec.prepend ? (nextMin -= 1) : (nextMax += 1);
          if (!meta && deltaCount === 0 && upserts.length === 0) {
            nextMin = seq;
            nextMax = seq;
            firstId = sid;
            lastId = sid;
          } else if (spec.prepend) {
            firstId = sid;
          } else {
            lastId = sid;
          }
          upserts.push([sid, s, seq]);
          if (!existing) deltaCount += 1;
        }
      }
    }
    const count = cache.size + deltaCount;
    const fastMeta =
      count > 0 && !removed.has(firstId) && !removed.has(lastId)
        ? { minSeq: nextMin, maxSeq: nextMax, firstId, lastId, count }
        : null;
    return { upserts, deletes, deferred: false, fastMeta };
  }

  // Work out what has to change for one array of {id} records. Returns null if the array is not
  // suitable for row storage (missing/duplicate ids), in which case it is stored as a single value.
  // `touched` lists ids the caller knows it changed: they are written even in the middle of a huge list.
  /** @param {string} name @param {any[]} arr @param {boolean} exact @param {Set<any> | undefined} touched @param {Set<string> | null} [appendOnlyColls] */
  function planRows(name, arr, exact, touched, appendOnlyColls = null) {
    const cache = rowCache.get(name) || new Map();
    const lazy = (APPEND_ONLY.has(name) || Boolean(appendOnlyColls?.has(name))) && cache.size > 0;
    if (!exact && lazy) {
      const fast = planRowsFast(name, arr, cache, rowMeta.get(name), touched);
      if (fast) return fast;
    }
    const n = arr.length;
    const ids = new Array(n);
    const seen = new Set();
    for (let i = 0; i < n; i++) {
      const sid = validId(arr[i]);
      if (sid === null || seen.has(sid)) return null;
      seen.add(sid);
      ids[i] = sid;
    }
    const seqs = new Array(n).fill(undefined);
    let prev = -Infinity;
    let monotonic = true;
    for (let i = 0; i < n; i++) {
      const c = cache.get(ids[i]);
      if (!c) continue;
      if (c.seq <= prev) {
        monotonic = false;
        break;
      }
      prev = c.seq;
      seqs[i] = c.seq;
    }
    if (!monotonic) {
      for (let i = 0; i < n; i++) seqs[i] = i + 1; // order was changed in place: renumber the collection
    } else {
      let i = 0;
      while (i < n) {
        if (seqs[i] !== undefined) {
          i += 1;
          continue;
        }
        let j = i;
        while (j < n && seqs[j] === undefined) j += 1;
        const a = i > 0 ? seqs[i - 1] : -Infinity;
        const b = j < n ? seqs[j] : Infinity;
        const k = j - i;
        for (let t = 0; t < k; t++) {
          if (a === -Infinity && b === Infinity) seqs[i + t] = t + 1;
          else if (a === -Infinity) seqs[i + t] = b - (k - t);
          else if (b === Infinity) seqs[i + t] = a + (t + 1);
          else seqs[i + t] = a + ((b - a) * (t + 1)) / (k + 1);
        }
        i = j;
      }
    }
    const upserts = [];
    let deferred = false;
    for (let i = 0; i < n; i++) {
      const c = cache.get(ids[i]);
      if (!c) upserts.push([ids[i], JSON.stringify(arr[i]), seqs[i]]);
      else if (!touched?.has(ids[i]) && (lazy || (!exact && n > BIG_COLLECTION && i >= EDGE && i < n - EDGE))) {
        if (!lazy) deferred = true;
        if (c.seq !== seqs[i]) upserts.push([ids[i], c.s, seqs[i]]);
      } else {
        const s = JSON.stringify(arr[i]);
        if (s !== c.s || c.seq !== seqs[i]) upserts.push([ids[i], s, seqs[i]]);
      }
    }
    const deletes = [];
    for (const id of cache.keys()) if (!seen.has(id)) deletes.push(id);
    const fastMeta =
      n > 0 ? { minSeq: seqs[0], maxSeq: seqs[n - 1], firstId: ids[0], lastId: ids[n - 1], count: n } : null;
    return { upserts, deletes, deferred, fastMeta };
  }

  let lastData = null;
  /** @type {NodeJS.Timeout | null} */
  let exactTimer = null;

  function save(
    data,
    { exact = false, dirtyKeys = null, touched = null, appendOnlyColls = null, changes = null } = {}
  ) {
    lastData = data;
    const dirtySet = dirtyKeys ? new Set(dirtyKeys) : null;
    let deferredWork = false;
    const kvSet = new Map();
    const kvDel = [];
    const rowPlans = new Map();
    const dropColls = [];
    const rowNames = [];
    if (changes && !exact) {
      for (const [key, spec] of Object.entries(changes)) {
        if (!spec || typeof spec !== 'object') continue;
        const plan = planChanges(key, spec);
        if (plan) {
          rowNames.push(key);
          rowPlans.set(key, plan);
          if (kvCache.has(key)) kvDel.push(key);
        }
      }
      for (const key of rowCache.keys()) {
        if (!rowPlans.has(key)) rowNames.push(key);
      }
      if (dirtySet) {
        for (const key of dirtySet) {
          if (key === '__rowcolls' || rowPlans.has(key)) continue;
          const value = data[key];
          if (value === undefined || typeof value === 'function') continue;
          const s = JSON.stringify(value);
          if (kvCache.get(key) !== s) kvSet.set(key, s);
          if (rowCache.has(key)) dropColls.push(key);
        }
      }
    } else {
      for (const key of Object.keys(data)) {
        if (key === '__rowcolls') continue;
        const value = data[key];
        if (value === undefined || typeof value === 'function') continue;
        if (dirtySet && !dirtySet.has(key) && (rowCache.has(key) || kvCache.has(key))) {
          if (rowCache.has(key)) rowNames.push(key);
          continue;
        }
        /** @type {any} */
        let plan = null;
        if (Array.isArray(value) && (value.length > 0 || rowCache.has(key)))
          plan = planRows(key, value, exact, touched?.[key], appendOnlyColls);
        if (plan) {
          rowNames.push(key);
          rowPlans.set(key, plan);
          if (plan.deferred) deferredWork = true;
          if (kvCache.has(key)) kvDel.push(key);
        } else {
          const s = JSON.stringify(value);
          if (kvCache.get(key) !== s) kvSet.set(key, s);
          if (rowCache.has(key)) dropColls.push(key);
        }
      }
      if (!dirtySet) {
        for (const key of kvCache.keys())
          if (key !== '__rowcolls' && !(key in data) && !kvDel.includes(key)) kvDel.push(key);
        for (const name of rowCache.keys()) if (!(name in data) && !dropColls.includes(name)) dropColls.push(name);
      }
    }
    const shape = JSON.stringify(rowNames.sort());
    const shapeChanged = shape !== shapeWritten;

    const nothing =
      !kvSet.size &&
      !kvDel.length &&
      !dropColls.length &&
      !shapeChanged &&
      [...rowPlans.values()].every((p) => !p.upserts.length && !p.deletes.length);
    if (deferredWork) scheduleExact();
    if (nothing) return;

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const k of kvDel) q.delKv.run(k);
      for (const [k, s] of kvSet) q.putKv.run(k, s);
      for (const c of dropColls) q.delColl.run(c);
      for (const [name, plan] of rowPlans) {
        for (const id of plan.deletes) q.delRow.run(name, id);
        for (const [id, s, seq] of plan.upserts) q.putRow.run(name, id, seq, s);
      }
      if (shapeChanged) q.putKv.run('__rowcolls', shape);
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      hydrate(); // caches may be ahead of the database; rebuild them from what is really stored
      throw error;
    }
    // Only after a successful commit do the caches learn about the new state.
    for (const k of kvDel) kvCache.delete(k);
    for (const [k, s] of kvSet) kvCache.set(k, s);
    for (const c of dropColls) {
      rowCache.delete(c);
      rowMeta.delete(c);
    }
    for (const [name, plan] of rowPlans) {
      let cache = rowCache.get(name);
      if (!cache) {
        cache = new Map();
        rowCache.set(name, cache);
      }
      for (const id of plan.deletes) cache.delete(id);
      for (const [id, s, seq] of plan.upserts) cache.set(id, { s, seq });
      if (plan.fastMeta) rowMeta.set(name, plan.fastMeta);
      else rowMeta.delete(name);
    }
    if (shapeChanged) {
      shapeWritten = shape;
      kvCache.set('__rowcolls', shape);
    }
  }

  function scheduleExact() {
    if (exactTimer) clearTimeout(exactTimer);
    exactTimer = setTimeout(() => {
      try {
        if (lastData) save(lastData, { exact: true });
      } catch (e) {
        console.error('[store] exact pass failed', e.message);
      }
    }, EXACT_AFTER_MS);
    exactTimer.unref?.();
  }

  function sameState(a, b) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    const diff = [];
    for (const k of keys) {
      if (a[k] === undefined && b[k] === undefined) continue;
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) diff.push(k);
    }
    return diff;
  }

  function load() {
    const existing = hydrate();
    if (Object.keys(existing).length) return existing;
    if (!fs.existsSync(legacyFile)) return null;
    // First start on SQLite with a legacy dukkan.json present: import, verify, then set the file aside.
    const legacy = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
    save(legacy);
    const copy = hydrate();
    const mismatched = sameState(JSON.parse(JSON.stringify(legacy)), copy);
    if (mismatched.length) {
      db.exec('DELETE FROM kv; DELETE FROM rows;');
      kvCache.clear();
      rowCache.clear();
      shapeWritten = '';
      throw new Error(
        `فشل التحقق من ترحيل البيانات إلى SQLite (${mismatched.join(', ')}). لم يتم تغيير ملف dukkan.json. / Migration verification failed.`
      );
    }
    fs.renameSync(legacyFile, `${legacyFile}.migrated-${stamp()}`);
    return copy;
  }

  return {
    kind: 'sqlite',
    file,
    load,
    save,
    snapshotTo(target) {
      if (lastData) save(lastData, { exact: true });
      fs.rmSync(target, { force: true });
      db.exec(`VACUUM INTO '${String(target).replace(/'/g, "''")}'`);
    },
    integrity() {
      const rows = db.prepare('PRAGMA integrity_check').all();
      const ok = rows.length === 1 && Object.values(rows[0])[0] === 'ok';
      return { ok, detail: rows.map((r) => Object.values(r)[0]).join('; ') };
    },
    info() {
      const walFile = `${file}-wal`;
      return {
        kind: 'sqlite',
        file,
        bytes:
          (fs.existsSync(file) ? fs.statSync(file).size : 0) + (fs.existsSync(walFile) ? fs.statSync(walFile).size : 0),
        collections: rowCache.size,
        values: Math.max(0, kvCache.size - 1),
      };
    },
    checkpoint() {
      try {
        db.exec('PRAGMA wal_checkpoint(PASSIVE)');
        return { ok: true };
      } catch (e) {
        return { ok: false, error: String(e.message || e) };
      }
    },
    close() {
      if (exactTimer) clearTimeout(exactTimer);
      try {
        if (lastData) save(lastData, { exact: true });
      } catch (e) {
        console.error('[store] final save failed', e.message);
      }
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        /* ignore */
      }
      try {
        db.close();
      } catch {
        /* ignore */
      }
    },
  };
}

export function createStore(dataDir, { backend = '' } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const wanted = String(backend || '').toLowerCase();
  if (wanted === 'json') return createJsonStore(dataDir);
  if (!sqliteAvailable) {
    // Falling back to JSON next to an existing database would show an EMPTY shop and offer first-time setup.
    if (fs.existsSync(path.join(dataDir, 'dukkan.db'))) {
      throw new Error(
        'بيانات المحل محفوظة في dukkan.db وإصدار Node ده مش بيقدر يفتحها. حدّث Node إلى 22.13 أو أحدث. / Update Node to 22.13+ to open dukkan.db.'
      );
    }
    if (wanted === 'sqlite')
      throw new Error(
        'node:sqlite غير متاح في إصدار Node هذا. يلزم Node 22.5 أو أحدث. / node:sqlite requires Node 22.5+.'
      );
    console.warn(
      '[store] node:sqlite غير متاح؛ سيتم استخدام ملف JSON. حدّث Node إلى 22.5+ للحصول على قاعدة بيانات SQLite.'
    );
    return createJsonStore(dataDir);
  }
  return createSqliteStore(dataDir);
}
