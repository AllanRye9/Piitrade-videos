// A small in-memory stand-in for the parts of Prisma the points / promotion / payment code uses.
// It enforces unique constraints (P2002), applies column defaults, supports the where-operators the code relies on,
// and makes $transaction behave like a real one: transactions run one at a time and a throw rolls every write back.
// (Real Postgres gets the same guarantees from FOR UPDATE row locks and transactions — see lockCreator in lib/rewards/points.ts.)

const TABLES = {
  site: { unique: [['slug']] },
  sessionProfile: { unique: [['sessionId']] },
  notification: {},
  appSetting: { unique: [['key']], noId: true },
  auditLog: {},
  pointEntry: { unique: [['conversionId'], ['refEntryId', 'kind']], defaults: () => ({ status: 'posted', note: '', availableAt: null, conversionId: null, applicationId: null, refEntryId: null, adminEmail: null }) },
  promotionPackage: { defaults: () => ({ description: '', active: true, sortOrder: 0, pointsCost: 0 }) },
  promotionApplication: {
    unique: [['ref']],
    defaults: () => ({ status: 'pending_review', description: '', feeUgx: 0, pointsCost: 0, payBy: null, paidWith: null, paidAt: null, startsAt: null, endsAt: null, reviewNote: '', reviewedBy: null, reviewedAt: null, remindedAt: null, clicks: 0 }),
    relations: { package: { table: 'promotionPackage', fk: 'packageId' }, site: { table: 'site', fk: 'siteId' } },
  },
  promotionEvent: { defaults: () => ({ detail: '', internal: false }) },
  momoPayment: {
    unique: [['ref']],
    defaults: () => ({ currency: 'UGX', status: 'initiated', providerRef: null, failureCode: '', failureReason: '', manual: false, followUp: '', followUpResolvedAt: null, lastCheckedAt: null, settledAt: null }),
  },
  momoPaymentEvent: { defaults: () => ({ actor: 'system', detail: '' }) },
  video: {},
  videoProduct: {},
  click: { unique: [['token']] },
  conversion: { unique: [['siteId', 'externalOrderId']], defaults: () => ({ orderedAt: null, reversedAt: null }) },
};

const num = (v) => (v instanceof Date ? v.getTime() : typeof v === 'bigint' ? Number(v) : v);
const eq = (a, b) => (a == null && b == null) || num(a) === num(b);

function matches(row, where = {}) {
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return v.some((w) => matches(row, w));
    if (k === 'AND') return (Array.isArray(v) ? v : [v]).every((w) => matches(row, w));
    if (k === 'NOT') return !(Array.isArray(v) ? v : [v]).some((w) => matches(row, w));
    const x = row[k];
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v) return v.in.some((y) => eq(x, y));
      if ('not' in v) return v.not && typeof v.not === 'object' && !(v.not instanceof Date) ? !matches({ [k]: x }, { [k]: v.not }) : !eq(x, v.not);
      return Object.entries(v).every(([op, y]) => {
        if (op === 'gt') return x != null && num(x) > num(y);
        if (op === 'gte') return x != null && num(x) >= num(y);
        if (op === 'lt') return x != null && num(x) < num(y);
        if (op === 'lte') return x != null && num(x) <= num(y);
        if (op === 'contains') return typeof x === 'string' && x.toLowerCase().includes(String(y).toLowerCase());
        if (op === 'equals') return eq(x, y);
        if (op === 'mode') return true;
        throw new Error(`fakeDb: unsupported operator ${op}`);
      });
    }
    return eq(x, v);
  });
}

