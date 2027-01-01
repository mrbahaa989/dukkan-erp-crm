// Firebase Cloud Sync & Backup module for Dukkan ERP (zero-build CDN ESM v11.4.0)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

let app = null;
let auth = null;
let db = null;
let config = null;
let initPromise = null;
let currentUser = null;
const listeners = new Set();
let autoTimer = null;
let autoSyncInFlight = false;
let autoSyncState = {
  enabled: false,
  intervalMin: 15,
  lastRunAt: '',
  lastWritten: 0,
  lastSkipped: 0,
  lastError: '',
  quotaPaused: false,
};

function autoCfgKey(uid = currentUser?.uid || 'anon') {
  const tenantSlug = (window.DK_TENANT_SLUG || 'default').replace(/[^a-z0-9_-]/gi, '');
  return `dukkan_cloud_autosync_${uid}_${tenantSlug || 'default'}`;
}

function loadAutoSyncConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(autoCfgKey()) || '{}');
    const interval = [15, 30, 60].includes(Number(raw.intervalMin)) ? Number(raw.intervalMin) : 15;
    autoSyncState = {
      ...autoSyncState,
      enabled: Boolean(raw.enabled),
      intervalMin: interval,
      lastRunAt: typeof raw.lastRunAt === 'string' ? raw.lastRunAt : '',
      lastWritten: Number(raw.lastWritten) || 0,
      lastSkipped: Number(raw.lastSkipped) || 0,
      lastError: typeof raw.lastError === 'string' ? raw.lastError : '',
      quotaPaused: Boolean(raw.quotaPaused),
    };
  } catch {
    // ignore storage read errors
  }
  return { ...autoSyncState };
}

function saveAutoSyncConfig() {
  try {
    localStorage.setItem(autoCfgKey(), JSON.stringify(autoSyncState));
  } catch {
    // ignore storage quota errors
  }
}

function isQuotaError(err) {
  const msg = String(err?.message || err || '');
  return /quota|resource[-_ ]exhausted|free daily/i.test(msg);
}

function stopAutoTimer() {
  if (autoTimer) {
    clearInterval(autoTimer);
    autoTimer = null;
  }
}

function scheduleAutoTimer() {
  stopAutoTimer();
  if (!autoSyncState.enabled || autoSyncState.quotaPaused || !currentUser || !currentUser.emailVerified) return;
  const ms = Math.max(15, Number(autoSyncState.intervalMin) || 15) * 60 * 1000;
  autoTimer = setInterval(() => {
    runScheduledDeltaSync().catch(() => { /* handled inside */ });
  }, ms);
}

async function runScheduledDeltaSync() {
  if (autoSyncInFlight) return null;
  if (!autoSyncState.enabled || autoSyncState.quotaPaused) return null;
  if (!currentUser || !currentUser.emailVerified) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  if (typeof document !== 'undefined' && document.hidden) return null;

  autoSyncInFlight = true;
  try {
    const res = await syncNow('مزامنة تفاضلية تلقائية مجدولة', { forceFull: false });
    autoSyncState.lastRunAt = new Date().toISOString();
    autoSyncState.lastWritten = Number(res?.writtenCount) || 0;
    autoSyncState.lastSkipped = Number(res?.skippedUnchanged) || 0;
    autoSyncState.lastError = '';
    autoSyncState.quotaPaused = false;
    saveAutoSyncConfig();
    notify();
    return res;
  } catch (e) {
    autoSyncState.lastError = String(e?.message || e || 'تعذرت المزامنة التلقائية');
    if (isQuotaError(e)) {
      autoSyncState.quotaPaused = true;
      stopAutoTimer();
    }
    saveAutoSyncConfig();
    notify();
    return null;
  } finally {
    autoSyncInFlight = false;
  }
}

function getAutoSyncConfig() {
  if (currentUser) loadAutoSyncConfig();
  return { ...autoSyncState, running: autoSyncInFlight };
}

function setAutoSyncConfig({ enabled, intervalMin, resetQuotaPause } = {}) {
  if (typeof enabled === 'boolean') autoSyncState.enabled = enabled;
  if ([15, 30, 60].includes(Number(intervalMin))) autoSyncState.intervalMin = Number(intervalMin);
  if (resetQuotaPause || enabled === true) {
    autoSyncState.quotaPaused = false;
    autoSyncState.lastError = '';
  }
  saveAutoSyncConfig();
  scheduleAutoTimer();
  notify();
  return { ...autoSyncState, running: autoSyncInFlight };
}

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          displayName: p.displayName,
          email: p.email,
          photoUrl: p.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(error?.message || 'تعذر الاتصال بالسحابة');
}

function notify() {
  const st = getState();
  for (const fn of listeners) {
    try { fn(st); } catch { /* ignore */ }
  }
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firebase configuration appears offline. Please check network/config.');
    }
  }
}

async function ensureInit() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('ملف إعداد السحابة غير متوفر');
    config = await res.json();
    app = initializeApp(config);
    auth = getAuth(app);
    // Explicitly pass provisioned database ID (never default).
    db = config.firestoreDatabaseId
      ? getFirestore(app, config.firestoreDatabaseId)
      : getFirestore(app);
    onAuthStateChanged(auth, (u) => {
      currentUser = u;
      if (u) {
        loadAutoSyncConfig();
        scheduleAutoTimer();
      } else {
        stopAutoTimer();
      }
      notify();
    });
    await testConnection();
    return { app, auth, db };
  })().catch((err) => {
    initPromise = null;
    throw err;
  });
  return initPromise;
}

function getState() {
  return {
    initialized: Boolean(db),
    signedIn: Boolean(currentUser),
    emailVerified: Boolean(currentUser?.emailVerified),
    uid: currentUser?.uid || null,
    displayName: currentUser?.displayName || '',
    email: currentUser?.email || '',
    projectId: config?.projectId || '',
    databaseId: config?.firestoreDatabaseId || '',
    autoSync: { ...autoSyncState, running: autoSyncInFlight },
  };
}

async function signIn() {
  await ensureInit();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  currentUser = cred.user;
  notify();
  return getState();
}

async function signOut() {
  await ensureInit();
  stopAutoTimer();
  await fbSignOut(auth);
  currentUser = null;
  notify();
  return getState();
}

function fnv1aHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36) + ':' + str.length.toString(36);
}

function loadHashCache(uid) {
  const tenantSlug = (window.DK_TENANT_SLUG || 'default').replace(/[^a-z0-9_-]/gi, '');
  const key = `dukkan_cloud_hashes_${uid}_${tenantSlug || 'default'}`;
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '{}');
    return { key, map: parsed && typeof parsed === 'object' ? parsed : {} };
  } catch {
    return { key, map: {} };
  }
}