function createFakeDb() {
  const db = {};
  for (const t of Object.keys(TABLES)) db[t] = [];
  let seq = 0;
  let locked = Promise.resolve();

  const flatten = (where) => {
    const out = {};
    for (const [k, v] of Object.entries(where)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && k.includes('_') && !['in', 'not'].some((o) => o in v) && !/^(OR|AND|NOT)$/.test(k)) Object.assign(out, v);
      else out[k] = v;
    }
    return out;
  };
  const sortRows = (rows, orderBy) => {
    const list = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
    return [...rows].sort((a, b) => {
      for (const o of list) {
        const [[f, dir]] = Object.entries(o);
        const d = num(a[f]) > num(b[f]) ? 1 : num(a[f]) < num(b[f]) ? -1 : 0;
        if (d) return dir === 'desc' ? -d : d;
      }
      return 0;
    });
  };
  const withInclude = (name, row, include) => {
    const out = { ...row };
    for (const [rel, on] of Object.entries(include || {})) {
      const def = TABLES[name].relations?.[rel];
      if (def && on) out[rel] = db[def.table].find((r) => r.id === row[def.fk]) ? { ...db[def.table].find((r) => r.id === row[def.fk]) } : null;
    }
    return out;
  };
  const apply = (row, data) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && !(v instanceof Date) && 'increment' in v) row[k] = (row[k] || 0) + v.increment;
      else row[k] = v;
    }
  };

  function model(name) {
    const def = TABLES[name];
    const rows = () => db[name];
    return {
      findUnique: async ({ where, include }) => {
        const w = flatten(where);
        const r = rows().find((x) => matches(x, w));
        return r ? withInclude(name, r, include) : null;
      },
      findFirst: async ({ where = {}, orderBy, include } = {}) => {
        const r = sortRows(rows().filter((x) => matches(x, where)), orderBy)[0];
        return r ? withInclude(name, r, include) : null;
      },
      findMany: async ({ where = {}, orderBy, skip = 0, take, include } = {}) => {
        let list = sortRows(rows().filter((x) => matches(x, where)), orderBy).slice(skip);
        if (take != null) list = list.slice(0, take);
        return list.map((r) => withInclude(name, r, include));
      },
      count: async ({ where = {} } = {}) => rows().filter((x) => matches(x, where)).length,
      create: async ({ data }) => {
        const row = { ...(def.noId ? {} : { id: `${name}_${++seq}` }), createdAt: new Date(), ...(def.defaults ? def.defaults() : {}), ...data };
        for (const set of def.unique || []) {
          if (set.every((f) => row[f] != null) && rows().some((r) => set.every((f) => eq(r[f], row[f])))) throw Object.assign(new Error(`Unique constraint failed on ${set.join(',')}`), { code: 'P2002' });
        }
        rows().push(row);
        return { ...row };
      },
      update: async ({ where, data }) => {
        const r = rows().find((x) => matches(x, flatten(where)));
        if (!r) throw Object.assign(new Error('Record not found'), { code: 'P2025' });
        apply(r, data);
        return { ...r };
      },
      updateMany: async ({ where = {}, data }) => {
        const hit = rows().filter((x) => matches(x, where));
        hit.forEach((r) => apply(r, data));
        return { count: hit.length };
      },
      upsert: async ({ where, create, update }) => {
        const r = rows().find((x) => matches(x, flatten(where)));
        if (r) { apply(r, update); return { ...r }; }
        const row = { createdAt: new Date(), ...create }; rows().push(row); return { ...row };
      },
      delete: async ({ where }) => {
        const i = rows().findIndex((x) => matches(x, flatten(where)));
        if (i < 0) throw Object.assign(new Error('Record not found'), { code: 'P2025' });
        return rows().splice(i, 1)[0];
      },
      groupBy: async ({ by, where = {}, _sum, _count }) => {
        const groups = new Map();
        for (const r of rows().filter((x) => matches(x, where))) {
          const key = by.map((f) => String(r[f])).join('|');
          const g = groups.get(key) ?? { ...Object.fromEntries(by.map((f) => [f, r[f]])), _sum: {}, _count: { _all: 0 } };
          for (const f of Object.keys(_sum || {})) g._sum[f] = (g._sum[f] ?? 0) + (num(r[f]) ?? 0);
          g._count._all++;
          groups.set(key, g);
        }
        return [...groups.values()];
      },
      aggregate: async ({ where = {}, _sum }) => {
        const hit = rows().filter((x) => matches(x, where));
        return { _sum: Object.fromEntries(Object.keys(_sum || {}).map((f) => [f, hit.length ? hit.reduce((n, r) => n + (num(r[f]) ?? 0), 0) : null])), _count: { _all: hit.length } };
      },
    };
  }

  const prisma = { $queryRaw: async () => [] };
  for (const t of Object.keys(TABLES)) prisma[t] = model(t);
  prisma.$transaction = async (fn) => {
    const prev = locked;
    let release;
    locked = new Promise((r) => (release = r));
    await prev;
    const snapshot = structuredClone(db);
    try {
      return await fn(prisma);
    } catch (err) {
      for (const t of Object.keys(db)) db[t] = snapshot[t]; // roll everything back
      throw err;
    } finally {
      release();
    }
  };

  return {
    prisma,
    db,
    reset() { for (const t of Object.keys(db)) db[t].length = 0; seq = 0; },
    install() {
      const p = require.resolve('../../dist/db');
      require.cache[p] = { id: p, filename: p, loaded: true, exports: { prisma } };
    },
  };
}

module.exports = { createFakeDb };