function saveHashCache(key, map) {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

async function syncNow(label = 'مزامنة يدوية من دكان', opts = {}) {
  await ensureInit();
  if (!currentUser) throw new Error('سجّل الدخول بحساب Google أولاً');
  if (!currentUser.emailVerified) throw new Error('يرجى التحقق من البريد الإلكتروني لحساب Google أولاً');

  const forceFull = Boolean(opts && opts.forceFull);
  const uid = currentUser.uid;
  const tenantBase = window.DK_TENANT_BASE || (window.DK_TENANT_SLUG ? `/t/${window.DK_TENANT_SLUG}` : '');
  const resp = await fetch(`${tenantBase}/api/cloud/export-summary`);
  if (!resp.ok) throw new Error('تعذر قراءة ملخص بيانات المتجر');
  const payload = await resp.json();
  const snap = payload.snapshot || {};
  const storePath = `stores/${uid}`;
  const storeRef = doc(db, 'stores', uid);
  const hashCache = loadHashCache(uid);

  let exists = false;
  try {
    const existing = await getDoc(storeRef);
    exists = existing.exists();
  } catch (e) {
    handleFirestoreError(e, OperationType.GET, storePath);
  }

  const baseData = {
    businessName: String(snap.businessName || 'دكان').slice(0, 120),
    businessType: String(snap.businessType || 'general').slice(0, 40),
    currency: String(snap.currency || 'جنيه').slice(0, 20),
    productsCount: Math.max(0, Math.floor(Number(snap.productsCount) || 0)),
    salesCount: Math.max(0, Math.floor(Number(snap.salesCount) || 0)),
    customersCount: Math.max(0, Math.floor(Number(snap.customersCount) || 0)),
    todayRevenue: Number(snap.todayRevenue) || 0,
    monthRevenue: Number(snap.monthRevenue) || 0,
    monthProfit: Number(snap.monthProfit) || 0,
    inventoryValue: Number(snap.inventoryValue) || 0,
    avgRating: Math.min(5, Math.max(0, Number(snap.avgRating) || 0)),
    ratingsCount: Math.max(0, Math.floor(Number(snap.ratingsCount) || 0)),
    version: '1.9.0',
    updatedAt: serverTimestamp(),
  };

  try {
    if (exists) {
      await updateDoc(storeRef, baseData);
    } else {
      await setDoc(storeRef, {
        ownerId: uid,
        ...baseData,
        createdAt: serverTimestamp(),
      });
    }
  } catch (e) {
    handleFirestoreError(e, exists ? OperationType.UPDATE : OperationType.CREATE, storePath);
  }

  const safeId = (raw, fallback) => String(raw || fallback).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || fallback;
  const products = Array.isArray(payload.products) ? payload.products.slice(0, 80) : [];
  const sales = Array.isArray(payload.sales) ? payload.sales.slice(0, 60) : [];
  const parties = Array.isArray(payload.parties) ? payload.parties.slice(0, 80) : [];
  const expenses = Array.isArray(payload.expenses) ? payload.expenses.slice(0, 50) : [];

  let totalWritten = 0;
  let totalSkipped = 0;

  const commitChunked = async (subCol, items, mapDoc, updateFields) => {
    const existingIds = new Set();
    try {
      const snapExisting = await getDocs(
        query(collection(db, 'stores', uid, subCol), where('ownerId', '==', uid), limit(100))
      );
      for (const d of snapExisting.docs) existingIds.add(d.id);
    } catch (e) {
      handleFirestoreError(e, OperationType.LIST, `${storePath}/${subCol}`);
    }

    const colHashes = (!forceFull && hashCache.map[subCol] && typeof hashCache.map[subCol] === 'object')
      ? { ...hashCache.map[subCol] }
      : {};
    const pendingWrites = [];
    let skipped = 0;

    for (const item of items) {
      const { id, docData } = mapDoc(item);
      const sig = fnv1aHash(JSON.stringify(docData));
      const alreadyExists = existingIds.has(id);
      if (!forceFull && alreadyExists && colHashes[id] === sig) {
        skipped++;
        continue;
      }
      pendingWrites.push({ id, docData, sig, alreadyExists });
    }

    for (let i = 0; i < pendingWrites.length; i += 40) {
      const batch = writeBatch(db);
      const chunk = pendingWrites.slice(i, i + 40);
      for (const entry of chunk) {
        const ref = doc(db, 'stores', uid, subCol, entry.id);
        if (entry.alreadyExists) {
          // Strict mutable-only update matching firestore.rules affectedKeys().hasOnly(...)
          const patch = { updatedAt: serverTimestamp() };
          for (const key of updateFields) {
            if (key in entry.docData) patch[key] = entry.docData[key];
          }
          batch.update(ref, patch);
        } else {
          batch.set(ref, {
            ownerId: uid,
            ...entry.docData,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
      try {
        await batch.commit();
        for (const entry of chunk) colHashes[entry.id] = entry.sig;
        totalWritten += chunk.length;
      } catch (e) {
        handleFirestoreError(e, OperationType.WRITE, `${storePath}/${subCol}`);
      }
    }

    totalSkipped += skipped;
    hashCache.map[subCol] = colHashes;
    saveHashCache(hashCache.key, hashCache.map);
  };

  if (products.length) {
    await commitChunked(
      'products',
      products,
      (p) => {
        const pid = safeId(p.productId, 'item');
        return {
          id: pid,
          docData: {
            productId: pid,
            name: String(p.name || 'منتج').slice(0, 160),
            category: String(p.category || '').slice(0, 60),
            unit: String(p.unit || '').slice(0, 40),
            price: Math.max(0, Number(p.price) || 0),
            cost: Math.max(0, Number(p.cost) || 0),
            stock: Number(p.stock) || 0,
            minStock: Math.max(0, Number(p.minStock) || 0),
            active: p.active !== false,
          },
        };
      },
      ['name', 'category', 'unit', 'price', 'cost', 'stock', 'minStock', 'active']
    );
  }

  if (sales.length) {
    await commitChunked(
      'sales',
      sales,
      (s) => {
        const sid = safeId(s.saleId, 'sale');
        return {
          id: sid,
          docData: {
            saleId: sid,
            no: Math.max(0, Math.floor(Number(s.no) || 0)),
            customer: String(s.customer || 'عميل نقدي').slice(0, 120),
            method: String(s.method || 'cash').slice(0, 24),
            itemsCount: Math.max(0, Math.floor(Number(s.itemsCount) || 0)),
            subtotal: Math.max(0, Number(s.subtotal) || 0),
            discount: Math.max(0, Number(s.discount) || 0),
            tax: Math.max(0, Number(s.tax) || 0),
            total: Math.max(0, Number(s.total) || 0),
            refunded: Boolean(s.refunded),
            issuedAt: String(s.issuedAt || '').slice(0, 40),
          },
        };
      },
      ['customer', 'method', 'itemsCount', 'subtotal', 'discount', 'tax', 'total', 'refunded', 'issuedAt']
    );
  }

  if (parties.length) {
    await commitChunked(
      'parties',
      parties,
      (pt) => {
        const id = safeId(pt.partyId, 'party');
        return {
          id,
          docData: {
            partyId: id,
            type: pt.type === 'supplier' ? 'supplier' : 'customer',
            name: String(pt.name || 'طرف').slice(0, 120),
            phone: String(pt.phone || '').slice(0, 40),
            balance: Number(pt.balance) || 0,
            points: Math.max(0, Math.floor(Number(pt.points) || 0)),
          },
        };
      },
      ['type', 'name', 'phone', 'balance', 'points']
    );
  }

  if (expenses.length) {
    await commitChunked(
      'expenses',
      expenses,
      (ex) => {
        const id = safeId(ex.expenseId, 'exp');
        return {
          id,
          docData: {
            expenseId: id,
            category: String(ex.category || 'عام').slice(0, 60),
            note: String(ex.note || '').slice(0, 200),
            method: String(ex.method || 'cash').slice(0, 24),
            amount: Math.max(0, Number(ex.amount) || 0),
            expenseDate: String(ex.expenseDate || '').slice(0, 40),
          },
        };
      },
      ['category', 'note', 'method', 'amount', 'expenseDate']
    );
  }

  const totalCount = products.length + sales.length + parties.length + expenses.length;

  // Record backup entry
  const backupId = `bk_${Date.now()}`;
  const backupPath = `${storePath}/backups/${backupId}`;
  try {
    await setDoc(doc(db, 'stores', uid, 'backups', backupId), {
      ownerId: uid,
      label: String(label || 'مزامنة سحابية').slice(0, 120),
      summaryNote: `مبيعات الشهر: ${baseData.monthRevenue} ${baseData.currency} · كُتب ${totalWritten} / تخطي ${totalSkipped} غير متغير`.slice(0, 300),
      productsCount: baseData.productsCount,
      salesCount: baseData.salesCount,
      createdAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.CREATE, backupPath);
  }

  return {
    ok: true,
    syncedProducts: products.length,
    syncedSales: sales.length,
    syncedParties: parties.length,
    syncedExpenses: expenses.length,
    writtenCount: totalWritten,
    skippedUnchanged: totalSkipped,
    totalCount,
    backupId,
    snapshot: baseData,
  };
}

async function listBackups() {
  await ensureInit();
  if (!currentUser) return [];
  const uid = currentUser.uid;
  const colPath = `stores/${uid}/backups`;
  try {
    const q = query(
      collection(db, 'stores', uid, 'backups'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        label: x.label || 'نسخة سحابية',
        summaryNote: x.summaryNote || '',
        productsCount: x.productsCount || 0,
        salesCount: x.salesCount || 0,
        createdAt: x.createdAt?.toDate ? x.createdAt.toDate().toISOString() : '',
      };
    });
  } catch {
    // Fallback without orderBy if composite index not yet created
    try {
      const q2 = query(collection(db, 'stores', uid, 'backups'), where('ownerId', '==', uid), limit(20));
      const snap2 = await getDocs(q2);
      return snap2.docs.map((d) => {
        const x = d.data();
        return {
          id: d.id,
          label: x.label || 'نسخة سحابية',
          summaryNote: x.summaryNote || '',
          productsCount: x.productsCount || 0,
          salesCount: x.salesCount || 0,
          createdAt: x.createdAt?.toDate ? x.createdAt.toDate().toISOString() : '',
        };
      }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    } catch (e2) {
      handleFirestoreError(e2, OperationType.LIST, colPath);
      return [];
    }
  }
}

async function runDiagnostics() {
  await ensureInit();
  if (!currentUser) throw new Error('سجّل الدخول بحساب Google أولاً لتشغيل فحص Firestore الحقيقي');
  if (!currentUser.emailVerified) throw new Error('حساب Google غير موثّق البريد الإلكتروني');
  const uid = currentUser.uid;
  const steps = [];
  const storeRef = doc(db, 'stores', uid);
  const storePath = `stores/${uid}`;
  let storeExisted = false;

  // 1. Read store root doc
  try {
    const snap = await getDoc(storeRef);
    storeExisted = snap.exists();
    steps.push({ step: 'قراءة مستند المتجر (GET)', ok: true, detail: storeExisted ? 'موجود ومتاح' : 'غير موجود بعد (سيُنشأ عند أول مزامنة)' });
  } catch (e) {
    steps.push({ step: 'قراءة مستند المتجر (GET)', ok: false, detail: e?.message || 'رفض الصلاحية' });
    return { ok: false, projectId: config?.projectId, databaseId: config?.firestoreDatabaseId, steps };
  }

  // 2. Ensure root exists temporarily only if missing, then test write/read/delete on backups probe
  const probeId = `probe_${Date.now()}`;
  const probeRef = doc(db, 'stores', uid, 'backups', probeId);
  const { deleteDoc } = await import('https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js');
  try {
    if (!storeExisted) {
      await setDoc(storeRef, {
        ownerId: uid,
        businessName: 'فحص اتصال دكان',
        businessType: 'general',
        currency: 'جنيه',
        productsCount: 0,
        salesCount: 0,
        customersCount: 0,
        version: '1.9.0',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await setDoc(probeRef, {
      ownerId: uid,
      label: 'فحص اتصال Firebase',
      summaryNote: 'مستند فحص مؤقت يُحذف تلقائيًا',
      productsCount: 0,
      salesCount: 0,
      createdAt: serverTimestamp(),
    });
    steps.push({ step: 'كتابة مستند فحص (CREATE)', ok: true, detail: probeId });
  } catch (e) {
    steps.push({ step: 'كتابة مستند فحص (CREATE)', ok: false, detail: e?.message || 'فشلت الكتابة' });
    return { ok: false, projectId: config?.projectId, databaseId: config?.firestoreDatabaseId, steps };
  }

  try {
    const check = await getDoc(probeRef);
    steps.push({ step: 'قراءة مستند الفحص (READ)', ok: check.exists(), detail: check.exists() ? 'تم التحقق' : 'المستند غير موجود' });
  } catch (e) {
    steps.push({ step: 'قراءة مستند الفحص (READ)', ok: false, detail: e?.message || 'فشلت القراءة' });
  }

  try {
    await deleteDoc(probeRef);
    steps.push({ step: 'حذف مستند الفحص (DELETE)', ok: true, detail: 'تم التنظيف' });
  } catch (e) {
    steps.push({ step: 'حذف مستند الفحص (DELETE)', ok: false, detail: e?.message || 'فشل الحذف' });
  }

  // 3. Test list query matching rules
  try {
    await getDocs(query(collection(db, 'stores', uid, 'backups'), where('ownerId', '==', uid), limit(5)));
    steps.push({ step: 'استعلام قائمة النسخ (LIST)', ok: true, detail: 'القواعد تسمح بالاستعلام المقيد بالمالك' });
  } catch (e) {
    steps.push({ step: 'استعلام قائمة النسخ (LIST)', ok: false, detail: e?.message || 'فشل الاستعلام' });
  }

  const allOk = steps.every((s) => s.ok);
  return {
    ok: allOk,
    projectId: config?.projectId || '',
    databaseId: config?.firestoreDatabaseId || '',
    storePath,
    steps,
  };
}

window.DKCloud = {
  init: ensureInit,
  signIn,
  signOut,
  syncNow,
  listBackups,
  runDiagnostics,
  getAutoSyncConfig,
  setAutoSyncConfig,
  runScheduledDeltaSync,
  getState,
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
