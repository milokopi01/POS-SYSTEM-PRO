/* =========================================================================
   UNIVERSAL POS 3D PRO v4.0 — JUALAN + BELIAN STOK + INVOIS/LO + SAAS
   - Master Admin: jana URL kedai & kawal langganan
   - Owner Kedai: kata laluan unik bagi setiap URL kedai (Auto / Manual)
   ========================================================================= */

const urlParams = new URLSearchParams(window.location.search);
// Link pendek /POS-SYSTEM-PRO/KOD-KEDAI — kod dibaca dari alamat, URL kekal pendek
const _pathParts = window.location.pathname.split('/').filter(Boolean);
const _pathCode = (_pathParts[_pathParts.length - 1] || '').toUpperCase();
const PATH_SHOP_CODE = (_pathCode && _pathCode !== 'POS-SYSTEM-PRO' && _pathCode !== 'INDEX.HTML' && _pathCode !== 'PEMILIK')
  ? _pathCode : '';
const CURRENT_SHOP_ID = (urlParams.get('kedai') || PATH_SHOP_CODE || 'DEMO01').trim().toUpperCase();
const INITIAL_MODE = (urlParams.get('mod') || '').trim().toLowerCase();
const STORAGE_KEY = 'UNIVERSAL_POS_3D_V3_' + CURRENT_SHOP_ID;
const MASTER_ADMIN_PASS = '101010';

const IS_CLOUD_ENABLED = typeof WEB_APP_URL === 'string' && WEB_APP_URL.startsWith('https://script.google.com/');

const DEFAULT_PRODUCTS = [
  { id: 'P001', barcode: '8880001', name: 'Nasi Lemak Ayam', category: 'Makanan', costPrice: 4.50, price: 9.50, stock: 50, minStock: 10, icon: '🍛' },
  { id: 'P002', barcode: '8880002', name: 'Teh Tarik Kaw', category: 'Minuman', costPrice: 1.00, price: 3.00, stock: 100, minStock: 15, icon: '☕' },
  { id: 'P003', barcode: '9556001', name: 'Air Mineral 500ml', category: 'Runcit', costPrice: 0.80, price: 1.50, stock: 120, minStock: 20, icon: '💧' },
  { id: 'P004', barcode: '9556002', name: 'Minyak Masak 1kg', category: 'Runcit', costPrice: 5.80, price: 6.90, stock: 30, minStock: 8, icon: '🧴' },
  { id: 'P005', barcode: '7770001', name: 'Baju T-Shirt Cotton', category: 'Pakaian', costPrice: 15.00, price: 35.00, stock: 25, minStock: 5, icon: '👕' },
  { id: 'P006', barcode: '6660001', name: 'Minyak Enjin 4T 1L', category: 'Servis', costPrice: 22.00, price: 38.00, stock: 18, minStock: 5, icon: '🛢️' }
];

const DEFAULT_STATE = {
  settings: {
    shopId: CURRENT_SHOP_ID,
    shopName: 'KEDAI UNIVERSAL DEMO PRO',
    shopType: 'UNIVERSAL',
    shopAddress: 'No. 12, Jalan Utama, Selama, Perak',
    shopPhone: '012-3456789',
    paperSize: '80',
    taxRate: 0,
    serviceRate: 0,
    tableCount: 12,
    receiptFooter: 'Terima kasih! Sila datang lagi.',
    regNo: '',
    shopEmail: '',
    bankName: '',
    bankAccount: '',
    bankHolder: '',
    invoicePrefix: 'INV',
    paymentTermsDays: 30,
    signatoryName: '',
    signatoryTitle: 'Pengurus / Pemilik Perniagaan',
    navHidden: [],
    staff: [],
    ownerPassword: '888888',
    qrImage: '',
    isSetupDone: true
  },
  products: DEFAULT_PRODUCTS,
  purchases: [],
  tables: {},
  kdsOrders: [],
  sales: [],
  invoices: [],
  customers: []
};

let state = loadLocalState();
let activeCategory = 'Semua';
let activeTable = null;
let cart = [];
let purchaseCart = [];
let selectedPaymentMethod = 'Tunai';

// Kawalan Akses Berasingan: Owner Kedai vs Master Admin
let isOwnerUnlocked = false;
let isMasterUnlocked = false;
let pendingAuthMode = 'owner'; // 'owner' | 'master'
let pendingAuthCallback = null;

let selectedTableForModal = null;
let passGenMode = 'auto';
let lastGeneratedLinksText = '';
let lastGeneratedPhone = '';

// --- Storage ---
function loadLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}), shopId: CURRENT_SHOP_ID },
      invoices: Array.isArray(parsed.invoices) ? parsed.invoices : [],
      customers: Array.isArray(parsed.customers) ? parsed.customers : []
    };
  } catch (e) {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveLocalState() {
  state._savedAt = Date.now();
  if (Array.isArray(state.sales) && state.sales.length > 1000) state.sales = state.sales.slice(0, 1000);
  if (Array.isArray(state.purchases) && state.purchases.length > 500) state.purchases = state.purchases.slice(0, 500);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
  if (typeof idbSet === 'function') idbSet(STORAGE_KEY, state);
}

// --- Cloud API ---
function setSyncStatus(mode, text) {
  const pill = document.getElementById('syncStatusPill');
  pill.className = 'sync-pill ' + mode;
  pill.textContent = text;
}

async function apiGet(params) {
  if (!IS_CLOUD_ENABLED) return null;
  const res = await fetch(`${WEB_APP_URL}?${new URLSearchParams(params).toString()}`);
  return await res.json();
}

async function apiPost(payload) {
  if (!IS_CLOUD_ENABLED) return null;
  const res = await fetch(WEB_APP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ shopId: CURRENT_SHOP_ID, token: (typeof shopToken === 'function' ? shopToken() : ''), ...payload })
  });
  return await res.json();
}


// =========================================================================
// v4.4 — ENJIN OFFLINE-FIRST: queue IndexedDB + auto-upload senyap
// Juruwang tidak pernah menunggu rangkaian. Semua transaksi disimpan
// dalam peranti dahulu, kemudian dihantar berkumpulan di latar belakang
// sebaik internet kembali. Tiada toast mengganggu, hanya pill status kecil.
// =========================================================================
const DEVICE_ID = (() => {
  try {
    let id = localStorage.getItem('POS_DEVICE_ID');
    if (!id) { id = Math.random().toString(36).slice(2, 6).toUpperCase(); localStorage.setItem('POS_DEVICE_ID', id); }
    return id;
  } catch (_) { return 'DEV1'; }
})();
function uniqueId(prefix) {
  return prefix + '-' + DEVICE_ID + '-' + Date.now().toString(36).toUpperCase() +
    Math.random().toString(36).slice(2, 6).toUpperCase();
}

// --- IndexedDB (storan besar untuk offline lama) + sandaran localStorage ---
const IDB_NAME = 'universal-pos-offline-v44';
function idbOpen() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('no idb'));
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbSet(key, value) {
  try {
    const db = await idbOpen();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (_) {}
}
async function idbGet(key) {
  try {
    const db = await idbOpen();
    const val = await new Promise((resolve, reject) => {
      const req = db.transaction('kv', 'readonly').objectStore('kv').get(key);
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    db.close();
    return val;
  } catch (_) { return undefined; }
}

// --- Queue keluar (outbox) ---
const QUEUE_KEY = 'POS_OUTBOX_' + CURRENT_SHOP_ID;
let outbox = [];
try { outbox = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch (_) { outbox = []; }
let flushTimer = null;
let flushRunning = false;
let flushBackoff = 2000;
let lastCloudVersion = null;

function persistQueue() {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(outbox)); } catch (_) {}
  idbSet(QUEUE_KEY, outbox);
  updateSyncPill();
}
function updateSyncPill() {
  const pill = document.getElementById('syncStatusPill');
  if (!pill) return;
  if (!IS_CLOUD_ENABLED) { setSyncStatus('offline', '⚡ Mod Lokal'); return; }
  if (!navigator.onLine) {
    setSyncStatus('offline', outbox.length ? '⚠️ Offline · ' + outbox.length + ' menunggu' : '⚠️ Offline · data selamat');
  } else if (outbox.length) {
    setSyncStatus('', '☁️ Menyegerak ' + outbox.length + ' rekod…');
  } else {
    setSyncStatus('online', '☁️ Tersegerak');
  }
}

// Masukkan operasi ke queue; pulang serta-merta (juruwang tidak menunggu).
// coalesceKey: operasi sama diganti dengan yang terkini (cth tetapan, meja).
function queuePost(payload, coalesceKey) {
  const op = { opId: uniqueId('OP'), ts: Date.now(), payload };
  if (coalesceKey) {
    const idx = outbox.findIndex(o => o.coalesceKey === coalesceKey);
    if (idx >= 0) { op.opId = outbox[idx].opId; outbox[idx] = { ...op, coalesceKey }; }
    else outbox.push({ ...op, coalesceKey });
  } else {
    outbox.push(op);
  }
  persistQueue();
  scheduleFlush(600);
  return { ok: true, queued: true };
}
function scheduleFlush(delay) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flushOutbox, delay === undefined ? 600 : delay);
}

async function flushOutbox() {
  if (flushRunning || !outbox.length || !IS_CLOUD_ENABLED) { updateSyncPill(); return; }
  if (!navigator.onLine) { updateSyncPill(); scheduleFlush(15000); return; }
  flushRunning = true;
  updateSyncPill();
  try {
    while (outbox.length) {
      const batch = [];
      let batchBytes = 0;
      for (const op of outbox) {
        const size = JSON.stringify(op.payload).length;
        if (batch.length && (batch.length >= 50 || batchBytes + size > 900000)) break;
        batch.push(op); batchBytes += size;
      }
      const res = await apiPost({
        action: 'syncBatch',
        deviceId: DEVICE_ID,
        ops: batch.map(o => ({ opId: o.opId, ...o.payload }))
      });
      if (!res || !res.ok || !Array.isArray(res.acked)) throw new Error('sync gagal');
      const acked = new Set(res.acked);
      const before = outbox.length;
      outbox = outbox.filter(o => !acked.has(o.opId));
      persistQueue();
      if (outbox.length === before) throw new Error('tiada ack');
      if (res.version !== undefined) lastCloudVersion = res.version;
    }
    flushBackoff = 2000;
  } catch (_) {
    // Senyap: cuba lagi dengan backoff + jitter supaya 1000 peranti
    // tidak menyerang pelayan serentak bila internet kembali.
    flushBackoff = Math.min(flushBackoff * 2, 120000);
    scheduleFlush(flushBackoff + Math.random() * 5000);
  } finally {
    flushRunning = false;
    updateSyncPill();
  }
}

window.addEventListener('online', () => { flushBackoff = 2000; scheduleFlush(300); syncFromCloud(true); });
window.addEventListener('offline', updateSyncPill);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { scheduleFlush(300); }
});

// Muat queue + state dari IndexedDB (lebih besar daripada localStorage)
(async () => {
  const savedQueue = await idbGet(QUEUE_KEY);
  if (Array.isArray(savedQueue) && savedQueue.length > outbox.length) {
    const ids = new Set(outbox.map(o => o.opId));
    outbox = [...savedQueue.filter(o => !ids.has(o.opId)), ...outbox];
    persistQueue();
  }
  const savedState = await idbGet(STORAGE_KEY);
  if (savedState && savedState._savedAt && (!state._savedAt || savedState._savedAt > state._savedAt)) {
    state = {
      ...structuredClone(DEFAULT_STATE), ...savedState,
      settings: { ...DEFAULT_STATE.settings, ...(savedState.settings || {}), shopId: CURRENT_SHOP_ID },
      invoices: Array.isArray(savedState.invoices) ? savedState.invoices : [],
      customers: Array.isArray(savedState.customers) ? savedState.customers : []
    };
    refreshAllUI();
  }
  updateSyncPill();
  scheduleFlush(1000);
})();

async function syncFromCloud(silent = false) {
  if (!IS_CLOUD_ENABLED) {
    setSyncStatus('offline', '⚡ Mod Lokal (Belum Link Sheet)');
    return;
  }
  if (!navigator.onLine) { updateSyncPill(); return; }
  try {
    // Poll senyap: semak versi dahulu (murah), tarik data penuh hanya bila berubah.
    // Ini elak 1000 juruwang menarik data penuh setiap 15 saat.
    if (silent && lastCloudVersion !== null) {
      const v = await apiGet({ action: 'getVersion', shopId: CURRENT_SHOP_ID });
      if (v && v.ok && v.version === lastCloudVersion) { updateSyncPill(); return; }
    }
    if (!silent) setSyncStatus('', '⏳ Menyegerak...');
    const res = await apiGet({ action: 'getShopData', shopId: CURRENT_SHOP_ID });
    if (!res) return;

    if (res.notFound || res.suspended) {
      setSyncStatus('offline', '⛔ Disekat');
      const isPinOpen = document.getElementById('pinModal').classList.contains('open');
      const isInMaster = document.getElementById('masterView').classList.contains('active');
      if (!isMasterUnlocked && !isPinOpen && !isInMaster) {
        document.getElementById('lockoutMessage').textContent = res.error || 'Akses kedai disekat.';
        document.getElementById('lockoutModal').classList.add('open');
      }
      return;
    }

    if (res.ok) {
      if (res.version !== undefined) lastCloudVersion = res.version;
      const pending = typeof outbox !== 'undefined' ? outbox : [];
      const pendingActions = new Set(pending.map(o => o.payload.action));
      // Tetapan: jangan timpa tetapan tempatan yang belum terupload
      if (!pendingActions.has('saveSettings')) {
        state.settings = { ...state.settings, ...res.settings };
      }
      // Produk: data cloud, tetapi stok tempatan kekal untuk produk
      // yang transaksinya masih dalam queue offline.
      if (Array.isArray(res.products) && res.products.length > 0) {
        const pendingStockIds = new Set();
        pending.forEach(o => (o.payload.stockUpdates || []).forEach(u => pendingStockIds.add(String(u.id))));
        const localById = new Map((state.products || []).map(p => [String(p.id), p]));
        state.products = res.products.map(p => {
          const local = localById.get(String(p.id));
          return (local && pendingStockIds.has(String(p.id))) ? { ...p, stock: local.stock } : p;
        });
        // Produk tempatan baharu yang belum terupload kekal
        (state.products || []).forEach(p => {
          if (!res.products.some(cp => String(cp.id) === String(p.id)) &&
              pending.some(o => o.payload.action === 'saveProduct' && String(o.payload.product.id) === String(p.id))) {
            state.products.push(p);
          }
        });
      }
      // Jualan/belian: gabung ikut nombor unik — rekod offline tidak hilang
      const mergeBy = (local, cloud, key) => {
        const cloudKeys = new Set((cloud || []).map(x => String(x[key])));
        const localOnly = (local || []).filter(x => x[key] && !cloudKeys.has(String(x[key])));
        return [...localOnly, ...(cloud || [])];
      };
      state.sales = mergeBy(state.sales, res.sales, 'receiptNo');
      state.purchases = mergeBy(state.purchases, res.purchases, 'purchaseNo');
      state.invoices = mergeBy(state.invoices, res.invoices, 'invoiceId');
      state.customers = mergeBy(state.customers, res.customers, 'customerId');
      if (Array.isArray(res.auditLog)) state.auditLog = mergeBy(state.auditLog, res.auditLog, 'id').slice(0, 300);
      // Meja/KDS: kekalkan keadaan tempatan jika ada operasi meja belum terupload
      if (!pendingActions.has('saveTableAndKds') && !pendingActions.has('clearTable') && !pendingActions.has('completeKds')) {
        state.tables = res.tables || {};
        state.kdsOrders = res.kdsOrders || [];
      }
      saveLocalState();
      refreshAllUI();
      updateSyncPill();
      if (state.settings.isSetupDone === false) openSetupWizard();
    }
  } catch (_) {
    updateSyncPill();
  }
}

// --- Helpers ---
function playBeep(freq = 880, duration = 0.07) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch (_) {}
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('open');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => t.classList.remove('open'), 2800);
}

function formatRM(num) {
  return 'RM ' + (Number(num) || 0).toFixed(2);
}

function generateRandomPass(len = 6) {
  let out = '';
  for (let i = 0; i < len; i++) out += Math.floor(Math.random() * 10);
  return out;
}

// --- Penyesuaian Mod Universal (F&B vs Runcit/Butik/Bengkel) ---
function applyShopTypeUI() {
  const type = (state.settings.shopType || 'UNIVERSAL').toUpperCase();
  const isFnb = type === 'UNIVERSAL' || type === 'FNB';
  document.getElementById('headerShopType').textContent = type;
  document.getElementById('navWaiterBtn').style.display = isFnb ? 'inline-flex' : 'none';
  document.getElementById('navKdsBtn').style.display = isFnb ? 'inline-flex' : 'none';
  document.getElementById('sendToKitchenBtn').style.display = isFnb ? 'inline-flex' : 'none';
}

// --- Wizard Setup Pantas (Mesti Sahkan Password Owner) ---
function openSetupWizard() {
  document.getElementById('wizOwnerPass').value = '';
  document.getElementById('wizShopName').value = state.settings.shopName || '';
  document.getElementById('wizShopAddress').value = state.settings.shopAddress || '';
  document.getElementById('wizShopPhone').value = state.settings.shopPhone || '';
  document.getElementById('wizTableCount').value = state.settings.tableCount || 12;
  document.getElementById('setupWizardModal').classList.add('open');
}

document.getElementById('finishSetupBtn').addEventListener('click', async () => {
  const enteredPass = document.getElementById('wizOwnerPass').value.trim();
  if (enteredPass !== state.settings.ownerPassword && enteredPass !== MASTER_ADMIN_PASS) {
    playBeep(260, 0.18);
    return showToast('❌ Password Pemilik salah! Sila masukkan kata laluan URL kedai anda.');
  }

  state.settings.shopName = document.getElementById('wizShopName').value.trim() || state.settings.shopName;
  state.settings.shopAddress = document.getElementById('wizShopAddress').value.trim() || 'Malaysia';
  state.settings.shopPhone = document.getElementById('wizShopPhone').value.trim();
  state.settings.tableCount = Math.max(1, parseInt(document.getElementById('wizTableCount').value) || 12);
  state.settings.isSetupDone = true;
  isOwnerUnlocked = true;

  saveLocalState();
  document.getElementById('setupWizardModal').classList.remove('open');
  refreshAllUI();
  showToast('🎉 Setup kedai selesai & disahkan! Selamat berniaga!');
  queuePost({ action: 'saveSettings', settings: structuredClone(state.settings) }, 'settings');
});

// --- Navigation & Auth Gate ---
function requireAuth(mode, callback) {
  if (mode === 'master' && isMasterUnlocked) return callback();
  if (mode === 'owner' && (isOwnerUnlocked || isMasterUnlocked)) return callback();

  pendingAuthMode = mode;
  pendingAuthCallback = callback;
  document.getElementById('pinDisplay').value = '';

  if (mode === 'master') {
    document.getElementById('pinModalTitle').textContent = '🔐 Pengesahan Master Admin';
    document.getElementById('pinModalSubtitle').textContent = 'Masukkan kata laluan Master Admin untuk urus jualan app & jana link kedai.';
  } else {
    document.getElementById('pinModalTitle').textContent = `🔑 Kata Laluan Pemilik (${CURRENT_SHOP_ID})`;
    document.getElementById('pinModalSubtitle').textContent = 'Masukkan password khas URL kedai ini untuk edit produk, tetapan & belian stok.';
  }

  document.getElementById('pinModal').classList.add('open');
  setTimeout(() => document.getElementById('pinDisplay').focus(), 100);
}

function verifyPin() {
  const entered = document.getElementById('pinDisplay').value.trim();
  let ok = false;

  if (pendingAuthMode === 'master') {
    if (entered === MASTER_ADMIN_PASS) {
      isMasterUnlocked = true;
      if (typeof applyNavVisibility === 'function') setTimeout(applyNavVisibility, 0);
      ok = true;
    }
  } else {
    if (entered === state.settings.ownerPassword || entered === MASTER_ADMIN_PASS) {
      isOwnerUnlocked = true;
      ok = true;
    }
  }

  if (ok) {
    document.getElementById('pinModal').classList.remove('open');
    playBeep(1200, 0.08);
    showToast(pendingAuthMode === 'master' ? 'Akses Master Admin disahkan!' : 'Akses Pemilik Kedai disahkan!');
    if (pendingAuthCallback) {
      const fn = pendingAuthCallback;
      pendingAuthCallback = null;
      fn();
    }
  } else {
    playBeep(260, 0.18);
    showToast('❌ Kata laluan salah!');
    document.getElementById('pinDisplay').value = '';
  }
}

document.getElementById('adminNumpad').addEventListener('click', (e) => {
  const key = e.target.dataset.key;
  if (!key) return;
  const disp = document.getElementById('pinDisplay');
  if (key === 'C') disp.value = '';
  else if (key === 'OK') verifyPin();
  else disp.value += key;
});
document.getElementById('pinDisplay').addEventListener('keydown', e => e.key === 'Enter' && verifyPin());
document.getElementById('closePinModalBtn').addEventListener('click', () => document.getElementById('pinModal').classList.remove('open'));

function switchView(viewId) {
  document.querySelectorAll('.view-section').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  const target = document.getElementById(viewId);
  if (target) target.classList.add('active');

  const btn = document.querySelector(`.nav-btn[data-view="${viewId}"]`);
  if (btn) btn.classList.add('active');
  if (viewId === 'purchaseView') document.getElementById('openPurchaseNavBtn').classList.add('active');
  if (viewId === 'invoiceView') document.getElementById('openInvoiceNavBtn').classList.add('active');
  if (viewId === 'ownerView') document.getElementById('openOwnerNavBtn').classList.add('active');
  if (viewId === 'masterView') document.getElementById('openMasterNavBtn').classList.add('active');

  if (viewId === 'waiterView') renderTables();
  if (viewId === 'kdsView') renderKDS();
  if (viewId === 'purchaseView') renderPurchaseView();
  if (viewId === 'invoiceView') renderInvoiceView();
  if (viewId === 'reportView') { renderReports(); if (typeof renderFullReport === 'function') renderFullReport(); }
  if (viewId === 'ownerView') { renderOwnerPanel(); if (typeof loadBranchDashboard === 'function') loadBranchDashboard(); }
  if (viewId === 'masterView') {
    initMasterFormDefaults();
    loadSaasShopsList();
    if (typeof renderNavControl === 'function') { navHiddenDraft = null; renderNavControl(); }
    if (typeof renderStaffCard === 'function') renderStaffCard();
    if (typeof renderEinvoiceCard === 'function') renderEinvoiceCard();
    if (typeof renderBackupCard === 'function') renderBackupCard();
    if (typeof renderDuitnowCard === 'function') renderDuitnowCard();
  }
}

document.querySelectorAll('.nav-btn[data-view]').forEach(b => b.addEventListener('click', () => switchView(b.dataset.view)));
document.getElementById('openPurchaseNavBtn').addEventListener('click', () => requireAuth('owner', () => switchView('purchaseView')));
document.getElementById('openInvoiceNavBtn').addEventListener('click', () => requireAuth('owner', () => switchView('invoiceView')));
document.getElementById('openOwnerNavBtn').addEventListener('click', () => requireAuth('owner', () => switchView('ownerView')));
document.getElementById('openMasterNavBtn').addEventListener('click', () => requireAuth('master', () => switchView('masterView')));

document.getElementById('lockOwnerBtn').addEventListener('click', () => {
  isOwnerUnlocked = false;
  switchView('posView');
  showToast('Akses Pemilik Kedai dikunci.');
});
document.getElementById('lockMasterBtn').addEventListener('click', () => {
  isMasterUnlocked = false;
  if (typeof applyNavVisibility === 'function') applyNavVisibility();
  switchView('posView');
  showToast('Akses Master Admin dikunci.');
});

// --- Catalog & Cart (Jualan) ---
function renderCategories() {
  const cats = ['Semua', ...new Set(state.products.map(p => p.category || 'Umum'))];
  document.getElementById('categoryBar').innerHTML = cats.map(c =>
    `<button class="cat-pill ${c === activeCategory ? 'active' : ''}" onclick="selectCategory('${c.replace(/'/g, "\\'")}')">${c}</button>`
  ).join('');
}

window.selectCategory = function(cat) {
  activeCategory = cat;
  renderCategories();
  renderProducts();
};

function renderProducts() {
  const q = document.getElementById('barcodeSearchInput').value.trim().toLowerCase();
  const grid = document.getElementById('productGrid');
  const filtered = state.products.filter(p => {
    const matchCat = activeCategory === 'Semua' || p.category === activeCategory;
    const matchQ = !q || p.name.toLowerCase().includes(q) || (p.barcode || '').toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  if (!filtered.length) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--muted);padding:30px;font-weight:700;">Tiada produk ditemui.</div>`;
    return;
  }

  grid.innerHTML = filtered.map(p => `
    <div class="product-card" onclick="addToCart('${p.id}')">
      <div class="product-emoji">${p.icon || '📦'}</div>
      <div class="product-name">${p.name}</div>
      <div class="product-meta">
        <span class="product-price">${formatRM(p.price)}</span>
        <span class="stock-badge ${p.stock <= (p.minStock || 5) ? 'low' : ''}">Stok: ${p.stock}</span>
      </div>
    </div>
  `).join('');
}

window.addToCart = function(productId) {
  const prod = state.products.find(p => p.id === productId);
  if (!prod) return;
  if (prod.stock <= 0) {
    showToast(`Stok "${prod.name}" habis! Sila buat Belian Stok.`);
    playBeep(300, 0.14);
    return;
  }
  const existing = cart.find(c => c.id === prod.id);
  if (existing) existing.qty += 1;
  else cart.push({ id: prod.id, name: prod.name, costPrice: Number(prod.costPrice) || 0, price: Number(prod.price), qty: 1, note: '' });
  playBeep(940, 0.06);
  renderCart();
};

window.changeQty = function(idx, delta) {
  if (!cart[idx]) return;
  cart[idx].qty += delta;
  if (cart[idx].qty <= 0) cart.splice(idx, 1);
  renderCart();
};

window.updateItemNote = function(idx, val) {
  if (cart[idx]) cart[idx].note = val;
};

function calculateTotals() {
  const subtotal = cart.reduce((acc, it) => acc + it.price * it.qty, 0);
  const totalCost = cart.reduce((acc, it) => acc + (Number(it.costPrice) || 0) * it.qty, 0);
  const discount = Math.max(0, parseFloat(document.getElementById('discountInput').value) || 0);
  const afterDiscount = Math.max(0, subtotal - discount);
  const tax = afterDiscount * ((Number(state.settings.taxRate) || 0) / 100);
  const service = afterDiscount * ((Number(state.settings.serviceRate) || 0) / 100);
  const grandTotal = afterDiscount + tax + service;
  const profit = afterDiscount - totalCost;
  return { subtotal, totalCost, discount, tax, service, grandTotal, profit };
}

function renderCart() {
  document.getElementById('activeOrderLabel').textContent = activeTable ? `🍽️ Pesanan Aktif: ${activeTable}` : '🛍️ Jualan Kaunter / Walk-In';
  const list = document.getElementById('cartList');
  if (!cart.length) {
    list.innerHTML = `<div class="cart-empty">Troli kosong.<br>Imbas kod bar atau sentuh produk untuk mula.</div>`;
  } else {
    list.innerHTML = cart.map((item, idx) => `
      <div class="cart-item">
        <div class="cart-item-top">
          <div>
            <div class="cart-item-title">${item.name}</div>
            <div class="cart-item-sub">${formatRM(item.price)} x ${item.qty}</div>
          </div>
          <strong style="color:#0369a1;">${formatRM(item.price * item.qty)}</strong>
        </div>
        <div class="cart-item-controls">
          <div class="qty-group">
            <button class="qty-btn" onclick="changeQty(${idx}, -1)">-</button>
            <strong style="min-width:22px;text-align:center;">${item.qty}</strong>
            <button class="qty-btn" onclick="changeQty(${idx}, 1)">+</button>
          </div>
          <input type="text" class="note-input" placeholder="Nota item..." value="${item.note || ''}" onchange="updateItemNote(${idx}, this.value)" />
        </div>
      </div>
    `).join('');
  }

  const t = calculateTotals();
  document.getElementById('sumSubtotal').textContent = formatRM(t.subtotal);
  document.getElementById('labelTax').textContent = `SST (${state.settings.taxRate}%)`;
  document.getElementById('sumTax').textContent = formatRM(t.tax);
  document.getElementById('labelService').textContent = `Caj Perkhidmatan (${state.settings.serviceRate}%)`;
  document.getElementById('sumService').textContent = formatRM(t.service);
  document.getElementById('sumGrandTotal').textContent = formatRM(t.grandTotal);
}

document.getElementById('barcodeSearchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const code = e.target.value.trim();
    if (!code) return;
    const exact = state.products.find(p => (p.barcode || '').toLowerCase() === code.toLowerCase());
    if (exact) { addToCart(exact.id); e.target.value = ''; renderProducts(); }
  }
});
document.getElementById('barcodeSearchInput').addEventListener('input', renderProducts);
document.getElementById('clearSearchBtn').addEventListener('click', () => { document.getElementById('barcodeSearchInput').value = ''; renderProducts(); });
document.getElementById('discountInput').addEventListener('input', renderCart);
document.getElementById('clearCartBtn').addEventListener('click', () => { cart = []; document.getElementById('discountInput').value = 0; renderCart(); });
document.getElementById('switchWalkInBtn').addEventListener('click', () => { activeTable = null; cart = []; document.getElementById('discountInput').value = 0; renderCart(); });

// =========================================================================
// MODUL PEMBELIAN STOK (STOCK PURCHASE / RESTOCK)
// =========================================================================
function renderPurchaseView() {
  // Amaran Stok Rendah
  const lowItems = state.products.filter(p => p.stock <= (p.minStock || 5));
  const banner = document.getElementById('lowStockBanner');
  if (lowItems.length) {
    banner.style.display = 'block';
    banner.innerHTML = `⚠️ AMARAN STOK RENDAH (${lowItems.length} produk): ` + lowItems.map(p => `${p.name} (Baki: ${p.stock})`).join(' • ');
  } else {
    banner.style.display = 'none';
  }

  // Dropdown Produk
  const sel = document.getElementById('purProductSelect');
  sel.innerHTML = state.products.map(p =>
    `<option value="${p.id}" data-cost="${p.costPrice || 0}">${p.icon || '📦'} ${p.name} (Stok: ${p.stock} | Modal: ${formatRM(p.costPrice || 0)})</option>`
  ).join('');
  updateSelectedPurCost();
  renderPurchaseCart();

  // Sejarah Belian
  const tbody = document.getElementById('purchaseHistoryBody');
  if (!state.purchases.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--muted);">Belum ada rekod pembelian stok.</td></tr>`;
    return;
  }
  tbody.innerHTML = state.purchases.map(p => `
    <tr>
      <td><strong>${p.purchaseNo}</strong></td>
      <td>${p.date}</td>
      <td><strong>${p.supplierName}</strong><br><small style="color:var(--muted);">Ruj: ${p.refNo}</small></td>
      <td>${(p.items || []).map(it => `${it.name} (+${it.qty})`).join('<br>')}</td>
      <td>${p.paymentMethod}</td>
      <td><strong style="color:#b45309;">${formatRM(p.totalCost)}</strong></td>
    </tr>
  `).join('');
}

function updateSelectedPurCost() {
  const sel = document.getElementById('purProductSelect');
  const opt = sel.options[sel.selectedIndex];
  if (opt) document.getElementById('purUnitCost').value = Number(opt.dataset.cost || 0).toFixed(2);
}
document.getElementById('purProductSelect').addEventListener('change', updateSelectedPurCost);

document.getElementById('addPurItemBtn').addEventListener('click', () => {
  const prodId = document.getElementById('purProductSelect').value;
  const prod = state.products.find(p => p.id === prodId);
  const qty = Math.max(1, parseInt(document.getElementById('purQty').value) || 1);
  const unitCost = Math.max(0, parseFloat(document.getElementById('purUnitCost').value) || 0);
  if (!prod) return;

  const existing = purchaseCart.find(x => x.id === prod.id);
  if (existing) {
    existing.qty += qty;
    existing.unitCost = unitCost;
  } else {
    purchaseCart.push({ id: prod.id, name: prod.name, qty, unitCost });
  }
  renderPurchaseCart();
});

function renderPurchaseCart() {
  const list = document.getElementById('purCartList');
  if (!purchaseCart.length) {
    list.innerHTML = `<small style="color:var(--muted);text-align:center;padding:8px;">Belum ada item dalam senarai belian.</small>`;
    document.getElementById('purGrandTotal').textContent = 'RM 0.00';
    return;
  }
  let total = 0;
  list.innerHTML = purchaseCart.map((it, idx) => {
    const lineTotal = it.qty * it.unitCost;
    total += lineTotal;
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;background:#f0f9ff;padding:7px 10px;border-radius:9px;border:1px solid #bae6fd;font-size:12.5px;">
        <span><strong>${it.name}</strong> (+${it.qty} x ${formatRM(it.unitCost)})</span>
        <span><strong>${formatRM(lineTotal)}</strong> <button onclick="removePurItem(${idx})" style="border:none;background:none;color:var(--danger);cursor:pointer;font-weight:900;margin-left:6px;">✕</button></span>
      </div>
    `;
  }).join('');
  document.getElementById('purGrandTotal').textContent = formatRM(total);
}

window.removePurItem = function(idx) {
  purchaseCart.splice(idx, 1);
  renderPurchaseCart();
};

document.getElementById('savePurchaseBtn').addEventListener('click', async () => {
  if (!purchaseCart.length) return showToast('Sila tambah sekurang-kurangnya 1 produk belian!');
  const supplierName = document.getElementById('purSupplier').value.trim() || 'Pembekal Umum';
  const refNo = document.getElementById('purRefNo').value.trim() || '-';
  const paymentMethod = document.getElementById('purPayMethod').value;
  const notes = document.getElementById('purNotes').value.trim();
  const totalCost = purchaseCart.reduce((s, it) => s + it.qty * it.unitCost, 0);

  const stockUpdates = [];
  purchaseCart.forEach(it => {
    const prod = state.products.find(p => p.id === it.id);
    if (prod) {
      prod.stock = (Number(prod.stock) || 0) + it.qty;
      if (it.unitCost > 0) prod.costPrice = it.unitCost;
      stockUpdates.push({ id: prod.id, delta: it.qty, newCostPrice: prod.costPrice });
    }
  });

  const purchaseRec = {
    purchaseNo: uniqueId('PO'),
    date: new Date().toLocaleString('ms-MY'),
    supplierName, refNo, paymentMethod, totalCost, notes,
    items: structuredClone(purchaseCart)
  };

  state.purchases.unshift(purchaseRec);
  purchaseCart = [];
  document.getElementById('purSupplier').value = '';
  document.getElementById('purRefNo').value = '';
  document.getElementById('purNotes').value = '';
  saveLocalState();
  renderPurchaseView();
  renderProducts();
  playBeep(1100, 0.1);
  showToast(`✅ Belian ${purchaseRec.purchaseNo} disimpan & stok berjaya ditambah!`);

  queuePost({ action: 'savePurchase', purchase: purchaseRec, stockUpdates });
});

document.getElementById('exportPurchaseCsvBtn').addEventListener('click', () => {
  if (!state.purchases.length) return showToast('Tiada rekod belian stok.');
  const rows = [['No Belian', 'Tarikh', 'Pembekal', 'No Rujukan', 'Kaedah Bayaran', 'Jumlah Kos (RM)', 'Item']];
  state.purchases.forEach(p => {
    const itemsStr = (p.items || []).map(i => `${i.name} x${i.qty} @${i.unitCost}`).join(' | ');
    rows.push([p.purchaseNo, `"${p.date}"`, `"${p.supplierName}"`, `"${p.refNo}"`, `"${p.paymentMethod}"`, p.totalCost.toFixed(2), `"${itemsStr}"`]);
  });
  const blob = new Blob([rows.map(r => r.join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Rekod_Belian_Stok_${CURRENT_SHOP_ID}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
});

// =========================================================================
// MOD PELAYAN & DAPUR (KDS)
// =========================================================================
document.getElementById('sendToKitchenBtn').addEventListener('click', async () => {
  if (!cart.length) return showToast('Sila pilih menu dahulu.');
  const targetName = activeTable || prompt('Masukkan Nombor Meja / Nama Pelanggan (cth: Meja 1):', 'Meja 1');
  if (!targetName) return;

  activeTable = targetName.trim();
  const nowStr = new Date().toLocaleTimeString('ms-MY', { hour: '2-digit', minute: '2-digit' });
  const kdsId = uniqueId('KDS');

  state.tables[activeTable] = { status: 'occupied', items: structuredClone(cart), updatedAt: nowStr };
  state.kdsOrders.unshift({ id: kdsId, table: activeTable, items: structuredClone(cart), time: nowStr, status: 'pending' });
  saveLocalState();
  updateKdsBadge();
  playBeep(1100, 0.12);
  queuePost({ action: 'saveTableAndKds', tableName: activeTable, items: structuredClone(cart), time: nowStr, kdsId });

  showToast(`Pesanan ${activeTable} dihantar ke Dapur & Kaunter!`);
  if (confirm(`Mahu cetak Tiket Dapur (KOT) untuk ${activeTable}?`)) printKOT(activeTable, cart);

  activeTable = null;
  cart = [];
  renderCart();
  renderTables();
});

function renderTables() {
  const grid = document.getElementById('tablesGrid');
  const count = Number(state.settings.tableCount) || 12;
  let html = '';
  for (let i = 1; i <= count; i++) {
    const tName = `Meja ${i}`;
    const data = state.tables[tName];
    const status = data ? data.status : 'free';
    const itemCount = data ? data.items.reduce((s, it) => s + it.qty, 0) : 0;
    const total = data ? data.items.reduce((s, it) => s + it.qty * it.price, 0) : 0;
    const statusLabel = status === 'free' ? 'Kosong' : (status === 'billing' ? 'Sedia Bayar' : 'Ada Pesanan');
    html += `
      <div class="table-card ${status}" onclick="openTableModal('${tName}')">
        <div class="table-num">🍽️ ${tName}</div>
        <div class="table-status">${statusLabel}</div>
        <div style="font-size:12px;color:var(--muted);font-weight:600;">
          ${data ? `${itemCount} item • <strong>${formatRM(total)}</strong><br>Masa: ${data.updatedAt}` : 'Sentuh untuk ambil pesanan'}
        </div>
      </div>
    `;
  }
  grid.innerHTML = html;
}

window.openTableModal = function(tName) {
  selectedTableForModal = tName;
  const data = state.tables[tName];
  document.getElementById('tableModalTitle').textContent = `🍽️ ${tName}`;
  if (data && data.items.length) {
    const total = data.items.reduce((s, it) => s + it.qty * it.price, 0);
    document.getElementById('tableModalSummary').innerHTML =
      `<strong>${data.items.length} menu</strong> (${formatRM(total)})<br>` +
      data.items.map(it => `• ${it.name} x${it.qty}`).join('<br>');
  } else {
    document.getElementById('tableModalSummary').textContent = 'Meja ini masih kosong.';
  }
  document.getElementById('tableActionModal').classList.add('open');
};

document.getElementById('tableTakeOrderBtn').addEventListener('click', () => {
  activeTable = selectedTableForModal;
  cart = state.tables[activeTable] ? structuredClone(state.tables[activeTable].items) : [];
  document.getElementById('tableActionModal').classList.remove('open');
  switchView('posView');
  renderCart();
});
document.getElementById('tablePrintKotBtn').addEventListener('click', () => {
  const data = state.tables[selectedTableForModal];
  if (!data || !data.items.length) return showToast('Tiada pesanan.');
  printKOT(selectedTableForModal, data.items);
});
document.getElementById('tableGoPayBtn').addEventListener('click', () => {
  const data = state.tables[selectedTableForModal];
  if (!data || !data.items.length) return showToast('Tiada pesanan.');
  activeTable = selectedTableForModal;
  cart = structuredClone(data.items);
  document.getElementById('tableActionModal').classList.remove('open');
  switchView('posView');
  renderCart();
  openPaymentModal();
});
document.getElementById('tableClearBtn').addEventListener('click', async () => {
  if (!confirm(`Kosongkan ${selectedTableForModal}?`)) return;
  delete state.tables[selectedTableForModal];
  saveLocalState();
  document.getElementById('tableActionModal').classList.remove('open');
  renderTables();
  queuePost({ action: 'clearTable', tableName: selectedTableForModal }, 'table:' + selectedTableForModal);
});
document.getElementById('closeTableModalBtn').addEventListener('click', () => document.getElementById('tableActionModal').classList.remove('open'));

function updateKdsBadge() {
  const pending = state.kdsOrders.filter(o => o.status === 'pending').length;
  document.getElementById('kdsBadge').textContent = pending > 0 ? `(${pending})` : '';
}

function renderKDS() {
  const grid = document.getElementById('kdsGrid');
  const activeOrders = state.kdsOrders.filter(o => o.status === 'pending');
  if (!activeOrders.length) {
    grid.innerHTML = `<div class="card-box" style="grid-column:1/-1;text-align:center;color:var(--muted);">🎉 Semua pesanan dapur telah disiapkan!</div>`;
    return;
  }
  grid.innerHTML = activeOrders.map(o => `
    <div class="kds-card">
      <div style="display:flex;justify-content:space-between;">
        <strong style="font-size:16px;color:#0369a1;">🍽️ ${o.table}</strong>
        <small style="color:var(--muted);font-weight:700;">${o.id} • ${o.time}</small>
      </div>
      <div>${o.items.map(it => `<div class="kds-item"><span><strong>${it.qty}x</strong> ${it.name} ${it.note ? `<br><small style="color:#b45309;">Nota: ${it.note}</small>` : ''}</span></div>`).join('')}</div>
      <button class="btn btn-success" onclick="completeKdsOrder('${o.id}', '${o.table.replace(/'/g, "\\'")}')">✅ Siap Dihidang</button>
    </div>
  `).join('');
}

window.completeKdsOrder = async function(orderId, tableName) {
  const ord = state.kdsOrders.find(o => o.id === orderId);
  if (ord) {
    ord.status = 'done';
    if (state.tables[ord.table]) state.tables[ord.table].status = 'billing';
    saveLocalState();
    updateKdsBadge();
    renderKDS();
    queuePost({ action: 'completeKds', orderId, tableName });
  }
};
document.getElementById('refreshKdsBtn').addEventListener('click', () => syncFromCloud(false));

// =========================================================================
// PEMBAYARAN & CETAKAN RESIT
// =========================================================================
function openPaymentModal() {
  if (!cart.length) return showToast('Troli kosong!');
  const t = calculateTotals();
  document.getElementById('payModalTotal').textContent = formatRM(t.grandTotal);
  document.getElementById('cashReceivedInput').value = t.grandTotal.toFixed(2);
  updateCashChange();

  const qrImg = document.getElementById('shopQrImage');
  const noQr = document.getElementById('noQrMsg');
  if (state.settings.qrImage) { qrImg.src = state.settings.qrImage; qrImg.style.display = 'block'; noQr.style.display = 'none'; }
  else { qrImg.style.display = 'none'; noQr.style.display = 'block'; }
  if (typeof updateSnapButtonVisibility === 'function') updateSnapButtonVisibility();
  if (typeof renderDynamicQr === 'function') renderDynamicQr();
  document.getElementById('payModal').classList.add('open');
}

document.getElementById('checkoutBtn').addEventListener('click', openPaymentModal);
document.getElementById('closePayModalBtn').addEventListener('click', () => document.getElementById('payModal').classList.remove('open'));
document.querySelectorAll('.pay-method-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.pay-method-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedPaymentMethod = btn.dataset.method;
    document.getElementById('cashSection').style.display = selectedPaymentMethod === 'Tunai' ? 'block' : 'none';
    document.getElementById('qrPreviewSection').style.display = selectedPaymentMethod.includes('QR') ? 'block' : 'none';
    if (typeof updateSnapButtonVisibility === 'function') updateSnapButtonVisibility();
  });
});

function updateCashChange() {
  const t = calculateTotals();
  const recv = parseFloat(document.getElementById('cashReceivedInput').value) || 0;
  const change = recv - t.grandTotal;
  const disp = document.getElementById('cashChangeDisplay');
  disp.textContent = formatRM(Math.max(0, change));
  disp.style.color = change < 0 ? 'var(--danger)' : 'var(--success-deep)';
}
document.getElementById('cashReceivedInput').addEventListener('input', updateCashChange);
document.querySelectorAll('.quick-cash button').forEach(btn => {
  btn.addEventListener('click', () => {
    const t = calculateTotals();
    document.getElementById('cashReceivedInput').value = (btn.dataset.cash === 'exact' ? t.grandTotal : parseFloat(btn.dataset.cash)).toFixed(2);
    updateCashChange();
  });
});

document.getElementById('confirmPayBtn').addEventListener('click', () => completeSale(null));
async function completeSale(paymentProof) {
  const t = calculateTotals();
  const cashReceived = paymentProof ? paymentProof.amount : (selectedPaymentMethod === 'Tunai' ? (parseFloat(document.getElementById('cashReceivedInput').value) || 0) : t.grandTotal);
  if (selectedPaymentMethod === 'Tunai' && cashReceived < t.grandTotal - 0.001) return showToast('Wang diterima tidak mencukupi!');

  const stockUpdates = [];
  cart.forEach(item => {
    const prod = state.products.find(p => p.id === item.id);
    if (prod) {
      prod.stock = Math.max(0, (Number(prod.stock) || 0) - item.qty);
      stockUpdates.push({ id: prod.id, delta: -item.qty });
    }
  });

  const receipt = {
    receiptNo: uniqueId('INV'),
    date: new Date().toLocaleString('ms-MY'),
    orderType: activeTable || 'Walk-In / Kaunter',
    paymentMethod: selectedPaymentMethod,
    subtotal: t.subtotal,
    discount: t.discount,
    tax: t.tax,
    service: t.service,
    total: t.grandTotal,
    totalCost: t.totalCost,
    profit: t.profit,
    cashReceived,
    change: Math.max(0, cashReceived - t.grandTotal),
    cashier: (typeof cashierName === 'function' ? cashierName() : 'Juruwang'),
    items: structuredClone(cart),
    paymentProof: paymentProof ? {
      amount: paymentProof.amount, refNo: paymentProof.refNo, dateText: paymentProof.dateText,
      method: paymentProof.method, imageHash: paymentProof.imageHash, thumbDataUrl: paymentProof.thumbDataUrl
    } : null
  };

  state.sales.unshift(receipt);
  if (activeTable && state.tables[activeTable]) delete state.tables[activeTable];
  saveLocalState();
  document.getElementById('payModal').classList.remove('open');

  printReceipt(receipt);
  queuePost({ action: 'saveSale', receipt, stockUpdates, proofDataUrl: paymentProof ? paymentProof.proofDataUrl : '' });
  if (typeof auditLog === 'function') auditLog('JUALAN', receipt.receiptNo + ' · ' + receipt.paymentMethod + (receipt.discount ? ' · diskaun RM' + receipt.discount.toFixed(2) : ''), receipt.total);

  activeTable = null;
  cart = [];
  document.getElementById('discountInput').value = 0;
  const lp = document.getElementById('loyaltyPhone');
  if (lp && lp.value.trim() && typeof addLoyaltyPoints === 'function') {
    const bal = addLoyaltyPoints(lp.value, receipt.total);
    showToast('Mata kesetiaan pelanggan: ' + bal);
  }
  renderCart();
  renderProducts();
  showToast(`Transaksi ${receipt.receiptNo} selesai!`);
}

function printReceipt(r) {
  const s = state.settings;
  const area = document.getElementById('printArea');
  area.className = 'print-thermal' + (s.paperSize === '58' ? ' paper-58' : '');
  const initials = String(s.shopName || 'POS').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || 'POS';
  area.innerHTML = `
    <div class="rc-corp-head">
      <div class="rc-logo">${escHtml(initials)}</div>
      <div class="rc-shop">${escHtml(s.shopName || '')}</div>
      ${s.regNo ? `<div class="rc-small">No. Pendaftaran: ${escHtml(s.regNo)}</div>` : ''}
      <div class="rc-small">${escHtml(s.shopAddress || '')}</div>
      <div class="rc-small">${s.shopPhone ? 'Tel: ' + escHtml(s.shopPhone) : ''}${s.shopEmail ? ' | ' + escHtml(s.shopEmail) : ''}</div>
    </div>
    <div class="rc-double-line"></div>
    <div class="rc-title">RESIT RASMI</div>
    <div class="rc-meta">
      <div><span>No. Resit</span><strong>${escHtml(r.receiptNo)}</strong></div>
      <div><span>Tarikh</span><span>${escHtml(r.date)}</span></div>
      <div><span>Jenis Jualan</span><span>${escHtml(r.orderType)}</span></div>
      <div><span>Kaedah Bayaran</span><span>${escHtml(r.paymentMethod)}</span></div>
    </div>
    <div class="rc-line"></div>
    <div class="rc-item-head"><span>Perkara</span><span>Jumlah (RM)</span></div>
    ${r.items.map(it => `
      <div class="rc-item">
        <div class="rc-row"><span class="rc-item-name">${escHtml(it.name)}</span><span>${money2(it.price * it.qty)}</span></div>
        <div class="rc-item-sub">${it.qty} x RM ${money2(it.price)}${it.note ? ' — ' + escHtml(it.note) : ''}</div>
      </div>`).join('')}
    <div class="rc-line"></div>
    <div class="rc-row"><span>Subjumlah</span><span>${money2(r.subtotal)}</span></div>
    ${r.discount > 0 ? `<div class="rc-row"><span>Diskaun</span><span>-${money2(r.discount)}</span></div>` : ''}
    ${r.tax > 0 ? `<div class="rc-row"><span>SST (${s.taxRate}%)</span><span>${money2(r.tax)}</span></div>` : ''}
    ${r.service > 0 ? `<div class="rc-row"><span>Caj Perkhidmatan (${s.serviceRate}%)</span><span>${money2(r.service)}</span></div>` : ''}
    <div class="rc-grand"><span>JUMLAH BAYAR</span><span>RM ${money2(r.total)}</span></div>
    <div class="rc-row"><span>Diterima (${escHtml(r.paymentMethod)})</span><span>${money2(r.cashReceived)}</span></div>
    <div class="rc-row"><span>Baki</span><span>${money2(r.change)}</span></div>
    <div class="rc-words">${escHtml(amountInWordsBM(r.total))}</div>
    ${s.qrImage ? `<div class="rc-qr"><img src="${s.qrImage}" alt="DuitNow QR" /><div class="rc-small">Imbas untuk bayaran DuitNow</div></div>` : ''}
    <div class="rc-double-line"></div>
    <div class="rc-footer">${escHtml(s.receiptFooter || 'Terima kasih! Sila datang lagi.')}</div>
    <div class="rc-small rc-center">Resit ini dijana secara elektronik.<br>Sila simpan untuk rujukan anda.</div>
  `;
  window.print();
}

function printKOT(tableName, items) {
  const area = document.getElementById('printArea');
  area.className = 'print-thermal' + (state.settings.paperSize === '58' ? ' paper-58' : '');
  area.innerHTML = `
    <div class="rc-center rc-bold" style="font-size:15px;">*** TIKET DAPUR (KOT) ***</div>
    <div class="rc-center rc-bold" style="font-size:14px;margin:4px 0;">${tableName}</div>
    <div class="rc-center">${new Date().toLocaleString('ms-MY')}</div>
    <div class="rc-line"></div>
    ${items.map(it => `<div style="font-size:13px;margin:4px 0;"><strong>[ ${it.qty}x ] ${it.name}</strong>${it.note ? `<div>--> NOTA: ${it.note}</div>` : ''}</div>`).join('')}
    <div class="rc-line"></div>
  `;
  window.print();
}

// =========================================================================
// LAPORAN BERSEPADU (JUALAN + BELIAN STOK + UNTUNG KASAR)
// =========================================================================
function renderReports() {
  const totalSales = state.sales.reduce((s, r) => s + (Number(r.total) || 0), 0);
  const totalGrossProfit = state.sales.reduce((s, r) => s + (Number(r.profit) || 0), 0);
  const totalPurchases = state.purchases.reduce((s, p) => s + (Number(p.totalCost) || 0), 0);
  const netCashFlow = totalSales - totalPurchases;

  document.getElementById('statsGrid').innerHTML = `
    <div class="stat-card"><small>Jumlah Jualan (${state.sales.length} resit)</small><h2>${formatRM(totalSales)}</h2></div>
    <div class="stat-card"><small>Jumlah Belian Stok (${state.purchases.length} bil)</small><h2 style="color:#b45309;">${formatRM(totalPurchases)}</h2></div>
    <div class="stat-card"><small>Anggaran Untung Kasar Jualan</small><h2 class="profit-positive">${formatRM(totalGrossProfit)}</h2></div>
    <div class="stat-card"><small>Aliran Tunai Bersih (Jualan - Belian)</small><h2 class="${netCashFlow >= 0 ? 'profit-positive' : 'profit-negative'}">${formatRM(netCashFlow)}</h2></div>
    <div class="stat-card"><small>Invois Belum / Sebahagian Bayar</small><h2 style="color:#b45309;">${formatRM(invoiceOutstandingTotal())}</h2></div>
    <div class="stat-card"><small>Bayaran Invois Diterima</small><h2 class="profit-positive">${formatRM(invoicePaidTotal())}</h2></div>
  `;

  const tbody = document.getElementById('salesTableBody');
  if (!state.sales.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted);">Belum ada rekod jualan.</td></tr>`;
    return;
  }
  tbody.innerHTML = state.sales.map((r, idx) => `
    <tr>
      <td><strong>${r.receiptNo}</strong></td>
      <td>${r.date}</td>
      <td>${r.orderType}</td>
      <td>${r.paymentMethod}</td>
      <td><strong>${formatRM(r.total)}</strong></td>
      <td class="profit-positive"><strong>${formatRM(r.profit || 0)}</strong></td>
      <td>
        <button class="btn btn-outline" style="padding:5px 8px;font-size:11px;" onclick="reprintSale(${idx})">🖨️</button>
        <button class="btn btn-danger" style="padding:5px 8px;font-size:11px;" onclick="voidSale(${idx})">🗑️</button>
      </td>
    </tr>
  `).join('');
}

window.reprintSale = idx => state.sales[idx] && printReceipt(state.sales[idx]);
window.voidSale = idx => {
  requireAuth('owner', async () => {
    if (!confirm('Padam/Void transaksi ini?')) return;
    const rec = state.sales[idx];
    state.sales.splice(idx, 1);
    saveLocalState();
    renderReports();
    queuePost({ action: 'voidSale', receiptNo: rec.receiptNo });
    if (typeof auditLog === 'function') auditLog('BATAL_JUALAN', rec.receiptNo, rec.total);
    showToast('Transaksi dibatalkan.');
  });
};

document.getElementById('exportCsvBtn').addEventListener('click', () => {
  if (!state.sales.length) return showToast('Tiada data jualan.');
  const rows = [['No Resit', 'Tarikh', 'Jenis/Meja', 'Kaedah Bayaran', 'Jualan (RM)', 'Kos Modal (RM)', 'Untung Kasar (RM)']];
  state.sales.forEach(r => rows.push([r.receiptNo, `"${r.date}"`, `"${r.orderType}"`, `"${r.paymentMethod}"`, r.total.toFixed(2), (r.totalCost || 0).toFixed(2), (r.profit || 0).toFixed(2)]));
  const blob = new Blob([rows.map(r => r.join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Laporan_Jualan_${CURRENT_SHOP_ID}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
});

// =========================================================================
// PANEL PEMILIK KEDAI (DILINDUNGI PASSWORD OWNER)
// =========================================================================
function renderOwnerPanel() {
  const s = state.settings;
  document.getElementById('setShopName').value = s.shopName;
  document.getElementById('setShopType').value = s.shopType || 'UNIVERSAL';
  document.getElementById('setShopAddress').value = s.shopAddress;
  document.getElementById('setShopPhone').value = s.shopPhone;
  document.getElementById('setPaperSize').value = s.paperSize;
  document.getElementById('setTaxRate').value = s.taxRate;
  document.getElementById('setServiceRate').value = s.serviceRate;
  document.getElementById('setTableCount').value = s.tableCount;
  document.getElementById('setReceiptFooter').value = s.receiptFooter;
  document.getElementById('setRegNo').value = s.regNo || '';
  document.getElementById('setShopEmail').value = s.shopEmail || '';
  document.getElementById('setBankName').value = s.bankName || '';
  document.getElementById('setBankAccount').value = s.bankAccount || '';
  document.getElementById('setBankHolder').value = s.bankHolder || '';
  document.getElementById('setInvoicePrefix').value = s.invoicePrefix || 'INV';
  document.getElementById('setPaymentTermsDays').value = s.paymentTermsDays ?? 30;
  document.getElementById('setSignatoryName').value = s.signatoryName || '';
  document.getElementById('setSignatoryTitle').value = s.signatoryTitle || '';

  document.getElementById('adminProductTable').innerHTML = state.products.map(p => `
    <tr>
      <td style="font-size:20px;">${p.icon || '📦'}</td>
      <td><strong>${p.name}</strong></td>
      <td>${p.barcode || '-'}</td>
      <td>${p.category}</td>
      <td>${formatRM(p.costPrice || 0)}</td>
      <td><strong>${formatRM(p.price)}</strong></td>
      <td><span class="stock-badge ${p.stock <= (p.minStock || 5) ? 'low' : ''}">${p.stock}</span></td>
      <td>
        <button class="btn btn-outline" style="padding:4px 8px;font-size:11px;" onclick="editProduct('${p.id}')">✏️</button>
        <button class="btn btn-danger" style="padding:4px 8px;font-size:11px;" onclick="deleteProduct('${p.id}')">🗑️</button>
      </td>
    </tr>
  `).join('');
}

document.getElementById('setQrUpload').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => { state.settings.qrImage = reader.result; saveLocalState(); showToast('QR dimuat naik! Klik Simpan Tetapan.'); };
  reader.readAsDataURL(file);
});

document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  state.settings.shopName = document.getElementById('setShopName').value.trim() || 'POS 3D PRO';
  state.settings.shopType = document.getElementById('setShopType').value;
  state.settings.shopAddress = document.getElementById('setShopAddress').value.trim();
  state.settings.shopPhone = document.getElementById('setShopPhone').value.trim();
  state.settings.paperSize = document.getElementById('setPaperSize').value;
  state.settings.taxRate = parseFloat(document.getElementById('setTaxRate').value) || 0;
  state.settings.serviceRate = parseFloat(document.getElementById('setServiceRate').value) || 0;
  state.settings.tableCount = Math.max(1, parseInt(document.getElementById('setTableCount').value) || 12);
  state.settings.receiptFooter = document.getElementById('setReceiptFooter').value.trim();
  state.settings.regNo = document.getElementById('setRegNo').value.trim();
  state.settings.shopEmail = document.getElementById('setShopEmail').value.trim();
  state.settings.bankName = document.getElementById('setBankName').value.trim();
  state.settings.bankAccount = document.getElementById('setBankAccount').value.trim();
  state.settings.bankHolder = document.getElementById('setBankHolder').value.trim();
  state.settings.invoicePrefix = (document.getElementById('setInvoicePrefix').value.trim() || 'INV').toUpperCase().replace(/[^A-Z0-9-]/g, '');
  state.settings.paymentTermsDays = Math.max(0, parseInt(document.getElementById('setPaymentTermsDays').value) || 0);
  state.settings.signatoryName = document.getElementById('setSignatoryName').value.trim();
  state.settings.signatoryTitle = document.getElementById('setSignatoryTitle').value.trim();
  saveLocalState();
  refreshAllUI();
  queuePost({ action: 'saveSettings', settings: structuredClone(state.settings) }, 'settings');
  showToast('✅ Tetapan kedai disimpan!');
});

document.getElementById('saveProductBtn').addEventListener('click', async () => {
  const editId = document.getElementById('prodEditId').value;
  const name = document.getElementById('prodName').value.trim();
  const barcode = document.getElementById('prodBarcode').value.trim();
  const category = document.getElementById('prodCategory').value.trim() || 'Umum';
  const costPrice = parseFloat(document.getElementById('prodCostPrice').value) || 0;
  const price = parseFloat(document.getElementById('prodPrice').value) || 0;
  const stock = parseInt(document.getElementById('prodStock').value) || 0;
  const minStock = parseInt(document.getElementById('prodMinStock').value) || 5;
  const icon = document.getElementById('prodIcon').value.trim() || '📦';
  if (!name) return showToast('Sila masukkan nama produk!');

  let prodObj;
  if (editId) {
    prodObj = state.products.find(x => x.id === editId);
    if (prodObj) Object.assign(prodObj, { name, barcode, category, costPrice, price, stock, minStock, icon });
  } else {
    prodObj = { id: uniqueId('P'), name, barcode, category, costPrice, price, stock, minStock, icon };
    state.products.push(prodObj);
  }
  saveLocalState();
  resetProductForm();
  renderOwnerPanel();
  renderCategories();
  renderProducts();
  queuePost({ action: 'saveProduct', product: structuredClone(prodObj) }, 'product:' + prodObj.id);
  showToast('✅ Produk disimpan!');
});

window.editProduct = function(id) {
  const p = state.products.find(x => x.id === id);
  if (!p) return;
  document.getElementById('prodEditId').value = p.id;
  document.getElementById('prodName').value = p.name;
  document.getElementById('prodBarcode').value = p.barcode || '';
  document.getElementById('prodCategory').value = p.category;
  document.getElementById('prodCostPrice').value = p.costPrice || 0;
  document.getElementById('prodPrice').value = p.price;
  document.getElementById('prodStock').value = p.stock;
  document.getElementById('prodMinStock').value = p.minStock || 5;
  document.getElementById('prodIcon').value = p.icon || '📦';
};

window.deleteProduct = async function(id) {
  if (!confirm('Padam produk ini?')) return;
  state.products = state.products.filter(p => p.id !== id);
  saveLocalState();
  renderOwnerPanel();
  renderCategories();
  renderProducts();
  queuePost({ action: 'deleteProduct', productId: id }, 'product:' + id);
  showToast('Produk dipadam.');
};

function resetProductForm() {
  ['prodEditId', 'prodName', 'prodBarcode', 'prodCategory', 'prodCostPrice', 'prodPrice'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('prodStock').value = '50';
  document.getElementById('prodMinStock').value = '5';
  document.getElementById('prodIcon').value = '📦';
}
document.getElementById('resetProdFormBtn').addEventListener('click', resetProductForm);

document.getElementById('exportBackupBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `POS_Backup_${CURRENT_SHOP_ID}.json`;
  a.click();
});
document.getElementById('importBackupInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imp = JSON.parse(reader.result);
      if (!imp.settings || !imp.products) throw new Error();
      state = { ...structuredClone(DEFAULT_STATE), ...imp, settings: { ...DEFAULT_STATE.settings, ...(imp.settings || {}), shopId: CURRENT_SHOP_ID }, invoices: Array.isArray(imp.invoices) ? imp.invoices : [], customers: Array.isArray(imp.customers) ? imp.customers : [] };
      saveLocalState(); refreshAllUI(); showToast('Backup dipulihkan!');
    } catch (_) { showToast('Fail backup tidak sah!'); }
  };
  reader.readAsText(file);
});

// =========================================================================
// PANEL MASTER ADMIN SAAS (JANA URL + PASSWORD AUTO / MANUAL)
// =========================================================================
function initMasterFormDefaults() {
  if (!document.getElementById('newShopExpiry')) return;
  const nextYear = new Date();
  nextYear.setFullYear(nextYear.getFullYear() + 1);
  if (!document.getElementById('newShopExpiry').value) {
    document.getElementById('newShopExpiry').value = nextYear.toISOString().slice(0, 10);
  }
  if (passGenMode === 'auto' && !document.getElementById('newShopOwnerPass').value) {
    document.getElementById('newShopOwnerPass').value = generateRandomPass(6);
  }
}

(document.getElementById('passModeAutoBtn')||{addEventListener:function(){}}).addEventListener('click', () => {
  passGenMode = 'auto';
  document.getElementById('passModeAutoBtn').classList.add('active');
  document.getElementById('passModeManualBtn').classList.remove('active');
  const inp = document.getElementById('newShopOwnerPass');
  inp.readOnly = true;
  inp.value = generateRandomPass(6);
  document.getElementById('regenPassBtn').style.display = 'inline-flex';
});

(document.getElementById('passModeManualBtn')||{addEventListener:function(){}}).addEventListener('click', () => {
  passGenMode = 'manual';
  document.getElementById('passModeManualBtn').classList.add('active');
  document.getElementById('passModeAutoBtn').classList.remove('active');
  const inp = document.getElementById('newShopOwnerPass');
  inp.readOnly = false;
  inp.value = '';
  inp.placeholder = 'Taip kata laluan pemilik...';
  inp.focus();
  document.getElementById('regenPassBtn').style.display = 'none';
});

(document.getElementById('regenPassBtn')||{addEventListener:function(){}}).addEventListener('click', () => {
  document.getElementById('newShopOwnerPass').value = generateRandomPass(6);
});

function buildShopLinks(shopCode) {
  const base = window.location.origin + window.location.pathname;
  return {
    main: `${base}?kedai=${encodeURIComponent(shopCode)}`,
    waiter: `${base}?kedai=${encodeURIComponent(shopCode)}&mod=pelayan`,
    kds: `${base}?kedai=${encodeURIComponent(shopCode)}&mod=dapur`
  };
}

(document.getElementById('generateShopLinkBtn')||{addEventListener:function(){}}).addEventListener('click', async () => {
  const rawCode = document.getElementById('newShopCode').value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const shopCode = rawCode || ('KEDAI' + Date.now().toString().slice(-4));
  const shopType = document.getElementById('newShopType').value;
  const shopName = document.getElementById('newShopName').value.trim() || 'KEDAI BARU';
  const ownerName = document.getElementById('newShopOwner').value.trim();
  const phone = document.getElementById('newShopPhone').value.trim().replace(/[^0-9]/g, '');
  const expiryDate = document.getElementById('newShopExpiry').value || '2027-12-31';
  const ownerPassword = document.getElementById('newShopOwnerPass').value.trim() || generateRandomPass(6);

  if (ownerPassword.length < 4) return showToast('Kata laluan pemilik mesti sekurang-kurangnya 4 aksara.');

  if (IS_CLOUD_ENABLED) {
    showToast('Mendaftar kedai baru ke Google Sheets...');
    try {
      const res = await apiPost({
        action: 'registerShop',
        masterPass: MASTER_ADMIN_PASS,
        newShopId: shopCode,
        shopType, shopName, ownerName, phone, expiryDate, ownerPassword
      });
      if (!res || !res.ok) return showToast('❌ ' + ((res && res.error) || 'Gagal simpan ke Google Sheets. Pastikan Code.gs sudah Deploy versi terkini!'));
    } catch (_) {
      return showToast('❌ Gagal sambung Google Sheets.');
    }
  }

  const links = buildShopLinks(shopCode);
  const isFnb = shopType === 'UNIVERSAL' || shopType === 'FNB';
  document.getElementById('resOwnerPass').textContent = ownerPassword;
  document.getElementById('resMainLink').textContent = links.main;
  document.getElementById('resWaiterLink').textContent = links.waiter;
  document.getElementById('resKdsLink').textContent = links.kds;
  document.getElementById('resFnbLinksWrap').style.display = isFnb ? 'block' : 'none';
  document.getElementById('generatedLinkResult').style.display = 'flex';

  lastGeneratedPhone = phone;
  lastGeneratedLinksText =
    `🎉 *SISTEM UNIVERSAL POS 3D PRO — ${shopName.toUpperCase()}*\n` +
    `Jenis Kedai: *${shopType}*\n` +
    `Kod Kedai: *${shopCode}*\n` +
    `🔑 *Password Edit Pemilik:* *${ownerPassword}*\n` +
    `Sah Sehingga: *${expiryDate}*\n\n` +
    `🛒 *Link Utama POS & Setup Kedai:*\n${links.main}\n` +
    (isFnb ? `\n🍽️ *Link Telefon Pelayan (Waiter):*\n${links.waiter}\n\n👨‍🍳 *Link Skrin Dapur (KDS):*\n${links.kds}\n` : '') +
    `\nGunakan Password Pemilik di atas untuk lengkapkan setup kedai, tambah produk & rekod belian stok!`;

  showToast(`✅ URL & Password kedai ${shopCode} berjaya dijana!`);
  if (passGenMode === 'auto') document.getElementById('newShopOwnerPass').value = generateRandomPass(6);
  loadSaasShopsList();
});

(document.getElementById('copyMainLinkBtn')||{addEventListener:function(){}}).addEventListener('click', () => {
  navigator.clipboard.writeText(lastGeneratedLinksText).then(() => showToast('📋 Mesej, URL & Password disalin!'));
});
(document.getElementById('whatsappLinkBtn')||{addEventListener:function(){}}).addEventListener('click', () => {
  const num = lastGeneratedPhone ? (lastGeneratedPhone.startsWith('6') ? lastGeneratedPhone : '6' + lastGeneratedPhone) : '';
  window.open(`https://wa.me/${num}?text=${encodeURIComponent(lastGeneratedLinksText)}`, '_blank');
});

async function loadSaasShopsList() {
  const tbody = document.getElementById('saasShopsTable'); if(!tbody) return;
  if (!IS_CLOUD_ENABLED) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#b45309;font-weight:700;">Masukkan WEB_APP_URL pada Baris ke-5 index.html untuk paparkan kedai daripada Google Sheets.</td></tr>`;
    return;
  }
  try {
    const res = await apiGet({ action: 'getAllShops', masterPass: MASTER_ADMIN_PASS });
    if (!res || !res.ok) return;
    tbody.innerHTML = res.shops.map(s => {
      const link = buildShopLinks(s.shopId).main;
      const isAktif = s.status === 'AKTIF';
      return `
        <tr>
          <td><strong>${s.shopId}</strong><br><small style="color:#0369a1;font-weight:700;">${s.shopType || 'UNIVERSAL'}</small></td>
          <td>${s.shopName}<br><small style="color:var(--muted);">Luput: ${String(s.expiryDate || '').slice(0, 10)}</small></td>
          <td><code style="background:#e0f2fe;padding:2px 6px;border-radius:5px;font-weight:800;">${s.ownerPassword || '-'}</code></td>
          <td><span class="stock-badge ${isAktif ? '' : 'low'}">${s.status}</span></td>
          <td style="display:flex;gap:4px;flex-wrap:wrap;">
            <button class="btn btn-outline" style="padding:4px 7px;font-size:11px;" onclick="copyQuickInfo('${link}', '${s.ownerPassword || ''}')">📋</button>
            <button class="btn ${isAktif ? 'btn-danger' : 'btn-success'}" style="padding:4px 7px;font-size:11px;" onclick="toggleShopStatus('${s.shopId}', '${isAktif ? 'GANTUNG' : 'AKTIF'}')">${isAktif ? 'Gantung' : 'Aktif'}</button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (_) {}
}

window.copyQuickInfo = function(link, pass) {
  navigator.clipboard.writeText(`Link POS: ${link}\nPassword Pemilik: ${pass}`).then(() => showToast('📋 Link & Password pemilik disalin!'));
};

window.toggleShopStatus = async function(targetShopId, newStatus) {
  if (!confirm(`Tukar status kedai ${targetShopId} kepada ${newStatus}?`)) return;
  try {
    await apiPost({ action: 'updateShopStatus', masterPass: MASTER_ADMIN_PASS, targetShopId, status: newStatus });
    showToast(`Status ${targetShopId} ditukar ke ${newStatus}`);
    loadSaasShopsList();
  } catch (_) { showToast('Gagal kemas kini status.'); }
};
(document.getElementById('refreshShopsBtn')||{addEventListener:function(){}}).addEventListener('click', loadSaasShopsList);

// --- Init ---
function updateClock() {
  document.getElementById('headerClock').textContent = new Date().toLocaleString('ms-MY', {
    weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
}

function refreshAllUI() {
  document.getElementById('headerShopName').textContent = state.settings.shopName;
  document.getElementById('headerShopId').textContent = CURRENT_SHOP_ID;
  applyShopTypeUI();
  try { applyNavVisibility(); } catch (_) {}
  renderCategories();
  renderProducts();
  renderCart();
  updateKdsBadge();
}

document.getElementById('manualSyncBtn').addEventListener('click', async () => { await flushOutbox(); lastCloudVersion = null; syncFromCloud(false); });
setInterval(updateClock, 1000);
updateClock();
refreshAllUI();
syncFromCloud(false);

(function pollLoop() {
  setTimeout(() => {
    const isPinOpen = document.getElementById('pinModal').classList.contains('open');
    const isInMaster = document.getElementById('masterView').classList.contains('active');
    if (IS_CLOUD_ENABLED && !document.hidden && !isPinOpen && !isInMaster) syncFromCloud(true);
    pollLoop();
  }, 45000 + Math.random() * 30000);
})();

if (INITIAL_MODE === 'pelayan') switchView('waiterView');
else if (INITIAL_MODE === 'dapur') switchView('kdsView');

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}


document.getElementById('lockoutMasterBtn').addEventListener('click', () => {
  document.getElementById('lockoutModal').classList.remove('open');
  requireAuth('master', () => {
    switchView('masterView');
    if (CURRENT_SHOP_ID && CURRENT_SHOP_ID !== 'DEMO01') {
      var _nsc=document.getElementById('newShopCode'); if(_nsc)_nsc.value=CURRENT_SHOP_ID;
    }
  });
});
document.getElementById('lockoutDemoBtn').addEventListener('click', () => {
  window.location.href = window.location.origin + window.location.pathname;
});

// =========================================================================
// MODUL INVOIS, SEBUT HARGA & LO — DOKUMEN KORPORAT A4
// =========================================================================
let invoiceItems = [];

function escHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function addDaysISO(iso, days) {
  const d = new Date((iso || todayISO()) + 'T00:00:00');
  d.setDate(d.getDate() + (Number(days) || 0));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function formatDateMY(iso) {
  if (!iso) return '-';
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
  if (isNaN(d)) return String(iso);
  return d.toLocaleDateString('ms-MY', { day: '2-digit', month: 'long', year: 'numeric' });
}
function money2(n) { return (Number(n) || 0).toLocaleString('ms-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

// Jumlah dalam perkataan Bahasa Melayu (ringgit & sen)
function amountInWordsBM(amount) {
  const ones = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'lapan', 'sembilan', 'sepuluh', 'sebelas'];
  function below1000(n) {
    let out = '';
    const ratus = Math.floor(n / 100), baki = n % 100;
    if (ratus === 1) out += 'seratus ';
    else if (ratus > 1) out += ones[ratus] + ' ratus ';
    if (baki > 0) {
      if (baki < 12) out += ones[baki] + ' ';
      else if (baki < 20) out += ones[baki - 10] + ' belas ';
      else {
        out += ones[Math.floor(baki / 10)] + ' puluh ';
        if (baki % 10) out += ones[baki % 10] + ' ';
      }
    }
    return out.trim();
  }
  function words(n) {
    if (n === 0) return 'sifar';
    const scales = [[1000000000, 'bilion'], [1000000, 'juta'], [1000, 'ribu']];
    let out = '';
    for (const [val, label] of scales) {
      if (n >= val) {
        const q = Math.floor(n / val);
        out += (val === 1000 && q === 1 ? 'seribu' : words(q) + ' ' + label) + ' ';
        n %= val;
      }
    }
    if (n > 0) out += below1000(n) + ' ';
    return out.trim();
  }
  const total = Math.round((Number(amount) || 0) * 100);
  const ringgit = Math.floor(total / 100), sen = total % 100;
  let text = words(ringgit) + ' ringgit';
  if (sen > 0) text += ' dan ' + words(sen) + ' sen';
  text += ' sahaja';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function nextDocNo(docType) {
  const year = new Date().getFullYear();
  const prefix = docType === 'SEBUT_HARGA' ? 'QT' : ((state.settings.invoicePrefix || 'INV').toUpperCase() || 'INV');
  const used = new Set((state.invoices || []).map(x => String(x.docNo || '').toUpperCase()));
  let n = (state.invoices || []).filter(x => x.docType === docType && String(x.docNo || '').includes('/' + year + '/')).length + 1;
  let candidate;
  do { candidate = prefix + '/' + year + '/' + String(n).padStart(4, '0'); n++; } while (used.has(candidate.toUpperCase()));
  return candidate;
}

function invoiceTotalsFrom(items, discount, taxRate, delivery) {
  const subtotal = (items || []).reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
  const disc = Math.min(Math.max(0, Number(discount) || 0), subtotal);
  const taxable = Math.max(0, subtotal - disc);
  const taxAmount = taxable * (Number(taxRate) || 0) / 100;
  const total = taxable + taxAmount + Math.max(0, Number(delivery) || 0);
  return { subtotal, discount: disc, taxAmount, total };
}
function invoiceBalance(inv) { return Math.max(0, (Number(inv.total) || 0) - (Number(inv.amountPaid) || 0)); }
function invoiceDisplayStatus(inv) {
  if (inv.docType === 'INVOIS' && ['Belum Bayar', 'Sebahagian Bayar', 'Dihantar'].includes(inv.status) && inv.dueDate && inv.dueDate < todayISO() && invoiceBalance(inv) > 0.004) return 'Lewat Bayar';
  return inv.status || 'Draf';
}
function invoiceOutstandingTotal() {
  return (state.invoices || []).filter(x => x.docType === 'INVOIS' && x.status !== 'Batal' && x.status !== 'Draf')
    .reduce((s, x) => s + invoiceBalance(x), 0);
}
function invoicePaidTotal() {
  return (state.invoices || []).filter(x => x.docType === 'INVOIS' && x.status !== 'Batal')
    .reduce((s, x) => s + (Number(x.amountPaid) || 0), 0);
}

function renderInvoiceView() {
  if (!Array.isArray(state.invoices)) state.invoices = [];
  if (!Array.isArray(state.customers)) state.customers = [];
  const sel = document.getElementById('invCustomerSelect');
  sel.innerHTML = '<option value="">— Pelanggan baharu / taip manual —</option>' +
    state.customers.map(c => `<option value="${escHtml(c.customerId)}">${escHtml(c.name)}</option>`).join('');
  const prodSel = document.getElementById('invProductSelect');
  prodSel.innerHTML = state.products.length
    ? state.products.map(p => `<option value="${escHtml(p.id)}">${escHtml(p.icon || '📦')} ${escHtml(p.name)} — ${formatRM(p.price)} (stok ${p.stock})</option>`).join('')
    : '<option value="">Tiada produk dalam POS</option>';
  if (!document.getElementById('invDocNo').value) resetInvoiceForm(false);
  renderInvoiceStats();
  renderInvoiceList();
  renderInvoiceItems();
}

function renderInvoiceStats() {
  const invs = (state.invoices || []).filter(x => x.docType === 'INVOIS' && x.status !== 'Batal');
  const quotes = (state.invoices || []).filter(x => x.docType === 'SEBUT_HARGA' && x.status !== 'Batal');
  const overdue = invs.filter(x => invoiceDisplayStatus(x) === 'Lewat Bayar');
  document.getElementById('invoiceStatsGrid').innerHTML = `
    <div class="stat-card"><small>Jumlah Invois (${invs.length})</small><h2>${formatRM(invs.reduce((s, x) => s + (Number(x.total) || 0), 0))}</h2></div>
    <div class="stat-card"><small>Belum Diterima (Hutang Pelanggan)</small><h2 style="color:#b45309;">${formatRM(invoiceOutstandingTotal())}</h2></div>
    <div class="stat-card"><small>Lewat Bayar (${overdue.length} invois)</small><h2 style="color:#b91c1c;">${formatRM(overdue.reduce((s, x) => s + invoiceBalance(x), 0))}</h2></div>
    <div class="stat-card"><small>Sebut Harga Aktif (${quotes.length})</small><h2>${formatRM(quotes.reduce((s, x) => s + (Number(x.total) || 0), 0))}</h2></div>`;
}

function resetInvoiceForm(renderList = true) {
  invoiceItems = [];
  document.getElementById('invEditId').value = '';
  document.getElementById('invDocType').value = 'INVOIS';
  document.getElementById('invDocNo').value = nextDocNo('INVOIS');
  document.getElementById('invDocDate').value = todayISO();
  document.getElementById('invDueDate').value = addDaysISO(todayISO(), state.settings.paymentTermsDays ?? 30);
  ['invCustomerSelect', 'invCustomerName', 'invContactPerson', 'invCustomerAddress', 'invCustomerPhone', 'invCustomerEmail', 'invLoNo', 'invLoDate', 'invReferenceNo', 'invNotes'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('invDiscount').value = 0;
  document.getElementById('invTaxRate').value = state.settings.taxRate || 0;
  document.getElementById('invDelivery').value = 0;
  document.getElementById('invStatus').value = 'Draf';
  document.getElementById('invTerms').value = 'Bayaran hendaklah dibuat dalam tempoh ' + (state.settings.paymentTermsDays ?? 30) + ' hari dari tarikh invois. Sila nyatakan nombor invois semasa membuat bayaran.';
  document.getElementById('invoiceFormTitle').textContent = '➕ Buat Invois / Sebut Harga';
  document.getElementById('convertInvoiceBtn').style.display = 'none';
  renderInvoiceItems();
  if (renderList) renderInvoiceList();
}

function renderInvoiceItems() {
  const wrap = document.getElementById('invItemsList');
  if (!wrap) return;
  if (!invoiceItems.length) {
    wrap.innerHTML = '<div class="inv-empty">Belum ada item. Tambah dari produk POS atau item manual.</div>';
  } else {
    wrap.innerHTML = invoiceItems.map((it, idx) => `
      <div class="inv-item-row">
        <div class="form-group" style="flex:2;min-width:150px;">
          <label>Item ${idx + 1}</label>
          <input type="text" class="form-control" value="${escHtml(it.name)}" oninput="updateInvItem(${idx},'name',this.value)" placeholder="Nama item / servis" />
        </div>
        <div class="form-group" style="width:76px;">
          <label>Kuantiti</label>
          <input type="number" class="form-control" min="0" step="0.01" value="${Number(it.qty) || 0}" oninput="updateInvItem(${idx},'qty',this.value)" />
        </div>
        <div class="form-group" style="width:82px;">
          <label>Unit</label>
          <input type="text" class="form-control" value="${escHtml(it.unit || 'unit')}" oninput="updateInvItem(${idx},'unit',this.value)" />
        </div>
        <div class="form-group" style="width:110px;">
          <label>Harga Seunit (RM)</label>
          <input type="number" class="form-control" min="0" step="0.10" value="${Number(it.price) || 0}" oninput="updateInvItem(${idx},'price',this.value)" />
        </div>
        <div class="inv-item-amount">${formatRM((Number(it.qty) || 0) * (Number(it.price) || 0))}</div>
        <button class="btn btn-danger" type="button" style="padding:8px 10px;" onclick="removeInvItem(${idx})">🗑️</button>
      </div>`).join('');
  }
  updateInvoiceTotalsText();
}
window.updateInvItem = function(idx, field, value) {
  if (!invoiceItems[idx]) return;
  invoiceItems[idx][field] = (field === 'qty' || field === 'price') ? (parseFloat(value) || 0) : value;
  const row = document.querySelectorAll('.inv-item-row')[idx];
  if (row) row.querySelector('.inv-item-amount').textContent = formatRM((Number(invoiceItems[idx].qty) || 0) * (Number(invoiceItems[idx].price) || 0));
  updateInvoiceTotalsText();
};
window.removeInvItem = function(idx) { invoiceItems.splice(idx, 1); renderInvoiceItems(); };

function updateInvoiceTotalsText() {
  const t = invoiceTotalsFrom(invoiceItems,
    document.getElementById('invDiscount')?.value,
    document.getElementById('invTaxRate')?.value,
    document.getElementById('invDelivery')?.value);
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('invSubtotalText', formatRM(t.subtotal));
  set('invTaxText', formatRM(t.taxAmount));
  set('invGrandTotalText', formatRM(t.total));
  set('invAmountWords', t.total > 0 ? amountInWordsBM(t.total) : '');
  return t;
}

function collectInvoiceForm(statusOverride) {
  const editId = document.getElementById('invEditId').value;
  const existing = (state.invoices || []).find(x => x.invoiceId === editId);
  const docType = document.getElementById('invDocType').value;
  const discount = parseFloat(document.getElementById('invDiscount').value) || 0;
  const taxRate = parseFloat(document.getElementById('invTaxRate').value) || 0;
  const delivery = parseFloat(document.getElementById('invDelivery').value) || 0;
  const t = invoiceTotalsFrom(invoiceItems, discount, taxRate, delivery);
  const amountPaid = existing ? (Number(existing.amountPaid) || 0) : 0;
  let status = statusOverride || document.getElementById('invStatus').value;
  if (docType === 'INVOIS' && amountPaid >= t.total - 0.004 && t.total > 0 && status !== 'Batal') status = 'Sudah Bayar';
  else if (docType === 'INVOIS' && amountPaid > 0 && status !== 'Batal') status = 'Sebahagian Bayar';
  return {
    invoiceId: editId || ('DOC' + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 900 + 100)),
    docType,
    docNo: document.getElementById('invDocNo').value.trim(),
    docDate: document.getElementById('invDocDate').value || todayISO(),
    dueDate: document.getElementById('invDueDate').value || '',
    status,
    customerId: document.getElementById('invCustomerSelect').value || (existing ? existing.customerId || '' : ''),
    customerName: document.getElementById('invCustomerName').value.trim(),
    customerAddress: document.getElementById('invCustomerAddress').value.trim(),
    customerPhone: document.getElementById('invCustomerPhone').value.trim(),
    customerEmail: document.getElementById('invCustomerEmail').value.trim(),
    contactPerson: document.getElementById('invContactPerson').value.trim(),
    loNo: document.getElementById('invLoNo').value.trim(),
    loDate: document.getElementById('invLoDate').value || '',
    referenceNo: document.getElementById('invReferenceNo').value.trim(),
    items: structuredClone(invoiceItems),
    subtotal: t.subtotal, discount: t.discount, taxRate, taxAmount: t.taxAmount,
    deliveryCharge: delivery, total: t.total,
    amountPaid,
    paymentMethod: existing ? existing.paymentMethod || '' : '',
    paymentDate: existing ? existing.paymentDate || '' : '',
    paymentRef: existing ? existing.paymentRef || '' : '',
    notes: document.getElementById('invNotes').value.trim(),
    terms: document.getElementById('invTerms').value.trim(),
    stockDeducted: existing ? !!existing.stockDeducted : false,
    createdAt: existing ? existing.createdAt || new Date().toISOString() : new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

async function saveInvoice(statusOverride, printAfter = false) {
  const inv = collectInvoiceForm(statusOverride);
  if (!inv.customerName) return showToast('Sila masukkan nama pelanggan / sekolah / jabatan.');
  if (!inv.docNo) return showToast('Sila masukkan nombor dokumen.');
  if (!inv.items.length || inv.items.some(it => !String(it.name || '').trim() || !(Number(it.qty) > 0))) {
    return showToast('Sila tambah sekurang-kurangnya satu item dengan kuantiti yang sah.');
  }
  const dup = (state.invoices || []).find(x => x.invoiceId !== inv.invoiceId && String(x.docNo || '').toUpperCase() === inv.docNo.toUpperCase());
  if (dup) return showToast('Nombor dokumen ' + inv.docNo + ' sudah digunakan. Sila guna nombor lain.');

  // Simpan pelanggan baharu / kemas kini pelanggan sedia ada
  let customer = (state.customers || []).find(c => c.customerId && c.customerId === inv.customerId)
    || (state.customers || []).find(c => String(c.name || '').trim().toLowerCase() === inv.customerName.toLowerCase());
  if (!customer) {
    customer = { customerId: 'CUST' + Date.now().toString(36).toUpperCase(), createdAt: new Date().toISOString() };
    state.customers.push(customer);
  }
  Object.assign(customer, {
    name: inv.customerName, address: inv.customerAddress, phone: inv.customerPhone,
    email: inv.customerEmail, contactPerson: inv.contactPerson, updatedAt: new Date().toISOString()
  });
  inv.customerId = customer.customerId;

  // Tolak stok sekali sahaja bila invois disahkan (bukan draf / sebut harga / batal)
  const stockUpdates = [];
  const shouldDeduct = inv.docType === 'INVOIS' && !['Draf', 'Batal'].includes(inv.status) && !inv.stockDeducted;
  if (shouldDeduct) {
    inv.items.forEach(it => {
      if (!it.productId) return;
      const prod = state.products.find(p => p.id === it.productId);
      if (prod) {
        prod.stock = Math.max(0, (Number(prod.stock) || 0) - (Number(it.qty) || 0));
        stockUpdates.push({ id: prod.id, delta: -(Number(it.qty) || 0) });
      }
    });
    inv.stockDeducted = true;
  }

  const idx = (state.invoices || []).findIndex(x => x.invoiceId === inv.invoiceId);
  if (idx >= 0) state.invoices[idx] = inv; else state.invoices.unshift(inv);
  saveLocalState();
  renderInvoiceView();
  renderProducts();
  loadInvoiceToForm(inv.invoiceId);

  queuePost({ action: 'saveInvoice', invoice: structuredClone(inv), customer: structuredClone(customer), stockUpdates }, 'invoice:' + inv.invoiceId);
  showToast((inv.docType === 'SEBUT_HARGA' ? 'Sebut harga ' : 'Invois ') + inv.docNo + ' disimpan.');
  if (printAfter) printInvoiceDoc(inv);
  return inv;
}

function loadInvoiceToForm(invoiceId) {
  const inv = (state.invoices || []).find(x => x.invoiceId === invoiceId);
  if (!inv) return;
  invoiceItems = structuredClone(inv.items || []);
  document.getElementById('invEditId').value = inv.invoiceId;
  document.getElementById('invDocType').value = inv.docType || 'INVOIS';
  document.getElementById('invDocNo').value = inv.docNo || '';
  document.getElementById('invDocDate').value = String(inv.docDate || todayISO()).slice(0, 10);
  document.getElementById('invDueDate').value = String(inv.dueDate || '').slice(0, 10);
  document.getElementById('invCustomerSelect').value = inv.customerId || '';
  document.getElementById('invCustomerName').value = inv.customerName || '';
  document.getElementById('invContactPerson').value = inv.contactPerson || '';
  document.getElementById('invCustomerAddress').value = inv.customerAddress || '';
  document.getElementById('invCustomerPhone').value = inv.customerPhone || '';
  document.getElementById('invCustomerEmail').value = inv.customerEmail || '';
  document.getElementById('invLoNo').value = inv.loNo || '';
  document.getElementById('invLoDate').value = String(inv.loDate || '').slice(0, 10);
  document.getElementById('invReferenceNo').value = inv.referenceNo || '';
  document.getElementById('invDiscount').value = inv.discount || 0;
  document.getElementById('invTaxRate').value = inv.taxRate || 0;
  document.getElementById('invDelivery').value = inv.deliveryCharge || 0;
  document.getElementById('invStatus').value = ['Draf', 'Dihantar', 'Belum Bayar', 'Sebahagian Bayar', 'Sudah Bayar', 'Batal'].includes(inv.status) ? inv.status : 'Draf';
  document.getElementById('invNotes').value = inv.notes || '';
  document.getElementById('invTerms').value = inv.terms || '';
  document.getElementById('invoiceFormTitle').textContent = '✏️ ' + (inv.docType === 'SEBUT_HARGA' ? 'Sebut Harga ' : 'Invois ') + inv.docNo;
  document.getElementById('convertInvoiceBtn').style.display = inv.docType === 'SEBUT_HARGA' ? 'block' : 'none';
  renderInvoiceItems();
}
window.editInvoice = function(id) { loadInvoiceToForm(id); window.scrollTo({ top: 0, behavior: 'smooth' }); };
window.printInvoiceById = function(id) {
  const inv = (state.invoices || []).find(x => x.invoiceId === id);
  if (inv) printInvoiceDoc(inv);
};
window.convertQuoteToInvoice = async function(id) {
  const quote = (state.invoices || []).find(x => x.invoiceId === id);
  if (!quote) return;
  loadInvoiceToForm(id);
  document.getElementById('invEditId').value = '';
  document.getElementById('invDocType').value = 'INVOIS';
  document.getElementById('invDocNo').value = nextDocNo('INVOIS');
  document.getElementById('invDocDate').value = todayISO();
  document.getElementById('invDueDate').value = addDaysISO(todayISO(), state.settings.paymentTermsDays ?? 30);
  document.getElementById('invReferenceNo').value = quote.docNo;
  document.getElementById('invStatus').value = 'Belum Bayar';
  document.getElementById('invoiceFormTitle').textContent = '🔁 Invois baharu dari sebut harga ' + quote.docNo;
  document.getElementById('convertInvoiceBtn').style.display = 'none';
  if (!document.getElementById('invLoNo').value) showToast('Masukkan No. LO dahulu, kemudian Sahkan & Simpan.');
  else showToast('Semak maklumat LO, kemudian Sahkan & Simpan invois.');
  window.scrollTo({ top: 0, behavior: 'smooth' });
};
window.deleteInvoice = async function(id) {
  const inv = (state.invoices || []).find(x => x.invoiceId === id);
  if (!inv || !confirm('Padam dokumen ' + inv.docNo + '? Stok yang telah ditolak akan dipulangkan.')) return;
  const stockUpdates = [];
  if (inv.stockDeducted) {
    (inv.items || []).forEach(it => {
      if (!it.productId) return;
      const prod = state.products.find(p => p.id === it.productId);
      if (prod) {
        prod.stock = (Number(prod.stock) || 0) + (Number(it.qty) || 0);
        stockUpdates.push({ id: prod.id, delta: (Number(it.qty) || 0) });
      }
    });
  }
  state.invoices = state.invoices.filter(x => x.invoiceId !== id);
  saveLocalState();
  resetInvoiceForm(false);
  renderInvoiceView();
  renderProducts();
  queuePost({ action: 'deleteInvoice', invoiceId: id, stockUpdates });
  showToast('Dokumen ' + inv.docNo + ' dipadam.');
};
window.openPayInvoice = function(id) {
  const inv = (state.invoices || []).find(x => x.invoiceId === id);
  if (!inv) return;
  document.getElementById('payInvoiceId').value = id;
  document.getElementById('payInvoiceSummary').innerHTML =
    '<strong>' + escHtml(inv.docNo) + '</strong> — ' + escHtml(inv.customerName) +
    (inv.loNo ? '<br>No. LO: ' + escHtml(inv.loNo) : '') +
    '<br>Jumlah: ' + formatRM(inv.total) + ' | Sudah bayar: ' + formatRM(inv.amountPaid || 0) +
    ' | <strong>Baki: ' + formatRM(invoiceBalance(inv)) + '</strong>';
  document.getElementById('payInvoiceAmount').value = invoiceBalance(inv).toFixed(2);
  document.getElementById('payInvoiceDate').value = todayISO();
  document.getElementById('payInvoiceRef').value = inv.paymentRef || '';
  document.getElementById('payInvoiceModal').classList.add('open');
};

function statusBadgeClass(status) {
  return { 'Sudah Bayar': 'badge-paid', 'Belum Bayar': 'badge-unpaid', 'Sebahagian Bayar': 'badge-partial', 'Lewat Bayar': 'badge-overdue', 'Dihantar': 'badge-sent', 'Draf': 'badge-draft', 'Batal': 'badge-cancel' }[status] || 'badge-draft';
}
function renderInvoiceList() {
  const wrap = document.getElementById('invoiceList');
  if (!wrap) return;
  const q = (document.getElementById('invSearchInput')?.value || '').trim().toLowerCase();
  const filter = document.getElementById('invStatusFilter')?.value || '';
  let list = [...(state.invoices || [])].sort((a, b) => String(b.docDate || '').localeCompare(String(a.docDate || '')));
  if (q) list = list.filter(x => [x.docNo, x.customerName, x.loNo, x.referenceNo].join(' ').toLowerCase().includes(q));
  if (filter) list = list.filter(x => invoiceDisplayStatus(x) === filter);
  if (!list.length) {
    wrap.innerHTML = '<div class="inv-empty">Belum ada dokumen. Buat invois atau sebut harga pertama di borang sebelah.</div>';
    return;
  }
  wrap.innerHTML = list.map(inv => {
    const status = invoiceDisplayStatus(inv);
    const balance = invoiceBalance(inv);
    return `<div class="invoice-card">
      <div class="invoice-card-head">
        <div>
          <strong>${escHtml(inv.docNo)}</strong>
          <span class="doc-type-pill">${inv.docType === 'SEBUT_HARGA' ? 'SEBUT HARGA' : 'INVOIS'}</span>
          <div class="invoice-card-sub">${escHtml(inv.customerName)}${inv.loNo ? ' • LO: ' + escHtml(inv.loNo) : ''}</div>
          <div class="invoice-card-sub">${formatDateMY(inv.docDate)}${inv.dueDate ? ' • Akhir bayar: ' + formatDateMY(inv.dueDate) : ''}</div>
        </div>
        <div style="text-align:right;">
          <div class="invoice-card-total">${formatRM(inv.total)}</div>
          ${inv.docType === 'INVOIS' && balance > 0.004 && inv.status !== 'Batal' ? `<div class="invoice-card-sub">Baki ${formatRM(balance)}</div>` : ''}
          <span class="status-badge ${statusBadgeClass(status)}">${escHtml(status)}</span>
        </div>
      </div>
      <div class="invoice-card-actions">
        <button class="btn btn-outline" onclick="editInvoice('${inv.invoiceId}')">✏️ Edit</button>
        <button class="btn btn-primary" onclick="printInvoiceById('${inv.invoiceId}')">🖨️ Cetak A4</button>
        ${inv.docType === 'SEBUT_HARGA' ? `<button class="btn btn-warning" onclick="convertQuoteToInvoice('${inv.invoiceId}')">🔁 Jadi Invois</button>` : ''}
        ${inv.docType === 'INVOIS' && balance > 0.004 && inv.status !== 'Batal' ? `<button class="btn btn-success" onclick="openPayInvoice('${inv.invoiceId}')">💳 Rekod Bayaran</button>` : ''}
        ${inv.docType === 'INVOIS' && (Number(inv.amountPaid) || 0) > 0 ? `<button class="btn btn-outline" onclick="printPaymentReceiptById('${inv.invoiceId}')">🧾 Resit Bayaran</button>` : ''}
        <button class="btn btn-danger" onclick="deleteInvoice('${inv.invoiceId}')">🗑️</button>
      </div>
    </div>`;
  }).join('');
}
window.printPaymentReceiptById = function(id) {
  const inv = (state.invoices || []).find(x => x.invoiceId === id);
  if (inv) printPaymentReceipt(inv);
};

// --- Cetakan dokumen korporat A4 ---
function corporateLetterhead(title, docNo) {
  const s = state.settings;
  const initials = String(s.shopName || 'POS').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || 'POS';
  return `<div class="corp-head">
    <div class="corp-brand">
      <div class="corp-logo">${escHtml(initials)}</div>
      <div>
        <div class="corp-shop">${escHtml(s.shopName || '')}</div>
        ${s.regNo ? `<div class="corp-small">No. Pendaftaran: ${escHtml(s.regNo)}</div>` : ''}
        <div class="corp-small">${escHtml(s.shopAddress || '')}</div>
        <div class="corp-small">${s.shopPhone ? 'Tel: ' + escHtml(s.shopPhone) : ''}${s.shopEmail ? ' &nbsp;|&nbsp; Emel: ' + escHtml(s.shopEmail) : ''}</div>
      </div>
    </div>
    <div class="corp-title-box">
      <div class="corp-title">${escHtml(title)}</div>
      <div class="corp-docno">${escHtml(docNo || '')}</div>
    </div>
  </div>
  <div class="corp-gold-line"></div>`;
}
function printInvoiceDoc(inv) {
  const s = state.settings;
  const isQuote = inv.docType === 'SEBUT_HARGA';
  const balance = invoiceBalance(inv);
  const area = document.getElementById('printArea');
  area.className = 'print-a4';
  area.innerHTML = `<div class="corp-doc">
    ${corporateLetterhead(isQuote ? 'SEBUT HARGA' : 'INVOIS', inv.docNo)}
    <div class="corp-meta-grid">
      <div class="corp-box">
        <div class="corp-box-title">${isQuote ? 'SEBUT HARGA KEPADA' : 'INVOIS KEPADA'}</div>
        <div class="corp-customer">${escHtml(inv.customerName)}</div>
        ${inv.contactPerson ? `<div>Untuk Perhatian: ${escHtml(inv.contactPerson)}</div>` : ''}
        <div class="corp-pre">${escHtml(inv.customerAddress || '')}</div>
        ${inv.customerPhone ? `<div>Tel: ${escHtml(inv.customerPhone)}</div>` : ''}
        ${inv.customerEmail ? `<div>Emel: ${escHtml(inv.customerEmail)}</div>` : ''}
      </div>
      <div class="corp-box">
        <table class="corp-meta-table">
          <tr><td>No. ${isQuote ? 'Sebut Harga' : 'Invois'}</td><td><strong>${escHtml(inv.docNo)}</strong></td></tr>
          <tr><td>Tarikh</td><td>${formatDateMY(inv.docDate)}</td></tr>
          ${!isQuote && inv.dueDate ? `<tr><td>Tarikh Akhir Bayaran</td><td><strong>${formatDateMY(inv.dueDate)}</strong></td></tr>` : ''}
          ${inv.loNo ? `<tr class="corp-lo-row"><td>No. LO</td><td><strong>${escHtml(inv.loNo)}</strong></td></tr>` : ''}
          ${inv.loDate ? `<tr><td>Tarikh LO</td><td>${formatDateMY(inv.loDate)}</td></tr>` : ''}
          ${inv.referenceNo ? `<tr><td>Rujukan</td><td>${escHtml(inv.referenceNo)}</td></tr>` : ''}
          <tr><td>Status</td><td>${escHtml(invoiceDisplayStatus(inv))}</td></tr>
        </table>
      </div>
    </div>
    <table class="corp-items">
      <thead><tr><th style="width:34px;">Bil</th><th>Perkara / Penerangan</th><th style="width:76px;text-align:right;">Kuantiti</th><th style="width:64px;">Unit</th><th style="width:104px;text-align:right;">Harga Seunit (RM)</th><th style="width:112px;text-align:right;">Jumlah (RM)</th></tr></thead>
      <tbody>
        ${(inv.items || []).map((it, i) => `<tr>
          <td>${i + 1}</td><td>${escHtml(it.name)}</td>
          <td style="text-align:right;">${Number(it.qty) || 0}</td><td>${escHtml(it.unit || 'unit')}</td>
          <td style="text-align:right;">${money2(it.price)}</td>
          <td style="text-align:right;">${money2((Number(it.qty) || 0) * (Number(it.price) || 0))}</td></tr>`).join('')}
      </tbody>
    </table>
    <div class="corp-bottom-grid">
      <div>
        <div class="corp-words"><strong>Jumlah dalam perkataan:</strong><br>${escHtml(amountInWordsBM(inv.total))}</div>
        ${inv.notes ? `<div class="corp-note"><strong>Catatan:</strong> ${escHtml(inv.notes)}</div>` : ''}
        ${!isQuote && (s.bankName || s.bankAccount) ? `<div class="corp-bank">
          <strong>Maklumat Bayaran</strong><br>
          ${s.bankName ? 'Bank: ' + escHtml(s.bankName) + '<br>' : ''}
          ${s.bankHolder ? 'Nama Akaun: ' + escHtml(s.bankHolder) + '<br>' : ''}
          ${s.bankAccount ? 'No. Akaun: <strong>' + escHtml(s.bankAccount) + '</strong>' : ''}
        </div>` : ''}
        ${inv.terms ? `<div class="corp-note"><strong>Syarat:</strong> ${escHtml(inv.terms)}</div>` : ''}
      </div>
      <table class="corp-totals">
        <tr><td>Subjumlah</td><td>${money2(inv.subtotal)}</td></tr>
        ${(Number(inv.discount) || 0) > 0 ? `<tr><td>Diskaun</td><td>-${money2(inv.discount)}</td></tr>` : ''}
        ${(Number(inv.taxAmount) || 0) > 0 ? `<tr><td>SST (${Number(inv.taxRate) || 0}%)</td><td>${money2(inv.taxAmount)}</td></tr>` : ''}
        ${(Number(inv.deliveryCharge) || 0) > 0 ? `<tr><td>Caj Penghantaran</td><td>${money2(inv.deliveryCharge)}</td></tr>` : ''}
        <tr class="corp-grand"><td>JUMLAH (RM)</td><td>${money2(inv.total)}</td></tr>
        ${(Number(inv.amountPaid) || 0) > 0 ? `<tr><td>Sudah Dibayar</td><td>${money2(inv.amountPaid)}</td></tr>
        <tr class="corp-balance"><td>Baki Perlu Dibayar (RM)</td><td>${money2(balance)}</td></tr>` : ''}
      </table>
    </div>
    <div class="corp-sign-grid">
      <div>
        <div class="corp-sign-space"></div>
        <div class="corp-sign-line">Tandatangan &amp; Cop Pelanggan</div>
        <div class="corp-small">Nama / Tarikh:</div>
      </div>
      <div>
        <div class="corp-sign-space"></div>
        <div class="corp-sign-line">${escHtml(s.signatoryName || s.shopName || '')}</div>
        <div class="corp-small">${escHtml(s.signatoryTitle || '')}${s.signatoryName ? ' — ' : ''}${escHtml(s.shopName || '')}</div>
      </div>
    </div>
    <div class="corp-footer">Dokumen ini dijana secara elektronik oleh ${escHtml(s.shopName || '')}. ${escHtml(s.receiptFooter || '')}</div>
  </div>`;
  window.print();
}
function printPaymentReceipt(inv) {
  const s = state.settings;
  const area = document.getElementById('printArea');
  area.className = 'print-a4';
  const receiptNo = 'RCP/' + String(inv.docNo || '').replace(/[^A-Z0-9]/gi, '-');
  area.innerHTML = `<div class="corp-doc">
    ${corporateLetterhead('RESIT BAYARAN', receiptNo)}
    <div class="corp-meta-grid">
      <div class="corp-box">
        <div class="corp-box-title">DITERIMA DARIPADA</div>
        <div class="corp-customer">${escHtml(inv.customerName)}</div>
        ${inv.contactPerson ? `<div>Untuk Perhatian: ${escHtml(inv.contactPerson)}</div>` : ''}
        <div class="corp-pre">${escHtml(inv.customerAddress || '')}</div>
      </div>
      <div class="corp-box">
        <table class="corp-meta-table">
          <tr><td>No. Resit</td><td><strong>${escHtml(receiptNo)}</strong></td></tr>
          <tr><td>Tarikh Bayaran</td><td>${formatDateMY(inv.paymentDate || todayISO())}</td></tr>
          <tr><td>No. Invois</td><td><strong>${escHtml(inv.docNo)}</strong></td></tr>
          ${inv.loNo ? `<tr class="corp-lo-row"><td>No. LO</td><td><strong>${escHtml(inv.loNo)}</strong></td></tr>` : ''}
          <tr><td>Kaedah Bayaran</td><td>${escHtml(inv.paymentMethod || '-')}</td></tr>
          ${inv.paymentRef ? `<tr><td>No. Rujukan</td><td>${escHtml(inv.paymentRef)}</td></tr>` : ''}
        </table>
      </div>
    </div>
    <table class="corp-items">
      <thead><tr><th>Perkara</th><th style="width:140px;text-align:right;">Jumlah (RM)</th></tr></thead>
      <tbody>
        <tr><td>Bayaran bagi Invois ${escHtml(inv.docNo)}${inv.loNo ? ' (LO: ' + escHtml(inv.loNo) + ')' : ''}</td><td style="text-align:right;">${money2(inv.amountPaid)}</td></tr>
        <tr><td>Jumlah Invois</td><td style="text-align:right;">${money2(inv.total)}</td></tr>
        <tr><td><strong>Baki Selepas Bayaran</strong></td><td style="text-align:right;"><strong>${money2(invoiceBalance(inv))}</strong></td></tr>
      </tbody>
    </table>
    <div class="corp-words"><strong>Jumlah diterima dalam perkataan:</strong><br>${escHtml(amountInWordsBM(inv.amountPaid))}</div>
    <div class="corp-sign-grid">
      <div></div>
      <div>
        <div class="corp-sign-space"></div>
        <div class="corp-sign-line">${escHtml(s.signatoryName || s.shopName || '')}</div>
        <div class="corp-small">${escHtml(s.signatoryTitle || '')} — ${escHtml(s.shopName || '')}</div>
      </div>
    </div>
    <div class="corp-footer">Terima kasih atas bayaran anda. Resit ini dijana secara elektronik dan sah tanpa tandatangan manual jika dicetak dari sistem.</div>
  </div>`;
  window.print();
}

// --- Event modul invois ---
document.getElementById('newInvoiceBtn').addEventListener('click', () => resetInvoiceForm());
document.getElementById('resetInvoiceBtn').addEventListener('click', () => resetInvoiceForm());
document.getElementById('invDocType').addEventListener('change', (e) => {
  if (!document.getElementById('invEditId').value) document.getElementById('invDocNo').value = nextDocNo(e.target.value);
  document.getElementById('invStatus').value = e.target.value === 'SEBUT_HARGA' ? 'Dihantar' : 'Belum Bayar';
});
document.getElementById('invDocDate').addEventListener('change', (e) => {
  document.getElementById('invDueDate').value = addDaysISO(e.target.value || todayISO(), state.settings.paymentTermsDays ?? 30);
});
document.getElementById('invCustomerSelect').addEventListener('change', (e) => {
  const c = (state.customers || []).find(x => x.customerId === e.target.value);
  if (!c) return;
  document.getElementById('invCustomerName').value = c.name || '';
  document.getElementById('invContactPerson').value = c.contactPerson || '';
  document.getElementById('invCustomerAddress').value = c.address || '';
  document.getElementById('invCustomerPhone').value = c.phone || '';
  document.getElementById('invCustomerEmail').value = c.email || '';
});
document.getElementById('addInvProductBtn').addEventListener('click', () => {
  const id = document.getElementById('invProductSelect').value;
  const p = state.products.find(x => x.id === id);
  if (!p) return showToast('Tiada produk dipilih.');
  const existing = invoiceItems.find(it => it.productId === p.id);
  if (existing) existing.qty = (Number(existing.qty) || 0) + 1;
  else invoiceItems.push({ productId: p.id, name: p.name, qty: 1, unit: 'unit', price: Number(p.price) || 0, costPrice: Number(p.costPrice) || 0 });
  renderInvoiceItems();
});
document.getElementById('addInvManualBtn').addEventListener('click', () => {
  invoiceItems.push({ productId: '', name: '', qty: 1, unit: 'unit', price: 0, costPrice: 0 });
  renderInvoiceItems();
  const inputs = document.querySelectorAll('.inv-item-row input[type="text"]');
  if (inputs.length) inputs[inputs.length - 3]?.focus();
});
['invDiscount', 'invTaxRate', 'invDelivery'].forEach(id => document.getElementById(id).addEventListener('input', updateInvoiceTotalsText));
document.getElementById('saveInvoiceDraftBtn').addEventListener('click', () => saveInvoice('Draf'));
document.getElementById('saveInvoiceBtn').addEventListener('click', () => {
  const type = document.getElementById('invDocType').value;
  const current = document.getElementById('invStatus').value;
  saveInvoice(current === 'Draf' ? (type === 'SEBUT_HARGA' ? 'Dihantar' : 'Belum Bayar') : current);
});
document.getElementById('printInvoiceFormBtn').addEventListener('click', async () => {
  const inv = await saveInvoice(document.getElementById('invStatus').value, false);
  if (inv) printInvoiceDoc(inv);
});
document.getElementById('convertInvoiceBtn').addEventListener('click', () => {
  const id = document.getElementById('invEditId').value;
  if (id) convertQuoteToInvoice(id);
});
document.getElementById('invSearchInput').addEventListener('input', renderInvoiceList);
document.getElementById('invStatusFilter').addEventListener('change', renderInvoiceList);
document.getElementById('exportInvoiceCsvBtn').addEventListener('click', () => {
  if (!(state.invoices || []).length) return showToast('Tiada data invois.');
  const escCsv = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = [['Jenis', 'No Dokumen', 'Tarikh', 'Tarikh Akhir Bayaran', 'Pelanggan', 'No LO', 'Tarikh LO', 'Status', 'Jumlah (RM)', 'Sudah Bayar (RM)', 'Baki (RM)']];
  state.invoices.forEach(x => rows.push([x.docType, x.docNo, x.docDate, x.dueDate, x.customerName, x.loNo, x.loDate, invoiceDisplayStatus(x), (Number(x.total) || 0).toFixed(2), (Number(x.amountPaid) || 0).toFixed(2), invoiceBalance(x).toFixed(2)]));
  const blob = new Blob(['\ufeff' + rows.map(r => r.map(escCsv).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'Invois_LO_' + CURRENT_SHOP_ID + '_' + todayISO() + '.csv';
  a.click();
});
document.getElementById('closePayInvoiceBtn').addEventListener('click', () => document.getElementById('payInvoiceModal').classList.remove('open'));
document.getElementById('confirmPayInvoiceBtn').addEventListener('click', async () => {
  const id = document.getElementById('payInvoiceId').value;
  const inv = (state.invoices || []).find(x => x.invoiceId === id);
  if (!inv) return;
  const amount = parseFloat(document.getElementById('payInvoiceAmount').value) || 0;
  if (amount <= 0) return showToast('Masukkan jumlah bayaran yang sah.');
  inv.amountPaid = Math.min(Number(inv.total) || 0, (Number(inv.amountPaid) || 0) + amount);
  inv.paymentMethod = document.getElementById('payInvoiceMethod').value;
  inv.paymentDate = document.getElementById('payInvoiceDate').value || todayISO();
  inv.paymentRef = document.getElementById('payInvoiceRef').value.trim();
  inv.status = invoiceBalance(inv) <= 0.004 ? 'Sudah Bayar' : 'Sebahagian Bayar';
  inv.updatedAt = new Date().toISOString();
  saveLocalState();
  document.getElementById('payInvoiceModal').classList.remove('open');
  renderInvoiceView();
  queuePost({ action: 'saveInvoice', invoice: structuredClone(inv), stockUpdates: [] }, 'invoice:' + inv.invoiceId);
  showToast('Bayaran ' + inv.docNo + ' direkodkan. Status: ' + inv.status + '.');
  printPaymentReceipt(inv);
});


// =========================================================================
// v4.1 — PEMILIH TEMA: 5 DESIGN FORMAL + 10 WARNA
// Pilihan disimpan dalam peranti ini (localStorage) dan kekal selepas refresh.
// =========================================================================
const THEME_DESIGNS = [
  { id: 1, name: 'Eksekutif Navy Emas', note: 'Paling korporat', defaultColor: 1, miniTop: '#0e2a4f', miniAccent: '#c9971c', miniCard: '#dbe4f2' },
  { id: 2, name: 'Platinum Minimalis', note: 'Bersih & moden', defaultColor: 5, miniTop: '#ffffff', miniAccent: '#0f766e', miniCard: '#e5e7eb' },
  { id: 3, name: 'Emerald Korporat', note: 'Formal & segar', defaultColor: 2, miniTop: '#0a6b4f', miniAccent: '#c8a24a', miniCard: '#dcebe3' },
  { id: 4, name: 'Arang Gelap Eksekutif', note: 'Mod gelap premium', defaultColor: 7, miniTop: '#232a38', miniAccent: '#7dd3fc', miniCard: '#39445a' },
  { id: 5, name: 'Merah Diraja Klasik', note: 'Formal klasik', defaultColor: 3, miniTop: '#701627', miniAccent: '#c9971c', miniCard: '#f0e4cb' },
  { id: 6, name: 'Biru Keputihan Cair', note: 'Moden bersih & segar', defaultColor: 11, miniTop: '#e0f2fe', miniAccent: '#38bdf8', miniCard: '#bae6fd' },
  { id: 7, name: 'Navy Premium', note: 'Moden mewah SaaS', defaultColor: 1, miniTop: '#0d1b3e', miniAccent: '#f5c451', miniCard: '#2b3f6e' },
  { id: 8, name: 'Emerald Segar', note: 'Moden mesra & hidup', defaultColor: 2, miniTop: '#ecfdf5', miniAccent: '#10b981', miniCard: '#a7f3d0' },
  { id: 9, name: 'Arang Neon', note: 'Moden dashboard 2027', defaultColor: 6, miniTop: '#111827', miniAccent: '#22d3ee', miniCard: '#312e81' }
];
const THEME_COLORS = [
  { id: 1, name: 'Navy Emas', primary: '#1d4e89', dark: '#123a6b', deep: '#0a1f3d', accent: '#c9971c', accentSoft: '#f7ead2', accentText: '#10233f' },
  { id: 2, name: 'Emerald Loyang', primary: '#0e8563', dark: '#0a6b4f', deep: '#063f31', accent: '#c8a24a', accentSoft: '#f3ead2', accentText: '#063f31' },
  { id: 3, name: 'Merah Diraja', primary: '#8f1d34', dark: '#701627', deep: '#4a0e18', accent: '#c9971c', accentSoft: '#f7ead2', accentText: '#4a0e18' },
  { id: 4, name: 'Ungu Imperial', primary: '#6d28d9', dark: '#4c1d95', deep: '#2e1065', accent: '#d4af37', accentSoft: '#f5ecd2', accentText: '#2e1065' },
  { id: 5, name: 'Teal Platinum', primary: '#0d9488', dark: '#0f766e', deep: '#134e4a', accent: '#14b8a6', accentSoft: '#ccfbf1', accentText: '#ffffff' },
  { id: 6, name: 'Sapphire Biru', primary: '#2563eb', dark: '#1d4ed8', deep: '#1e3a8a', accent: '#38bdf8', accentSoft: '#dbeafe', accentText: '#0c2a5e' },
  { id: 7, name: 'Arang Perak', primary: '#3a4356', dark: '#232a38', deep: '#14181f', accent: '#7dd3fc', accentSoft: '#e0f2fe', accentText: '#0b2233' },
  { id: 8, name: 'Bronze Klasik', primary: '#9a5b24', dark: '#7c4a21', deep: '#4a2c12', accent: '#d97706', accentSoft: '#fdeeda', accentText: '#ffffff' },
  { id: 9, name: 'Hitam Emas', primary: '#262626', dark: '#111111', deep: '#000000', accent: '#d4af37', accentSoft: '#f5ecd2', accentText: '#111111' },
  { id: 10, name: 'Graphite Amber', primary: '#4b5563', dark: '#374151', deep: '#1f2937', accent: '#f59e0b', accentSoft: '#fef3c7', accentText: '#3a2703' },
  { id: 11, name: 'Biru Cair', primary: '#38bdf8', dark: '#0284c7', deep: '#075985', accent: '#7dd3fc', accentSoft: '#e0f2fe', accentText: '#ffffff' }
];
let currentTheme = { design: 6, color: 11 };
try {
  const savedTheme = JSON.parse(localStorage.getItem('POS_THEME_V41') || 'null');
  if (savedTheme && THEME_DESIGNS.some(d => d.id === savedTheme.design) && THEME_COLORS.some(c => c.id === savedTheme.color)) {
    currentTheme = savedTheme;
  }
} catch (_) {}

function applyTheme(designId, colorId, save) {
  const design = THEME_DESIGNS.find(d => d.id === designId) || THEME_DESIGNS[0];
  const color = THEME_COLORS.find(c => c.id === colorId) || THEME_COLORS[0];
  currentTheme = { design: design.id, color: color.id };
  const root = document.documentElement;
  root.dataset.design = String(design.id);
  root.style.setProperty('--primary', color.primary);
  root.style.setProperty('--primary-dark', color.dark);
  root.style.setProperty('--primary-deep', color.deep);
  root.style.setProperty('--accent', color.accent);
  root.style.setProperty('--accent-soft', color.accentSoft);
  root.style.setProperty('--accent-text', color.accentText);
  root.style.setProperty('--brand-grad', 'linear-gradient(135deg, ' + color.deep + ', ' + color.dark + ')');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', color.dark);
  if (save) {
    try { localStorage.setItem('POS_THEME_V41', JSON.stringify(currentTheme)); } catch (_) {}
  }
  renderThemePicker();
}

function renderThemePicker() {
  const designGrid = document.getElementById('themeDesignGrid');
  const colorGrid = document.getElementById('themeColorGrid');
  if (!designGrid || !colorGrid) return;
  designGrid.innerHTML = THEME_DESIGNS.map(d =>
    '<button type="button" class="theme-design-card' + (d.id === currentTheme.design ? ' selected' : '') + '" data-theme-design="' + d.id + '">' +
    '<div class="mini" style="--mini-top:' + d.miniTop + ';--mini-accent:' + d.miniAccent + ';--mini-card:' + d.miniCard + '"></div>' +
    '<strong>Design ' + d.id + ' — ' + d.name + '</strong><small>' + d.note + '</small></button>'
  ).join('');
  colorGrid.innerHTML = THEME_COLORS.map(c =>
    '<button type="button" class="theme-color-btn' + (c.id === currentTheme.color ? ' selected' : '') + '" data-theme-color="' + c.id + '">' +
    '<div class="swatch" style="--sw1:' + c.dark + ';--sw2:' + c.accent + '"></div>' +
    '<span>' + c.name + '</span></button>'
  ).join('');
  designGrid.querySelectorAll('[data-theme-design]').forEach(btn => {
    btn.addEventListener('click', () => {
      const design = THEME_DESIGNS.find(d => d.id === Number(btn.dataset.themeDesign));
      applyTheme(design.id, design.defaultColor, true);
      showToast('Design ' + design.id + ' — ' + design.name + ' dipilih.');
    });
  });
  colorGrid.querySelectorAll('[data-theme-color]').forEach(btn => {
    btn.addEventListener('click', () => {
      const color = THEME_COLORS.find(c => c.id === Number(btn.dataset.themeColor));
      applyTheme(currentTheme.design, color.id, true);
      showToast('Warna ' + color.name + ' dipilih.');
    });
  });
  const label = document.getElementById('themeCurrentLabel');
  if (label) {
    const d = THEME_DESIGNS.find(x => x.id === currentTheme.design);
    const c = THEME_COLORS.find(x => x.id === currentTheme.color);
    label.textContent = 'Tema semasa: Design ' + d.id + ' — ' + d.name + ' · Warna ' + c.name;
  }
}

document.getElementById('openThemeBtn').addEventListener('click', () => {
  renderThemePicker();
  document.getElementById('themeModal').classList.add('open');
});
document.getElementById('closeThemeBtn').addEventListener('click', () => {
  document.getElementById('themeModal').classList.remove('open');
});
applyTheme(currentTheme.design, currentTheme.color, false);


// =========================================================================
// v4.2 — KAWALAN BUTANG JURUWANG (Master Admin sahaja)
// Master Admin pilih butang mana dipapar/disembunyi daripada juruwang.
// Tetapan disimpan dalam database kedai (segerak semua peranti).
// Semasa Master Admin log masuk, semua butang dipapar semula.
// Jika butang Master Admin disembunyikan, ketik logo POS 5 kali untuk masuk.
// =========================================================================
const NAV_BUTTONS = [
  { key: 'pos', label: '🛒 Jualan (POS)', view: 'posView' },
  { key: 'waiter', label: '🍽️ Pelayan (Meja)', view: 'waiterView' },
  { key: 'kds', label: '👨‍🍳 Dapur (KDS)', view: 'kdsView' },
  { key: 'purchase', label: '📦 Belian Stok', view: 'purchaseView' },
  { key: 'invoice', label: '🧾 Invois & LO', view: 'invoiceView' },
  { key: 'report', label: '📊 Laporan & Untung', view: 'reportView' },
  { key: 'audit', label: '🧾 Audit', view: 'auditView' },
  { key: 'owner', label: '🏪 Urus Kedai', view: 'ownerView' },
  { key: 'master', label: '🔐 Master Admin', view: 'masterView' },
  { key: 'theme', label: '🎨 Tema', view: null }
];
let navHiddenDraft = null;

function getNavHidden() {
  const raw = state.settings.navHidden;
  const list = Array.isArray(raw) ? raw : [];
  return list.filter(k => NAV_BUTTONS.some(b => b.key === k));
}

function applyNavVisibility() {
  const hidden = getNavHidden();
  NAV_BUTTONS.forEach(b => {
    const el = document.querySelector('[data-nav="' + b.key + '"]');
    if (!el) return;
    const hide = !isMasterUnlocked && hidden.includes(b.key);
    el.style.display = hide ? 'none' : '';
  });
  // Jenis perniagaan bukan F&B: Pelayan/Dapur kekal disembunyi
  applyShopTypeUI();
  if (!isMasterUnlocked) {
    NAV_BUTTONS.forEach(b => {
      if (hidden.includes(b.key)) {
        const el = document.querySelector('[data-nav="' + b.key + '"]');
        if (el) el.style.display = 'none';
      }
    });
  }
  // Jika paparan semasa disembunyikan, pindah ke paparan pertama yang dipapar
  if (!isMasterUnlocked) {
    const active = document.querySelector('.view-section.active');
    const activeBtn = active && NAV_BUTTONS.find(b => b.view === active.id);
    if (activeBtn && hidden.includes(activeBtn.key)) {
      const first = NAV_BUTTONS.find(b => b.view && !hidden.includes(b.key));
      if (first) switchView(first.view);
    }
  }
}

function renderNavControl() {
  const wrap = document.getElementById('navControlList');
  if (!wrap) return;
  if (!navHiddenDraft) navHiddenDraft = getNavHidden();
  wrap.innerHTML = NAV_BUTTONS.map(b => {
    const shown = !navHiddenDraft.includes(b.key);
    return '<div class="nav-control-row">' +
      '<span class="nav-control-label">' + b.label + '</span>' +
      '<button type="button" class="nav-toggle ' + (shown ? 'on' : 'off') + '" data-nav-toggle="' + b.key + '">' +
      (shown ? '👁️ Papar' : '🙈 Sembunyi') + '</button></div>';
  }).join('');
  wrap.querySelectorAll('[data-nav-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.navToggle;
      if (navHiddenDraft.includes(key)) {
        navHiddenDraft = navHiddenDraft.filter(k => k !== key);
      } else {
        const visibleViews = NAV_BUTTONS.filter(b => b.view && b.key !== key && !navHiddenDraft.includes(b.key));
        if (NAV_BUTTONS.find(b => b.key === key).view && visibleViews.length === 0) {
          showToast('Sekurang-kurangnya satu butang paparan mesti dipapar.');
          return;
        }
        navHiddenDraft = [...navHiddenDraft, key];
      }
      renderNavControl();
    });
  });
  const note = document.getElementById('navControlNote');
  if (note) {
    const hiddenCount = navHiddenDraft.length;
    note.textContent = hiddenCount === 0
      ? 'Semua butang dipapar kepada juruwang.'
      : hiddenCount + ' butang akan disembunyikan daripada juruwang selepas disimpan.';
  }
}

function setNavPreset(preset) {
  if (preset === 'cashier') navHiddenDraft = ['waiter', 'kds', 'purchase', 'invoice', 'report', 'audit', 'owner', 'master', 'theme'];
  else if (preset === 'fnb') navHiddenDraft = ['purchase', 'invoice', 'report', 'audit', 'owner', 'master', 'theme'];
  else navHiddenDraft = [];
  renderNavControl();
}

async function saveNavControl() {
  state.settings.navHidden = [...(navHiddenDraft || getNavHidden())];
  saveLocalState();
  applyNavVisibility();
  queuePost({ action: 'saveSettings', settings: { navHidden: state.settings.navHidden } }, 'settings-nav');
  showToast('✅ Kawalan butang juruwang disimpan.');
}

document.getElementById('navPresetCashierBtn').addEventListener('click', () => setNavPreset('cashier'));
document.getElementById('navPresetFnbBtn').addEventListener('click', () => setNavPreset('fnb'));
document.getElementById('navPresetAllBtn').addEventListener('click', () => setNavPreset('all'));
document.getElementById('saveNavControlBtn').addEventListener('click', saveNavControl);

// Laluan rahsia Master Admin jika butangnya disembunyikan: ketik logo 5 kali
let logoTapCount = 0;
let logoTapTimer = null;
document.querySelector('.brand-logo').addEventListener('click', () => {
  logoTapCount += 1;
  clearTimeout(logoTapTimer);
  logoTapTimer = setTimeout(() => { logoTapCount = 0; }, 2000);
  if (logoTapCount >= 5) {
    logoTapCount = 0;
    requireAuth('master', () => { applyNavVisibility(); switchView('masterView'); });
  }
});
applyNavVisibility();


// =========================================================================
// v4.5 — SNAP RESIT ONLINE + OCR KUALITI TINGGI (tanpa AI cloud)
// Enjin OCR dimuat malas hanya bila juruwang tekan Snap, jadi app kekal
// ringan dan smooth. Pipeline: baiki gambar -> baca berbilang laluan ->
// undi bacaan terbaik -> banding jumlah troli -> juruwang sahkan.
// =========================================================================
let ocrWorkerPromise = null;
let pendingProof = null;

function loadOcrEngine(onProgress) {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => { ocrWorkerPromise = null; reject(new Error('Enjin OCR belum dapat dimuat. Semak internet untuk muat pertama.')); };
      document.head.appendChild(s);
    });
  }
  return ocrWorkerPromise;
}

// --- Parser teks resit (boleh diuji tanpa kamera) ---
function parseReceiptText(text, cartTotal) {
  const raw = String(text || '');
  const lines = raw.split(/\n+/).map(l => l.trim()).filter(Boolean);
  const joined = lines.join('\n');

  // Calon jumlah: betulkan huruf yang selalu tertukar dalam konteks nombor
  const candidates = [];
  const amountRe = /(RM|MYR)?\s*([0-9OIlSB]{1,3}(?:[.,][0-9OIlSB]{3})*[.,][0-9OIlSB]{2})\b/gi;
  lines.forEach(line => {
    let m;
    amountRe.lastIndex = 0;
    while ((m = amountRe.exec(line)) !== null) {
      const cleaned = m[2].replace(/[O]/gi, '0').replace(/[Il]/g, '1').replace(/S/gi, '5').replace(/B/gi, '8');
      let numText = cleaned;
      if (/^\d{1,3}(,\d{3})+\.\d{2}$/.test(numText)) numText = numText.replace(/,/g, '');
      else if (/^\d+,\d{2}$/.test(numText)) numText = numText.replace(',', '.');
      else numText = numText.replace(/,/g, '');
      const value = parseFloat(numText);
      if (!(value > 0) || value > 1000000) continue;
      let score = 0;
      if (m[1]) score += 40;
      if (/(jumlah|amount|total|bayaran|payment|paid|transfer|duitnow)/i.test(line)) score += 35;
      if (cartTotal && Math.abs(value - cartTotal) < 0.005) score += 60;
      else if (cartTotal && Math.abs(value - cartTotal) <= 1) score += 15;
      score += Math.min(value, 500) / 50;
      candidates.push({ value, score, line });
    }
  });
  candidates.sort((a, b) => b.score - a.score);
  const amount = candidates.length ? candidates[0].value : null;

  // No rujukan
  let refNo = '';
  const refMatch = joined.match(/(?:rujukan|reference|ref(?:erence)?\s*(?:no|number)?|transaction\s*id|transaksi|no\.?\s*transaksi)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-]{5,})/i);
  if (refMatch) refNo = refMatch[1].replace(/-+$/, '').toUpperCase();

  // Tarikh & masa
  let dateText = '';
  const dateMatch = joined.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}\s+(?:Jan|Feb|Mac|Mar|Apr|Mei|May|Jun|Jul|Ogos|Aug|Sep|Okt|Oct|Nov|Dis|Dec)[a-z]*\s+\d{4})/i);
  if (dateMatch) dateText = dateMatch[1];
  const timeMatch = joined.match(/\b(\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:AM|PM|PG|PTG|MLM)?)\b/i);
  if (timeMatch) dateText = (dateText + ' ' + timeMatch[1]).trim();

  // Kaedah / bank
  const methods = [
    [/duitnow/i, 'DuitNow'], [/touch\s*'?n\s*go|tng/i, "Touch 'n Go"], [/grabpay/i, 'GrabPay'],
    [/boost/i, 'Boost'], [/shopeepay/i, 'ShopeePay'], [/maybank/i, 'Maybank'], [/cimb/i, 'CIMB'],
    [/public\s*bank/i, 'Public Bank'], [/\brhb\b/i, 'RHB'], [/hong\s*leong/i, 'Hong Leong'],
    [/bank\s*islam/i, 'Bank Islam'], [/ambank/i, 'AmBank'], [/bank\s*rakyat/i, 'Bank Rakyat'],
    [/bsn/i, 'BSN'], [/uob/i, 'UOB'], [/ocbc/i, 'OCBC'], [/hsbc/i, 'HSBC']
  ];
  let method = '';
  for (const [re, name] of methods) if (re.test(joined)) { method = name; break; }

  const success = /(berjaya|successful|success|completed|selesai|approved)/i.test(joined);
  return { amount, refNo, dateText, method, success, candidates: candidates.slice(0, 5), text: raw };
}

function receiptDateIsToday(dateText) {
  if (!dateText) return null;
  const months = { jan:0,feb:1,mac:2,mar:2,apr:3,mei:4,may:4,jun:5,jul:6,ogos:7,aug:7,sep:8,okt:9,oct:9,nov:10,dis:11,dec:11 };
  let d = null;
  let m = dateText.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (m) {
    let year = parseInt(m[3]); if (year < 100) year += 2000;
    d = new Date(year, parseInt(m[2]) - 1, parseInt(m[1]));
  } else {
    m = dateText.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
    if (m && months[m[2].slice(0,3).toLowerCase()] !== undefined) {
      d = new Date(parseInt(m[3]), months[m[2].slice(0,3).toLowerCase()], parseInt(m[1]));
    }
  }
  if (!d || isNaN(d)) return null;
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

// --- Pemprosesan imej: beberapa laluan, berhenti awal bila yakin ---
function drawScaled(img, maxW) {
  const scale = Math.min(1, maxW / img.naturalWidth);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c;
}
function enhanceCanvas(src, mode) {
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const px = data.data;
  const gray = new Float32Array(c.width * c.height);
  let sum = 0;
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    gray[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    sum += gray[j];
  }
  const mean = sum / gray.length;
  const darkBg = mean < 115;
  if (mode === 'contrast') {
    // Regangan kontras + tajamkan ringan
    let lo = 255, hi = 0;
    for (let j = 0; j < gray.length; j += 7) { if (gray[j] < lo) lo = gray[j]; if (gray[j] > hi) hi = gray[j]; }
    const range = Math.max(1, hi - lo);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      let v = ((gray[j] - lo) / range) * 255;
      if (darkBg) v = 255 - v;
      px[i] = px[i + 1] = px[i + 2] = v;
    }
  } else if (mode === 'threshold') {
    // Ambang Otsu hitam-putih
    const hist = new Array(256).fill(0);
    for (let j = 0; j < gray.length; j++) hist[Math.round(gray[j])]++;
    let total = gray.length, sumAll = 0;
    for (let t = 0; t < 256; t++) sumAll += t * hist[t];
    let sumB = 0, wB = 0, maxVar = -1, threshold = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sumAll - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) { maxVar = between; threshold = t; }
    }
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      let v = gray[j] > threshold ? 255 : 0;
      if (darkBg) v = 255 - v;
      px[i] = px[i + 1] = px[i + 2] = v;
    }
  }
  ctx.putImageData(data, 0, 0);
  return c;
}
function simpleHash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i += 13) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (h2 >>> 0).toString(16) + (h1 >>> 0).toString(16);
}

async function runReceiptOcr(file, cartTotal, onProgress) {
  const img = await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = url;
  });
  // Gambar bukti mampat untuk simpanan/audit
  const proofCanvas = drawScaled(img, 1000);
  const proofDataUrl = proofCanvas.toDataURL('image/jpeg', 0.72);
  const thumbDataUrl = drawScaled(img, 320).toDataURL('image/jpeg', 0.65);

  onProgress('Memuat enjin OCR…');
  const Tesseract = await loadOcrEngine(onProgress);
  const base = drawScaled(img, 1700);
  const passes = [
    { name: 'kontras', canvas: enhanceCanvas(base, 'contrast') },
    { name: 'hitam-putih', canvas: enhanceCanvas(base, 'threshold') },
    { name: 'asal', canvas: base }
  ];
  let best = null;
  for (let i = 0; i < passes.length; i++) {
    onProgress('Membaca resit… laluan ' + (i + 1) + '/' + passes.length);
    const result = await Tesseract.recognize(passes[i].canvas, 'eng', {
      logger: m => { if (m.status === 'recognizing text') onProgress('Membaca resit… ' + Math.round(m.progress * 100) + '%'); }
    });
    const parsed = parseReceiptText(result.data.text, cartTotal);
    parsed.confidence = result.data.confidence || 0;
    const score = (parsed.amount !== null ? 50 : 0) +
      (parsed.amount !== null && Math.abs(parsed.amount - cartTotal) < 0.005 ? 60 : 0) +
      (parsed.refNo ? 20 : 0) + (parsed.dateText ? 10 : 0) + parsed.confidence / 2;
    parsed._score = score;
    if (!best || score > best._score) best = parsed;
    // Berhenti awal bila jumlah padan tepat dan yakin — kekal smooth
    if (parsed.amount !== null && Math.abs(parsed.amount - cartTotal) < 0.005 && parsed.confidence >= 50) break;
  }
  return { ...best, proofDataUrl, thumbDataUrl, imageHash: simpleHash(proofDataUrl) };
}

// --- UI snap resit ---
function updateSnapButtonVisibility() {
  const btn = document.getElementById('snapReceiptBtn');
  if (btn) btn.style.display = selectedPaymentMethod === 'Tunai' ? 'none' : 'block';
}
function openSnapResult(result) {
  const t = calculateTotals();
  pendingProof = result;
  const modal = document.getElementById('ocrModal');
  document.getElementById('ocrPreviewImg').src = result.thumbDataUrl;
  document.getElementById('ocrProgress').style.display = 'none';
  document.getElementById('ocrResult').style.display = 'block';
  document.getElementById('ocrAmountInput').value = result.amount !== null ? result.amount.toFixed(2) : '';
  document.getElementById('ocrRefText').textContent = result.refNo || '—';
  document.getElementById('ocrDateText').textContent = result.dateText || '—';
  document.getElementById('ocrMethodText').textContent = result.method || selectedPaymentMethod;
  renderOcrVerdict();
  modal.classList.add('open');
}
function renderOcrVerdict() {
  if (!pendingProof) return;
  const t = calculateTotals();
  const amount = parseFloat(document.getElementById('ocrAmountInput').value);
  const verdict = document.getElementById('ocrVerdict');
  const warnings = [];
  const duplicate = (state.sales || []).some(s => s.paymentProof && (
    (pendingProof.refNo && s.paymentProof.refNo === pendingProof.refNo) ||
    (pendingProof.imageHash && s.paymentProof.imageHash === pendingProof.imageHash)
  ));
  if (duplicate) warnings.push('Resit/rujukan ini pernah digunakan');
  if (receiptDateIsToday(pendingProof.dateText) === false) warnings.push('Tarikh resit bukan hari ini');
  const match = !isNaN(amount) && Math.abs(amount - t.grandTotal) < 0.005;
  if (match && !warnings.length) {
    verdict.className = 'ocr-verdict ok';
    verdict.innerHTML = '✅ <b>JUMLAH PADAN DENGAN TROLI</b><div class="ocr-big">' + formatRM(amount) + '</div><small>Troli ' + formatRM(t.grandTotal) + ' · beza RM 0.00</small>';
  } else {
    const diff = isNaN(amount) ? null : amount - t.grandTotal;
    verdict.className = 'ocr-verdict warn';
    verdict.innerHTML = '⚠️ <b>' + (isNaN(amount) ? 'JUMLAH TIDAK DAPAT DIBACA' : 'JUMLAH TIDAK PADAN') + '</b>' +
      '<div class="ocr-big">' + (isNaN(amount) ? 'RM —' : formatRM(amount)) + '</div>' +
      '<small>Troli ' + formatRM(t.grandTotal) + (diff !== null ? ' · ' + (diff < 0 ? 'kurang ' + formatRM(-diff) : 'lebih ' + formatRM(diff)) : ' · betulkan jumlah di bawah') + '</small>' +
      (warnings.length ? '<div class="ocr-warnline">' + warnings.map(escHtml).join(' · ') + '</div>' : '');
  }
  document.getElementById('ocrConfirmBtn').textContent = match && !warnings.length
    ? '✔ Sahkan Bayaran & Siapkan Jualan' : 'Saya Semak — Terima Juga';
}
async function handleReceiptFile(file) {
  if (!file) return;
  const modal = document.getElementById('ocrModal');
  document.getElementById('ocrResult').style.display = 'none';
  const prog = document.getElementById('ocrProgress');
  prog.style.display = 'block';
  prog.textContent = 'Menyediakan gambar…';
  modal.classList.add('open');
  try {
    const result = await runReceiptOcr(file, calculateTotals().grandTotal, msg => { prog.textContent = msg; });
    openSnapResult(result);
  } catch (err) {
    prog.textContent = '⚠️ ' + err.message + ' Juruwang boleh key-in manual.';
  }
}
document.getElementById('snapReceiptBtn').addEventListener('click', () => document.getElementById('receiptCameraInput').click());
document.getElementById('receiptCameraInput').addEventListener('change', e => { handleReceiptFile(e.target.files[0]); e.target.value = ''; });
document.getElementById('receiptGalleryInput').addEventListener('change', e => { handleReceiptFile(e.target.files[0]); e.target.value = ''; });
document.getElementById('ocrGalleryBtn').addEventListener('click', () => document.getElementById('receiptGalleryInput').click());
document.getElementById('ocrRetakeBtn').addEventListener('click', () => document.getElementById('receiptCameraInput').click());
document.getElementById('ocrCloseBtn').addEventListener('click', () => { document.getElementById('ocrModal').classList.remove('open'); pendingProof = null; });
document.getElementById('ocrAmountInput').addEventListener('input', renderOcrVerdict);
document.getElementById('ocrConfirmBtn').addEventListener('click', () => {
  if (!pendingProof) return;
  const amount = parseFloat(document.getElementById('ocrAmountInput').value);
  if (isNaN(amount) || amount <= 0) return showToast('Isi jumlah bayaran dahulu.');
  const proof = {
    amount, refNo: pendingProof.refNo || '', dateText: pendingProof.dateText || '',
    method: pendingProof.method || selectedPaymentMethod,
    imageHash: pendingProof.imageHash, thumbDataUrl: pendingProof.thumbDataUrl,
    proofDataUrl: pendingProof.proofDataUrl
  };
  document.getElementById('ocrModal').classList.remove('open');
  pendingProof = null;
  completeSale(proof);
});

// =========================================================================
// v4.6 — 3 SUSUNAN PREMIUM boleh pilih juruwang (fungsi tidak berubah)
// =========================================================================
const POS_LAYOUTS = [
  { id: 'a', name: 'Dock Bawah', note: 'Mesra ibu jari' },
  { id: 'b', name: 'Sidebar Kiri', note: 'Kemasan kaunter' },
  { id: 'c', name: 'Dashboard Kad', note: 'Paling premium' }
];
let currentLayout = 'a';
try { currentLayout = localStorage.getItem('POS_LAYOUT_V46') || 'a'; } catch (_) {}
if (!POS_LAYOUTS.some(l => l.id === currentLayout)) currentLayout = 'a';
function applyLayout(id, save) {
  currentLayout = id;
  document.documentElement.dataset.layout = id;
  if (save) { try { localStorage.setItem('POS_LAYOUT_V46', id); } catch (_) {} }
  renderLayoutPicker();
}
function renderLayoutPicker() {
  const grid = document.getElementById('layoutGrid');
  if (!grid) return;
  grid.innerHTML = POS_LAYOUTS.map(l =>
    '<button type="button" class="layout-card' + (l.id === currentLayout ? ' selected' : '') + '" data-layout-choice="' + l.id + '">' +
    '<div class="layout-mini ' + l.id + '"><i></i><i></i><i></i></div>' +
    '<b>Susunan ' + l.id.toUpperCase() + ' — ' + l.name + '</b><small>' + l.note + '</small></button>'
  ).join('');
  grid.querySelectorAll('[data-layout-choice]').forEach(btn => {
    btn.addEventListener('click', () => {
      applyLayout(btn.dataset.layoutChoice, true);
      const l = POS_LAYOUTS.find(x => x.id === currentLayout);
      showToast('Susunan ' + l.id.toUpperCase() + ' — ' + l.name + ' dipilih.');
    });
  });
}
// Pindah nav keluar dari topbar supaya dock/sidebar fixed tidak terperangkap
// dalam containing block topbar (backdrop-filter).
const _navTabs = document.querySelector('.nav-tabs');
if (_navTabs) document.body.appendChild(_navTabs);
applyLayout(currentLayout, false);

// =========================================================================
// v4.7 — LINK PEMILIK (kawal tarikh tamat sahaja) + LINK PENGGUNA ASAS
// Pemilik: ?pemilik=1 · Pengguna: ?kedai=KOD (fungsi asas kekal, terkunci)
// =========================================================================
const _params47 = new URLSearchParams(location.search);
const IS_OWNER_LINK = _params47.get('pemilik') === '1' || _pathCode === 'PEMILIK';
const IS_USER_LINK = (!!_params47.get('kedai') || !!PATH_SHOP_CODE) && !IS_OWNER_LINK;

function shopUserLink(code) {
  return location.origin + location.pathname + '?kedai=' + encodeURIComponent(code);
}
function expiryLocked() {
  const s = state.settings || {};
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const exp = s.expiryDate ? new Date(String(s.expiryDate).slice(0, 10) + 'T00:00:00') : null;
  if (s.status && String(s.status).toUpperCase() !== 'AKTIF') return 'Akaun ini digantung oleh pemilik.';
  if (exp && exp < today) return 'Lesen tamat pada ' + String(s.expiryDate).slice(0, 10) + '.';
  return '';
}
function applyUserLinkLock() {
  if (!IS_USER_LINK) return;
  // Admin masuk (ketik logo POS 5 kali + kata laluan Master): semua fungsi dibuka.
  if (typeof isMasterUnlocked !== 'undefined' && isMasterUnlocked) {
    ['purchase', 'invoice', 'report', 'audit', 'owner', 'master', 'theme'].forEach(k => {
      document.querySelectorAll('[data-nav="' + k + '"]').forEach(el => { el.style.display = ''; });
    });
    return;
  }
  // Fungsi asas kekal sahaja: Jualan, Pelayan, Dapur. Selebihnya tiada.
  ['purchase', 'invoice', 'report', 'audit', 'owner', 'master', 'theme'].forEach(k => {
    document.querySelectorAll('[data-nav="' + k + '"]').forEach(el => { el.style.display = 'none'; });
  });
  const locked = expiryLocked();
  let overlay = document.getElementById('expiryLockOverlay');
  if (locked) {
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'expiryLockOverlay';
      overlay.className = 'expiry-lock';
      document.body.appendChild(overlay);
    }
    overlay.innerHTML = '<div class="expiry-lock-card"><div style="font-size:52px">🔒</div>' +
      '<h2>Lesen Tamat</h2><p>' + escHtml(locked) + '</p>' +
      '<p>Data kedai anda selamat. Hubungi pemilik untuk sambung lesen, kemudian refresh app ini.</p></div>';
    overlay.style.display = 'flex';
  } else if (overlay) {
    overlay.style.display = 'none';
  }
}

let ownerPass47 = '';
async function ownerLoadShops() {
  const list = document.getElementById('ownerShopList');
  list.innerHTML = '<p class="muted">Memuatkan senarai kedai…</p>';
  const res = await apiGet({ action: 'getAllShops', masterPass: ownerPass47 });
  if (!res.ok) { list.innerHTML = '<p class="muted">Kata laluan pemilik tidak sah.</p>'; return; }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  list.innerHTML = (res.shops || []).map(s => {
    const exp = String(s.expiryDate || '').slice(0, 10);
    const expired = exp && new Date(exp + 'T00:00:00') < today;
    const active = String(s.status || 'AKTIF').toUpperCase() === 'AKTIF';
    return '<div class="owner-shop"><div class="owner-shop-head"><div><b>' + escHtml(s.shopName || s.shopId) + '</b>' +
      '<div class="muted">' + escHtml(s.shopId) + ' · ' + escHtml(s.shopType || '') + '</div></div>' +
      '<span class="owner-badge ' + (expired || !active ? 'bad' : 'ok') + '">' + (!active ? 'DIGANTUNG' : expired ? 'TAMAT' : 'AKTIF') + '</span></div>' +
      '<label class="muted">Tarikh tamat lesen</label>' +
      '<div class="owner-row"><input type="date" class="form-control" id="exp-' + escHtml(s.shopId) + '" value="' + escHtml(exp) + '">' +
      '<button class="btn btn-primary" data-owner-save="' + escHtml(s.shopId) + '">Simpan</button></div>' +
      '<div class="owner-row"><button class="btn btn-outline" data-owner-add="' + escHtml(s.shopId) + '|1">+1 Bulan</button>' +
      '<button class="btn btn-outline" data-owner-add="' + escHtml(s.shopId) + '|12">+1 Tahun</button>' +
      '<button class="btn btn-outline" data-owner-status="' + escHtml(s.shopId) + '|' + (active ? 'GANTUNG' : 'AKTIF') + '">' + (active ? 'Gantung' : 'Aktifkan') + '</button></div>' +
      '<div class="owner-link">' + escHtml(shopShortLink(s.shopId)) + '</div>' +
      '<div class="owner-row"><button class="btn btn-outline" data-owner-copy="' + escHtml(s.shopId) + '">📋 Salin Link</button>' +
      '<button class="btn btn-success" data-owner-poster="' + escHtml(s.shopId) + '|' + escHtml(s.shopName || s.shopId) + '">🖨️ Poster QR</button>' +
      '<button class="btn btn-outline" data-owner-token="' + escHtml(s.shopId) + '">🔑 Token</button></div></div>';
  }).join('') || '<p class="muted">Tiada kedai.</p>';
  list.querySelectorAll('[data-owner-save]').forEach(b => b.addEventListener('click', async () => {
    const code = b.dataset.ownerSave;
    const val = document.getElementById('exp-' + code).value;
    const r = await apiPost({ action: 'updateShopStatus', masterPass: ownerPass47, targetShopId: code, expiryDate: val });
    showToast(r.ok ? 'Tarikh tamat ' + code + ' disimpan.' : 'Gagal simpan.');
    if (r.ok) ownerLoadShops();
  }));
  list.querySelectorAll('[data-owner-add]').forEach(b => b.addEventListener('click', async () => {
    const [code, months] = b.dataset.ownerAdd.split('|');
    const cur = document.getElementById('exp-' + code).value;
    const base = cur && new Date(cur + 'T00:00:00') > today ? new Date(cur + 'T00:00:00') : new Date(today);
    base.setMonth(base.getMonth() + Number(months));
    const val = base.toISOString().slice(0, 10);
    const r = await apiPost({ action: 'updateShopStatus', masterPass: ownerPass47, targetShopId: code, expiryDate: val, status: 'AKTIF' });
    showToast(r.ok ? code + ' dilanjutkan hingga ' + val + '.' : 'Gagal lanjutkan.');
    if (r.ok) ownerLoadShops();
  }));
  list.querySelectorAll('[data-owner-status]').forEach(b => b.addEventListener('click', async () => {
    const [code, status] = b.dataset.ownerStatus.split('|');
    const r = await apiPost({ action: 'updateShopStatus', masterPass: ownerPass47, targetShopId: code, status });
    showToast(r.ok ? code + ' kini ' + status + '.' : 'Gagal tukar status.');
    if (r.ok) ownerLoadShops();
  }));
  list.querySelectorAll('[data-owner-token]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Jana token baharu untuk ' + b.dataset.ownerToken + '? Link lama tanpa token baharu tidak boleh hantar data.')) return;
    const res = await apiPost({ action: 'rotateToken', shopId: b.dataset.ownerToken, masterPass: ownerPass47 });
    if (res && res.ok && res.token) {
      const link = shopShortLink(b.dataset.ownerToken) + '?t=' + res.token;
      try { await navigator.clipboard.writeText(link); showToast('Link token disalin. Hantar kepada pembeli.'); }
      catch (e) { prompt('Salin link token ini:', link); }
    } else showToast('Gagal jana token.');
  }));
  list.querySelectorAll('[data-owner-poster]').forEach(b => b.addEventListener('click', () => {
    const [code, name] = b.dataset.ownerPoster.split('|');
    openQrPoster(code, name);
  }));
  list.querySelectorAll('[data-owner-copy]').forEach(b => b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(shopShortLink(b.dataset.ownerCopy)); showToast('Link pengguna disalin.'); }
    catch (_) { showToast(shopShortLink(b.dataset.ownerCopy)); }
  }));
}
function initOwnerLink() {
  if (!IS_OWNER_LINK) return;
  const wrap = document.createElement('div');
  wrap.id = 'ownerPanel';
  wrap.className = 'owner-panel';
  const defExp = new Date(); defExp.setMonth(defExp.getMonth() + 1);
  wrap.innerHTML = '<div class="owner-card"><h2>👑 Panel Pemilik</h2>' +
    '<p class="muted">Kawal tarikh tamat lesen setiap kedai/cawangan. Pengguna hanya guna fungsi asas kekal melalui link mereka.</p>' +
    '<div id="ownerLogin"><label class="muted">Kata laluan pemilik</label>' +
    '<input type="password" class="form-control" id="ownerPassInput" placeholder="••••••">' +
    '<button class="btn btn-primary" id="ownerLoginBtn" style="width:100%;margin-top:10px">Masuk Panel Pemilik</button></div>' +
    '<div id="ownerMain" style="display:none"><h3>➕ Daftar Kedai / Cawangan Baharu</h3>' +
    '<input class="form-control" id="newOwnerShopName" placeholder="Nama kedai, cth KANTIN SMK SUNGAI KOB">' +
    '<input class="form-control" id="newOwnerShopCode" placeholder="Kod link, cth KANTIN-SMK-SUNGAI-KOB" style="margin-top:8px">' +
    '<div class="owner-row" style="margin-top:8px"><select class="form-control" id="newOwnerShopType">' +
    '<option value="FNB">Kantin / F&B</option><option value="RUNCIT">Pasaraya / Runcit</option>' +
    '<option value="UNIVERSAL">Universal</option><option value="BUTIK">Butik</option><option value="BENGKEL">Bengkel</option></select>' +
    '<input type="date" class="form-control" id="newOwnerShopExpiry" value="' + defExp.toISOString().slice(0, 10) + '"></div>' +
    '<button class="btn btn-success" id="ownerCreateBtn" style="width:100%;margin-top:10px">Daftar & Jana Link Pengguna</button>' +
    '<div id="ownerCreateResult"></div><h3 style="margin-top:22px">🏪 Semua Kedai / Cawangan</h3><div id="ownerShopList"></div></div></div>';
  document.body.appendChild(wrap);
  document.getElementById('ownerLoginBtn').addEventListener('click', async () => {
    ownerPass47 = document.getElementById('ownerPassInput').value.trim();
    const res = await apiGet({ action: 'getAllShops', masterPass: ownerPass47 });
    if (!res.ok) { showToast('Kata laluan pemilik tidak sah.'); return; }
    document.getElementById('ownerLogin').style.display = 'none';
    document.getElementById('ownerMain').style.display = 'block';
    ownerLoadShops();
  });
  document.getElementById('ownerCreateBtn').addEventListener('click', async () => {
    const name = document.getElementById('newOwnerShopName').value.trim().toUpperCase();
    let code = document.getElementById('newOwnerShopCode').value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
    if (!code && name) code = name.replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!name || !code) { showToast('Isi nama kedai dahulu.'); return; }
    const r = await apiPost({ action: 'registerShop', masterPass: ownerPass47, newShopId: code, shopName: name,
      shopType: document.getElementById('newOwnerShopType').value,
      expiryDate: document.getElementById('newOwnerShopExpiry').value });
    const box = document.getElementById('ownerCreateResult');
    if (r.ok) {
      box.innerHTML = '<div class="owner-link">✅ ' + escHtml(name) + ' didaftarkan.<br>Link pengguna: ' + escHtml(shopShortLink(code)) + '</div>';
      ownerLoadShops();
    } else {
      box.innerHTML = '<div class="owner-link">⚠️ ' + escHtml(r.error || 'Gagal daftar.') + '</div>';
    }
  });
}
initOwnerLink();
applyUserLinkLock();
setInterval(applyUserLinkLock, 800);

// =========================================================================
// v4.9 — POSTER QR setiap pembeli (dalam app + panel pemilik)
// Juruwang/pelanggan imbas QR, tak payah taip link panjang.
// =========================================================================
function shopShortLink(code) {
  // Link pengguna sentiasa pendek: buang segmen pemilik/kod semasa dari path
  let base = location.pathname.replace(/[^/]*$/, '');
  base = base.replace(/(pemilik|KANTIN-SMK-SUNGAI-KOB)\/$/i, '');
  if (!base.endsWith('/')) base += '/';
  return location.origin + base + String(code || '').toUpperCase();
}
function qrImageUrl(link, size) {
  return 'https://api.qrserver.com/v1/create-qr-code/?size=' + (size || 720) + 'x' + (size || 720) +
    '&margin=18&color=0c2d48&data=' + encodeURIComponent(link);
}
function openQrPoster(code, name) {
  const link = shopShortLink(code);
  let modal = document.getElementById('qrPosterModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'qrPosterModal';
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }
  modal.innerHTML = '<div class="modal-card poster-modal-card">' +
    '<div class="qr-poster" id="qrPosterCard">' +
    '<div class="qr-poster-top"><div class="qr-poster-logo">POS</div>' +
    '<div><div class="qr-poster-brand">UNIVERSAL POS 3D PRO</div>' +
    '<div class="qr-poster-sub">Sistem Kaunter Pintar</div></div></div>' +
    '<h2 class="qr-poster-shop">' + escHtml(name || code) + '</h2>' +
    '<p class="qr-poster-cta">📱 IMBAS UNTUK BUKA APP KAUNTER</p>' +
    '<div class="qr-poster-qr"><img id="qrPosterImg" crossorigin="anonymous" alt="Kod QR ' + escHtml(code) + '" src="' + qrImageUrl(link, 720) + '"></div>' +
    '<p class="qr-poster-link">' + escHtml(link.replace('https://', '')) + '</p>' +
    '<div class="qr-poster-feats"><span>⚡ Pantas</span><span>📴 Offline</span><span>📸 Snap Resit</span><span>☁️ Auto Simpan</span></div>' +
    '<p class="qr-poster-foot">Tak payah taip link panjang — imbas sahaja, terus guna.</p></div>' +
    '<div class="owner-row" style="margin-top:14px">' +
    '<button class="btn btn-success" id="qrPosterDownload">⬇️ Muat Turun Poster PNG</button>' +
    '<button class="btn btn-outline" id="qrPosterClose">Tutup</button></div></div>';
  modal.classList.add('open');
  document.getElementById('qrPosterClose').addEventListener('click', () => modal.classList.remove('open'));
  document.getElementById('qrPosterDownload').addEventListener('click', () => downloadQrPoster(code, name, link));
}
async function downloadQrPoster(code, name, link) {
  const W = 1240, H = 1754;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  const grad = x.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#0284c7'); grad.addColorStop(.55, '#075985'); grad.addColorStop(1, '#0c2d48');
  x.fillStyle = grad; x.fillRect(0, 0, W, H);
  x.fillStyle = 'rgba(255,255,255,.08)';
  [[1080, 140, 260], [90, 1560, 300], [1120, 1620, 180]].forEach(c => { x.beginPath(); x.arc(c[0], c[1], c[2], 0, 7); x.fill(); });
  x.fillStyle = '#fff'; x.textAlign = 'center';
  x.font = '800 54px "Plus Jakarta Sans", Arial';
  x.fillText('UNIVERSAL POS 3D PRO', W / 2, 150);
  x.font = '400 34px Inter, Arial'; x.fillStyle = '#bae6fd';
  x.fillText('Sistem Kaunter Pintar', W / 2, 205);
  x.fillStyle = '#fff'; x.font = '800 64px "Plus Jakarta Sans", Arial';
  const words = String(name || code).split(' '); let line = '', ly = 330;
  words.forEach(w => { if ((line + ' ' + w).trim().length > 22) { x.fillText(line.trim(), W / 2, ly); ly += 78; line = w; } else line += ' ' + w; });
  x.fillText(line.trim(), W / 2, ly);
  x.font = '800 40px Inter, Arial'; x.fillStyle = '#7dd3fc';
  x.fillText('IMBAS UNTUK BUKA APP KAUNTER', W / 2, ly + 95);
  const img = new Image(); img.crossOrigin = 'anonymous';
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = qrImageUrl(link, 900); });
  const qs = 760, qx = (W - qs) / 2, qy = ly + 150;
  x.fillStyle = '#fff';
  x.beginPath(); x.roundRect(qx - 34, qy - 34, qs + 68, qs + 68, 48); x.fill();
  x.drawImage(img, qx, qy, qs, qs);
  x.fillStyle = '#e0f2fe'; x.font = '700 32px Inter, Arial';
  x.fillText(link.replace('https://', ''), W / 2, qy + qs + 115);
  x.fillStyle = '#fff'; x.font = '800 36px Inter, Arial';
  x.fillText('Pantas  ·  Offline  ·  Snap Resit  ·  Auto Simpan', W / 2, qy + qs + 190);
  x.fillStyle = '#bae6fd'; x.font = '400 30px Inter, Arial';
  x.fillText('Tak payah taip link panjang — imbas sahaja, terus guna.', W / 2, H - 70);
  const a = document.createElement('a');
  a.download = 'Poster-QR-' + code + '.png';
  a.href = cv.toDataURL('image/png');
  a.click();
  showToast('Poster QR ' + code + ' dimuat turun.');
}
// Butang poster dalam app (semua mod) + panel pemilik
(function () {
  const syncBtn = document.getElementById('manualSyncBtn');
  if (syncBtn && !document.getElementById('openPosterBtn')) {
    const b = document.createElement('button');
    b.className = 'btn btn-outline'; b.id = 'openPosterBtn';
    b.style.cssText = 'padding:7px 11px;font-size:12px';
    b.textContent = '🖨️ Poster QR';
    b.addEventListener('click', () => openQrPoster(CURRENT_SHOP_ID, (state.settings && state.settings.shopName) || CURRENT_SHOP_ID));
    syncBtn.parentNode.insertBefore(b, syncBtn);
  }
})();

// =========================================================================
// v5.3 — 3 gaya butang menu boleh pilih (Drawer / Terapung / Grid)
// Butang tepi duduk dalam satu butang Menu baharu, lebih kemas.
// Admin tetap kawal view/hide melalui Kawalan Butang Juruwang.
// =========================================================================
const POS_MENUS = [
  { id: 'a', name: 'A · Drawer Kiri', desc: 'Panel menu meluncur dari kiri' },
  { id: 'b', name: 'B · Terapung', desc: 'Butang bulat penjuru kiri bawah' },
  { id: 'c', name: 'C · Menu + Grid', desc: 'Butang besar, fungsi grid kemas' }
];
function applyMenuStyle(id, save) {
  if (!POS_MENUS.some(m => m.id === id)) id = 'b';
  document.documentElement.dataset.menu = id;
  document.body.classList.remove('menu-open');
  if (save) { try { localStorage.setItem('POS_MENU_V53', id); } catch (e) {} }
  document.querySelectorAll('[data-menu-pick]').forEach(el => {
    el.classList.toggle('active', el.dataset.menuPick === id);
  });
}
function renderMenuPicker() {
  const grid = document.getElementById('menuStyleGrid');
  if (!grid) return;
  const current = document.documentElement.dataset.menu || 'b';
  grid.innerHTML = POS_MENUS.map(m =>
    '<button type="button" class="layout-card' + (m.id === current ? ' active' : '') + '" data-menu-pick="' + m.id + '">' +
    '<span class="layout-name">' + m.name + '</span><span class="layout-desc">' + m.desc + '</span></button>').join('');
  grid.querySelectorAll('[data-menu-pick]').forEach(el => {
    el.addEventListener('click', () => applyMenuStyle(el.dataset.menuPick, true));
  });
}
(function () {
  // Butang Menu baharu
  if (!document.getElementById('menuMainBtn')) {
    const b = document.createElement('button');
    b.id = 'menuMainBtn';
    b.type = 'button';
    b.innerHTML = '☰<span>Menu</span>';
    b.setAttribute('aria-label', 'Buka menu utama');
    b.addEventListener('click', () => document.body.classList.toggle('menu-open'));
    document.body.appendChild(b);
    const backdrop = document.createElement('div');
    backdrop.id = 'menuBackdrop';
    backdrop.addEventListener('click', () => document.body.classList.remove('menu-open'));
    document.body.appendChild(backdrop);
  }
  // Pilih fungsi -> menu tutup sendiri
  document.querySelectorAll('.nav-tabs .nav-btn').forEach(btn => {
    btn.addEventListener('click', () => document.body.classList.remove('menu-open'));
  });
  // Pemilih dalam modal Tema
  const themeBody = document.querySelector('#themeModal .modal-card');
  if (themeBody && !document.getElementById('menuStyleGrid')) {
    const sec = document.createElement('div');
    sec.innerHTML = '<h4 style="margin:18px 0 8px">4. Pilih Butang Menu (3)</h4>' +
      '<div class="layout-grid" id="menuStyleGrid"></div>' +
      '<p style="font-size:12px;color:var(--muted);margin-top:8px">Butang tepi duduk dalam satu butang Menu. Admin kawal butang mana juruwang nampak di Master Admin → Kawalan Butang Juruwang.</p>';
    themeBody.appendChild(sec);
  }
  let saved = 'b';
  try { saved = localStorage.getItem('POS_MENU_V53') || 'b'; } catch (e) {}
  applyMenuStyle(saved, false);
  renderMenuPicker();
})();

// =========================================================================
// v5.4 — AKAUN JURUWANG PIN + JEJAK AUDIT
// Admin cipta juruwang (nama + PIN). Juruwang log masuk sebelum jualan.
// Setiap tindakan penting direkod: siapa, apa, bila, jumlah.
// =========================================================================
function getStaff() {
  return (state.settings && Array.isArray(state.settings.staff)) ? state.settings.staff : [];
}
function currentCashier() {
  try { return JSON.parse(localStorage.getItem('POS_CASHIER_' + CURRENT_SHOP_ID) || 'null'); } catch (e) { return null; }
}
function setCurrentCashier(c) {
  try {
    if (c) localStorage.setItem('POS_CASHIER_' + CURRENT_SHOP_ID, JSON.stringify(c));
    else localStorage.removeItem('POS_CASHIER_' + CURRENT_SHOP_ID);
  } catch (e) {}
  renderCashierChip();
}
function cashierName() {
  const c = currentCashier();
  return c ? c.name : 'Juruwang';
}
function auditLog(action, detail, amount) {
  const entry = {
    id: uniqueId('AUD'), ts: new Date().toISOString(),
    cashier: cashierName(), action: action, detail: detail || '',
    amount: Number(amount) || 0
  };
  if (!Array.isArray(state.auditLog)) state.auditLog = [];
  state.auditLog.unshift(entry);
  state.auditLog = state.auditLog.slice(0, 300);
  saveLocalState();
  queuePost({ action: 'saveAudit', entry: entry });
  return entry;
}
function renderCashierChip() {
  let chip = document.getElementById('cashierChip');
  if (!chip) {
    const syncBtn = document.getElementById('manualSyncBtn');
    if (!syncBtn) return;
    chip = document.createElement('button');
    chip.id = 'cashierChip';
    chip.className = 'btn btn-outline';
    chip.style.cssText = 'padding:7px 11px;font-size:12px';
    chip.title = 'Tukar juruwang';
    chip.addEventListener('click', () => openCashierLogin(true));
    syncBtn.parentNode.insertBefore(chip, syncBtn);
  }
  const c = currentCashier();
  chip.textContent = '👤 ' + (c ? c.name : 'Log Masuk');
  chip.style.display = getStaff().length ? '' : 'none';
}
function openCashierLogin(force) {
  const staff = getStaff();
  if (!staff.length) { if (force) showToast('Belum ada juruwang. Admin cipta di Master Admin.'); return; }
  if (currentCashier() && !force) return;
  let modal = document.getElementById('cashierModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'cashierModal';
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }
  modal.innerHTML = '<div class="modal-card" style="max-width:420px;text-align:center">' +
    '<div style="font-size:44px">👤</div><h3 style="margin:6px 0">Log Masuk Juruwang</h3>' +
    '<p style="color:var(--muted);font-size:13px">Pilih nama dan masukkan PIN anda.</p>' +
    '<div id="cashierPick" style="display:grid;gap:9px;margin:16px 0">' +
    staff.map(s => '<button type="button" class="btn btn-outline cashier-pick" data-id="' + escHtml(s.id) + '" style="padding:14px;font-size:15px">👤 ' + escHtml(s.name) + '</button>').join('') +
    '</div><div id="cashierPinBox" style="display:none">' +
    '<p id="cashierPinName" style="font-weight:800"></p>' +
    '<input id="cashierPinInput" type="password" inputmode="numeric" maxlength="6" placeholder="PIN" ' +
    'style="width:170px;text-align:center;font-size:24px;letter-spacing:8px;padding:12px;border-radius:14px;border:2px solid #bae6fd">' +
    '<div style="margin-top:14px;display:flex;gap:9px;justify-content:center">' +
    '<button class="btn btn-success" id="cashierLoginBtn" style="padding:12px 26px">Log Masuk</button>' +
    '<button class="btn btn-outline" id="cashierBackBtn">Kembali</button></div></div></div>';
  modal.classList.add('open');
  let picked = null;
  modal.querySelectorAll('.cashier-pick').forEach(b => b.addEventListener('click', () => {
    picked = staff.find(s => s.id === b.dataset.id);
    document.getElementById('cashierPick').style.display = 'none';
    document.getElementById('cashierPinBox').style.display = '';
    document.getElementById('cashierPinName').textContent = picked.name;
    document.getElementById('cashierPinInput').focus();
  }));
  document.getElementById('cashierBackBtn').addEventListener('click', () => {
    document.getElementById('cashierPinBox').style.display = 'none';
    document.getElementById('cashierPick').style.display = 'grid';
  });
  const tryLogin = () => {
    const pin = document.getElementById('cashierPinInput').value.trim();
    if (picked && pin === String(picked.pin)) {
      setCurrentCashier({ id: picked.id, name: picked.name });
      modal.classList.remove('open');
      auditLog('LOG_MASUK', picked.name + ' log masuk');
      showToast('Selamat bertugas, ' + picked.name);
    } else {
      showToast('PIN salah. Cuba lagi.');
      document.getElementById('cashierPinInput').value = '';
    }
  };
  document.getElementById('cashierLoginBtn').addEventListener('click', tryLogin);
  document.getElementById('cashierPinInput').addEventListener('keydown', e => { if (e.key === 'Enter') tryLogin(); });
}
// Kad urus juruwang + audit dalam Master Admin
function renderStaffCard() {
  const host = document.getElementById('staffCardHost');
  if (!host) return;
  const staff = getStaff();
  const audit = Array.isArray(state.auditLog) ? state.auditLog.slice(0, 30) : [];
  host.innerHTML =
    '<div class="owner-row" style="margin-bottom:10px">' +
    '<input id="staffNameInput" placeholder="Nama juruwang" style="flex:2">' +
    '<input id="staffPinInput" placeholder="PIN 4-6 digit" inputmode="numeric" maxlength="6" style="flex:1">' +
    '<button class="btn btn-success" id="staffAddBtn">+ Tambah</button></div>' +
    (staff.length ? staff.map(s =>
      '<div class="owner-row" style="align-items:center;margin:6px 0"><span style="flex:1">👤 <b>' + escHtml(s.name) + '</b></span>' +
      '<button class="btn btn-outline" data-staff-del="' + escHtml(s.id) + '">Padam</button></div>').join('')
      : '<p style="color:var(--muted);font-size:13px">Belum ada juruwang. Tambah nama + PIN, juruwang wajib log masuk sebelum jualan.</p>') +
    '<h4 style="margin:18px 0 8px">🧾 Jejak Audit Terkini</h4>' +
    (audit.length ? audit.map(a =>
      '<div style="display:flex;gap:8px;font-size:12px;padding:7px 0;border-bottom:1px solid #e0f2fe">' +
      '<span style="color:var(--muted);white-space:nowrap">' + escHtml(String(a.ts).slice(0, 16).replace('T', ' ')) + '</span>' +
      '<b>' + escHtml(a.cashier) + '</b><span style="flex:1">' + escHtml(a.action) + ' — ' + escHtml(a.detail) + '</span>' +
      (a.amount ? '<b>RM ' + Number(a.amount).toFixed(2) + '</b>' : '') + '</div>').join('')
      : '<p style="color:var(--muted);font-size:13px">Belum ada rekod audit.</p>');
  const addBtn = document.getElementById('staffAddBtn');
  if (addBtn) addBtn.addEventListener('click', () => {
    const name = document.getElementById('staffNameInput').value.trim();
    const pin = document.getElementById('staffPinInput').value.trim();
    if (!name || !/^\d{4,6}$/.test(pin)) { showToast('Isi nama dan PIN 4-6 digit.'); return; }
    if (!Array.isArray(state.settings.staff)) state.settings.staff = [];
    state.settings.staff.push({ id: uniqueId('STF'), name: name, pin: pin });
    saveLocalState();
    queuePost({ action: 'saveSettings', settings: { staff: state.settings.staff } }, 'settings-staff');
    auditLog('TAMBAH_JURUWANG', name);
    renderStaffCard(); renderCashierChip();
    showToast('Juruwang ' + name + ' ditambah.');
  });
  host.querySelectorAll('[data-staff-del]').forEach(b => b.addEventListener('click', () => {
    const s = getStaff().find(x => x.id === b.dataset.staffDel);
    state.settings.staff = getStaff().filter(x => x.id !== b.dataset.staffDel);
    saveLocalState();
    queuePost({ action: 'saveSettings', settings: { staff: state.settings.staff } }, 'settings-staff');
    auditLog('PADAM_JURUWANG', s ? s.name : '');
    renderStaffCard(); renderCashierChip();
  }));
}
(function () {
  const masterView = document.getElementById('masterView');
  if (masterView && !document.getElementById('staffCardHost')) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>👥 Akaun Juruwang & Jejak Audit</h3>' +
      '<p style="color:var(--muted);font-size:13px">Setiap juruwang log masuk PIN sendiri. Semua jualan, batal dan perubahan direkod atas nama juruwang.</p>' +
      '<div id="staffCardHost"></div>';
    masterView.appendChild(card);
  }
  renderCashierChip();
  setTimeout(() => { renderCashierChip(); openCashierLogin(false); }, 1500);
})();

// =========================================================================
// v5.5 — QR DUITNOW DINAMIK ikut jumlah troli
// Admin tampal kod QR DuitNow kedai sekali (teks payload dari QR bank).
// App jana QR baharu dengan jumlah tepat setiap jualan — pelanggan imbas,
// jumlah sudah terisi, tak boleh tersilap key-in.
// Nota jujur: QR dinamik ini tidak sahkan duit masuk akaun secara automatik;
// pengesahan bank sebenar perlu akaun merchant gateway. Snap resit kekal bukti.
// =========================================================================
function crc16ccitt(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
    crc &= 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
function parseEmvTlv(payload) {
  const out = [];
  let i = 0;
  while (i + 4 <= payload.length) {
    const tag = payload.slice(i, i + 2);
    const len = parseInt(payload.slice(i + 2, i + 4), 10);
    if (isNaN(len) || i + 4 + len > payload.length) return null;
    out.push({ tag, value: payload.slice(i + 4, i + 4 + len) });
    i += 4 + len;
  }
  return i === payload.length ? out : null;
}
function buildDynamicQrPayload(staticPayload, amount) {
  const clean = String(staticPayload || '').trim();
  const tlv = parseEmvTlv(clean);
  if (!tlv || !tlv.some(t => t.tag === '00')) return '';
  const amt = Number(amount).toFixed(2);
  let parts = [];
  let hasAmount = false;
  tlv.forEach(t => {
    if (t.tag === '63') return; // CRC dikira semula
    if (t.tag === '01') { parts.push('010212'); return; } // dinamik
    if (t.tag === '54') { parts.push('54' + String(amt.length).padStart(2, '0') + amt); hasAmount = true; return; }
    parts.push(t.tag + String(t.value.length).padStart(2, '0') + t.value);
  });
  if (!hasAmount) {
    // Sisip jumlah sebelum tag 58 (negara) jika ada, jika tidak di hujung
    const amtPart = '54' + String(amt.length).padStart(2, '0') + amt;
    const idx58 = parts.findIndex(p => p.startsWith('58'));
    if (idx58 >= 0) parts.splice(idx58, 0, amtPart); else parts.push(amtPart);
  }
  const body = parts.join('') + '6304';
  return body + crc16ccitt(body);
}
function dynamicQrImageUrl(amount) {
  const payload = buildDynamicQrPayload(state.settings && state.settings.duitnowPayload, amount);
  if (!payload) return '';
  return 'https://api.qrserver.com/v1/create-qr-code/?size=560x560&margin=16&color=0c2d48&data=' + encodeURIComponent(payload);
}
function renderDynamicQr() {
  const box = document.getElementById('dynamicQrBox');
  if (!box) return;
  const totalEl = document.getElementById('payModalTotal');
  const amount = totalEl ? parseFloat(String(totalEl.textContent).replace(/[^0-9.]/g, '')) : 0;
  const url = amount > 0 ? dynamicQrImageUrl(amount) : '';
  if (!url) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.style.display = '';
  box.innerHTML = '<div style="text-align:center;background:#f0f9ff;border:1px solid #bae6fd;border-radius:20px;padding:16px;margin:12px 0">' +
    '<b style="color:#075985">📱 QR DuitNow — Jumlah Tepat RM ' + amount.toFixed(2) + '</b>' +
    '<div style="background:#fff;border-radius:16px;padding:12px;margin:12px auto;max-width:250px"><img alt="QR DuitNow dinamik" style="width:100%;display:block" src="' + url + '"></div>' +
    '<small style="color:var(--muted)">Pelanggan imbas, jumlah sudah terisi. Selepas bayar, snap resit sebagai bukti.</small></div>';
}
(function () {
  // Kotak QR dalam modal bayaran, sebelum butang snap
  const snapBtn = document.getElementById('snapReceiptBtn');
  if (snapBtn && !document.getElementById('dynamicQrBox')) {
    const box = document.createElement('div');
    box.id = 'dynamicQrBox';
    box.style.display = 'none';
    snapBtn.parentNode.insertBefore(box, snapBtn);
  }
  // Kad tetapan QR dalam Master Admin
  const masterView = document.getElementById('masterView');
  if (masterView && !document.getElementById('duitnowCardHost')) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>📱 QR DuitNow Dinamik</h3>' +
      '<p style="color:var(--muted);font-size:13px">Tampal teks kod QR DuitNow kedai anda sekali sahaja (dari app bank / merchant). Selepas itu setiap jualan QR ikut jumlah troli automatik.</p>' +
      '<div id="duitnowCardHost"></div>';
    masterView.appendChild(card);
  }
  renderDuitnowCard();
})();
function renderDuitnowCard() {
  const host = document.getElementById('duitnowCardHost');
  if (!host) return;
  const cur = (state.settings && state.settings.duitnowPayload) || '';
  host.innerHTML =
    '<textarea id="duitnowPayloadInput" rows="3" placeholder="Tampal teks payload QR DuitNow di sini (bermula 000201...)" style="width:100%;border-radius:14px;border:1px solid #bae6fd;padding:12px">' + escHtml(cur) + '</textarea>' +
    '<div class="owner-row" style="margin-top:10px"><button class="btn btn-success" id="duitnowSaveBtn">Simpan QR Kedai</button>' +
    '<span id="duitnowStatus" style="font-size:12px;color:var(--muted)">' + (cur ? '✅ QR kedai sudah ditetapkan' : 'Belum ditetapkan') + '</span></div>';
  document.getElementById('duitnowSaveBtn').addEventListener('click', () => {
    const v = document.getElementById('duitnowPayloadInput').value.trim();
    if (v && !buildDynamicQrPayload(v, 1)) { showToast('Teks QR tidak sah. Semak semula payload DuitNow.'); return; }
    state.settings.duitnowPayload = v;
    saveLocalState();
    queuePost({ action: 'saveSettings', settings: { duitnowPayload: v } }, 'settings-duitnow');
    if (typeof auditLog === 'function') auditLog('TETAP_QR_DUITNOW', v ? 'QR kedai ditetapkan' : 'QR kedai dibuang');
    renderDuitnowCard();
    showToast(v ? 'QR DuitNow dinamik aktif.' : 'QR DuitNow dibuang.');
  });
}

// =========================================================================
// v5.6 — LAPORAN LENGKAP + EKSPORT EXCEL/PDF
// Julat tarikh, jualan ikut hari/juruwang/produk/kaedah bayaran,
// untung kasar, stok rendah. Eksport CSV (Excel) dan cetak PDF A4.
// =========================================================================
function saleDateKey(s) {
  const d = new Date(s.date);
  if (isNaN(d)) return String(s.date || '').slice(0, 10);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function reportRange() {
  const from = document.getElementById('repFrom');
  const to = document.getElementById('repTo');
  const today = new Date().toISOString().slice(0, 10);
  return { from: (from && from.value) || today.slice(0, 8) + '01', to: (to && to.value) || today };
}
function buildReport() {
  const r = reportRange();
  const sales = (state.sales || []).filter(s => {
    const k = saleDateKey(s);
    return k >= r.from && k <= r.to && !s.voided;
  });
  const byDay = {}, byCashier = {}, byProduct = {}, byMethod = {};
  let total = 0, profit = 0, discount = 0;
  sales.forEach(s => {
    total += Number(s.total) || 0;
    profit += Number(s.profit) || 0;
    discount += Number(s.discount) || 0;
    const day = saleDateKey(s);
    byDay[day] = (byDay[day] || 0) + (Number(s.total) || 0);
    const cashier = s.cashier || 'Juruwang';
    byCashier[cashier] = byCashier[cashier] || { count: 0, total: 0 };
    byCashier[cashier].count++; byCashier[cashier].total += Number(s.total) || 0;
    byMethod[s.paymentMethod || '-'] = (byMethod[s.paymentMethod || '-'] || 0) + (Number(s.total) || 0);
    (s.items || []).forEach(it => {
      byProduct[it.name] = byProduct[it.name] || { qty: 0, total: 0 };
      byProduct[it.name].qty += Number(it.qty) || 0;
      byProduct[it.name].total += (Number(it.qty) || 0) * (Number(it.price) || 0);
    });
  });
  const lowStock = (state.products || []).filter(p => Number(p.stock) <= (Number(p.minStock) || 5));
  return { range: r, sales, byDay, byCashier, byProduct, byMethod, total, profit, discount, lowStock };
}
function reportTable(title, rows) {
  if (!rows.length) return '<h4 style="margin:16px 0 6px">' + title + '</h4><p style="color:var(--muted);font-size:13px">Tiada data.</p>';
  return '<h4 style="margin:16px 0 6px">' + title + '</h4><table style="width:100%;font-size:13px;border-collapse:collapse">' +
    rows.map(r => '<tr>' + r.map((c, i) =>
      '<td style="padding:7px 8px;border-bottom:1px solid #e0f2fe;' + (i === r.length - 1 ? 'text-align:right;font-weight:800' : '') + '">' + escHtml(c) + '</td>').join('') + '</tr>').join('') +
    '</table>';
}
function renderFullReport() {
  const host = document.getElementById('fullReportHost');
  if (!host) return;
  const rep = buildReport();
  const rm = n => 'RM ' + Number(n).toFixed(2);
  host.innerHTML =
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:12px 0">' +
    [['Jumlah Jualan', rm(rep.total)], ['Bilangan Resit', rep.sales.length], ['Untung Kasar', rm(rep.profit)], ['Diskaun Diberi', rm(rep.discount)]]
      .map(x => '<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:16px;padding:14px;text-align:center"><small style="color:var(--muted)">' + x[0] + '</small><div style="font-size:20px;font-weight:900;color:#075985">' + x[1] + '</div></div>').join('') +
    '</div>' +
    reportTable('📅 Jualan Ikut Hari', Object.keys(rep.byDay).sort().map(d => [d, rm(rep.byDay[d])])) +
    reportTable('👤 Jualan Ikut Juruwang', Object.keys(rep.byCashier).map(c => [c, rep.byCashier[c].count + ' resit', rm(rep.byCashier[c].total)])) +
    reportTable('💳 Ikut Kaedah Bayaran', Object.keys(rep.byMethod).map(m => [m, rm(rep.byMethod[m])])) +
    reportTable('🏆 Produk Terlaris', Object.keys(rep.byProduct).sort((a, b) => rep.byProduct[b].total - rep.byProduct[a].total).slice(0, 15)
      .map(p => [p, rep.byProduct[p].qty + ' unit', rm(rep.byProduct[p].total)])) +
    reportTable('⚠️ Stok Rendah', rep.lowStock.map(p => [p.name, 'Stok ' + p.stock]));
}
function exportReportCsv() {
  const rep = buildReport();
  const lines = [['LAPORAN JUALAN', rep.range.from + ' hingga ' + rep.range.to], [],
    ['Jumlah Jualan', rep.total.toFixed(2)], ['Bilangan Resit', rep.sales.length],
    ['Untung Kasar', rep.profit.toFixed(2)], ['Diskaun', rep.discount.toFixed(2)], [],
    ['HARI', 'JUALAN RM'], ...Object.keys(rep.byDay).sort().map(d => [d, rep.byDay[d].toFixed(2)]), [],
    ['JURUWANG', 'RESIT', 'JUALAN RM'], ...Object.keys(rep.byCashier).map(c => [c, rep.byCashier[c].count, rep.byCashier[c].total.toFixed(2)]), [],
    ['KAEDAH BAYARAN', 'RM'], ...Object.keys(rep.byMethod).map(m => [m, rep.byMethod[m].toFixed(2)]), [],
    ['PRODUK', 'UNIT', 'RM'], ...Object.keys(rep.byProduct).map(p => [p, rep.byProduct[p].qty, rep.byProduct[p].total.toFixed(2)]), [],
    ['STOK RENDAH', 'BAKI'], ...rep.lowStock.map(p => [p.name, p.stock])];
  const csv = '﻿' + lines.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'Laporan-Jualan-' + rep.range.from + '-' + rep.range.to + '.csv';
  a.click();
  if (typeof auditLog === 'function') auditLog('EKSPORT_LAPORAN', rep.range.from + ' hingga ' + rep.range.to, rep.total);
}
function printReportPdf() {
  const rep = buildReport();
  const host = document.getElementById('fullReportHost');
  const area = document.getElementById('printArea');
  if (!area || !host) return;
  area.className = 'print-a4';
  area.innerHTML = '<div style="font-family:Arial;padding:10px"><h2>' + escHtml((state.settings && state.settings.shopName) || CURRENT_SHOP_ID) + '</h2>' +
    '<p>Laporan Jualan ' + rep.range.from + ' hingga ' + rep.range.to + '</p>' + host.innerHTML + '</div>';
  window.print();
}
(function () {
  const view = document.getElementById('reportView');
  if (!view || document.getElementById('fullReportHost')) return;
  const today = new Date().toISOString().slice(0, 10);
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = '<h3>📈 Laporan Lengkap</h3>' +
    '<div class="owner-row" style="align-items:end">' +
    '<label style="flex:1">Dari<input type="date" id="repFrom" value="' + today.slice(0, 8) + '01" style="width:100%"></label>' +
    '<label style="flex:1">Hingga<input type="date" id="repTo" value="' + today + '" style="width:100%"></label>' +
    '<button class="btn btn-success" id="repShowBtn">Papar</button></div>' +
    '<div id="fullReportHost"></div>' +
    '<div class="owner-row" style="margin-top:14px">' +
    '<button class="btn btn-success" id="repCsvBtn">⬇️ Eksport Excel (CSV)</button>' +
    '<button class="btn btn-outline" id="repPdfBtn">🖨️ Cetak / Simpan PDF</button></div>';
  view.appendChild(card);
  document.getElementById('repShowBtn').addEventListener('click', renderFullReport);
  document.getElementById('repCsvBtn').addEventListener('click', exportReportCsv);
  document.getElementById('repPdfBtn').addEventListener('click', printReportPdf);
  renderFullReport();
})();

// =========================================================================
// v5.7 — E-INVOIS LHDN MyInvois (penyediaan fail)
// Jana fail JSON format MyInvois dari invois sedia ada untuk dihantar ke
// portal MyInvois LHDN. Penghantaran automatik API perlukan akaun MyInvois
// dan kelulusan LHDN pemilik perniagaan — app sediakan fail yang betul.
// =========================================================================
function buildMyInvoisJson(inv) {
  const s = state.settings || {};
  const items = (inv.items || []).map((it, i) => ({
    ID: [{ _: String(i + 1) }],
    InvoicedQuantity: [{ _: Number(it.qty) || 0, unitCode: 'C62' }],
    LineExtensionAmount: [{ _: Number(((Number(it.qty) || 0) * (Number(it.price) || 0)).toFixed(2)), currencyID: 'MYR' }],
    Item: [{
      CommodityClassification: [{ ItemClassificationCode: [{ _: '022', listID: 'CLASS' }] }],
      Description: [{ _: it.name || 'Item' }]
    }],
    Price: [{ PriceAmount: [{ _: Number(it.price) || 0, currencyID: 'MYR' }] }],
    ItemPriceExtension: [{ Amount: [{ _: Number(((Number(it.qty) || 0) * (Number(it.price) || 0)).toFixed(2)), currencyID: 'MYR' }] }]
  }));
  const total = Number(inv.total) || 0;
  const tax = Number(inv.taxAmount) || 0;
  return {
    _D: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
    _A: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
    _B: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
    Invoice: [{
      ID: [{ _: inv.docNo || inv.invoiceId }],
      IssueDate: [{ _: String(inv.docDate || new Date().toISOString().slice(0, 10)).slice(0, 10) }],
      IssueTime: [{ _: new Date().toISOString().slice(11, 19) + 'Z' }],
      InvoiceTypeCode: [{ _: '01', listVersionID: '1.0' }],
      DocumentCurrencyCode: [{ _: 'MYR' }],
      AccountingSupplierParty: [{
        Party: [{
          IndustryClassificationCode: [{ _: s.msicCode || '56101', name: s.msicName || 'Restoran dan perkhidmatan makanan' }],
          PartyIdentification: [
            { ID: [{ _: s.tinNo || '', schemeID: 'TIN' }] },
            { ID: [{ _: s.regNo || '', schemeID: 'BRN' }] }
          ],
          PostalAddress: [{
            CityName: [{ _: s.cityName || '' }],
            PostalZone: [{ _: s.postalZone || '' }],
            CountrySubentityCode: [{ _: s.stateCode || '02' }],
            AddressLine: [{ Line: [{ _: s.shopAddress || '' }] }],
            Country: [{ IdentificationCode: [{ _: 'MYS', listID: 'ISO3166-1', listAgencyID: '6' }] }]
          }],
          PartyLegalEntity: [{ RegistrationName: [{ _: s.shopName || '' }] }],
          Contact: [{ Telephone: [{ _: s.shopPhone || '' }], ElectronicMail: [{ _: s.shopEmail || '' }] }]
        }]
      }],
      AccountingCustomerParty: [{
        Party: [{
          PartyIdentification: [
            { ID: [{ _: inv.customerTin || 'EI00000000010', schemeID: 'TIN' }] },
            { ID: [{ _: inv.customerRegNo || 'NA', schemeID: 'BRN' }] }
          ],
          PostalAddress: [{
            CityName: [{ _: inv.customerCity || '' }],
            PostalZone: [{ _: inv.customerPostal || '' }],
            CountrySubentityCode: [{ _: inv.customerState || '02' }],
            AddressLine: [{ Line: [{ _: inv.customerAddress || '' }] }],
            Country: [{ IdentificationCode: [{ _: 'MYS', listID: 'ISO3166-1', listAgencyID: '6' }] }]
          }],
          PartyLegalEntity: [{ RegistrationName: [{ _: inv.customerName || 'Pelanggan' }] }],
          Contact: [{ Telephone: [{ _: inv.customerPhone || '' }], ElectronicMail: [{ _: inv.customerEmail || '' }] }]
        }]
      }],
      TaxTotal: [{
        TaxAmount: [{ _: tax, currencyID: 'MYR' }],
        TaxSubtotal: [{
          TaxableAmount: [{ _: Number((total - tax).toFixed(2)), currencyID: 'MYR' }],
          TaxAmount: [{ _: tax, currencyID: 'MYR' }],
          TaxCategory: [{ ID: [{ _: tax > 0 ? '01' : '06' }], TaxScheme: [{ ID: [{ _: 'OTH', schemeID: 'UN/ECE 5153', schemeAgencyID: '6' }] }] }]
        }]
      }],
      LegalMonetaryTotal: [{
        LineExtensionAmount: [{ _: Number(inv.subtotal || total).toFixed(2) * 1, currencyID: 'MYR' }],
        TaxExclusiveAmount: [{ _: Number((total - tax).toFixed(2)), currencyID: 'MYR' }],
        TaxInclusiveAmount: [{ _: total, currencyID: 'MYR' }],
        PayableAmount: [{ _: total, currencyID: 'MYR' }]
      }],
      InvoiceLine: items
    }]
  };
}
function downloadMyInvois(inv) {
  const s = state.settings || {};
  if (!s.tinNo) { showToast('Isi No. TIN kedai dahulu di Master Admin → E-Invois LHDN.'); return; }
  const json = buildMyInvoisJson(inv);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' }));
  a.download = 'MyInvois-' + String(inv.docNo || inv.invoiceId).replace(/[^A-Za-z0-9-]/g, '-') + '.json';
  a.click();
  if (typeof auditLog === 'function') auditLog('EINVOIS_JANA', inv.docNo || '', inv.total);
  showToast('Fail MyInvois dijana. Hantar di portal MyInvois LHDN.');
}
function renderEinvoiceCard() {
  const host = document.getElementById('einvoiceCardHost');
  if (!host) return;
  const s = state.settings || {};
  const invoices = (state.invoices || []).filter(i => i.docType !== 'quote').slice(0, 20);
  host.innerHTML =
    '<div class="owner-row"><input id="tinInput" placeholder="No. TIN kedai (cth C1234567890)" value="' + escHtml(s.tinNo || '') + '" style="flex:2">' +
    '<input id="msicInput" placeholder="Kod MSIC" value="' + escHtml(s.msicCode || '') + '" style="flex:1">' +
    '<button class="btn btn-success" id="tinSaveBtn">Simpan</button></div>' +
    '<p style="font-size:12px;color:var(--muted)">Fail JSON format MyInvois dijana dari invois. Hantar fail di portal MyInvois LHDN untuk pengesahan. Penghantaran automatik perlukan akaun API MyInvois pemilik.</p>' +
    (invoices.length ? invoices.map(inv =>
      '<div class="owner-row" style="align-items:center;margin:6px 0"><span style="flex:1">🧾 <b>' + escHtml(inv.docNo || '') + '</b> · ' + escHtml(inv.customerName || '') + ' · RM ' + Number(inv.total || 0).toFixed(2) + '</span>' +
      '<button class="btn btn-outline" data-einv="' + escHtml(inv.invoiceId) + '">⬇️ MyInvois JSON</button></div>').join('')
      : '<p style="color:var(--muted);font-size:13px">Belum ada invois. Buat invois di Invois & LO dahulu.</p>');
  document.getElementById('tinSaveBtn').addEventListener('click', () => {
    state.settings.tinNo = document.getElementById('tinInput').value.trim();
    state.settings.msicCode = document.getElementById('msicInput').value.trim();
    saveLocalState();
    queuePost({ action: 'saveSettings', settings: { tinNo: state.settings.tinNo, msicCode: state.settings.msicCode } }, 'settings-tin');
    showToast('Maklumat e-invois disimpan.');
  });
  host.querySelectorAll('[data-einv]').forEach(b => b.addEventListener('click', () => {
    const inv = (state.invoices || []).find(i => i.invoiceId === b.dataset.einv);
    if (inv) downloadMyInvois(inv);
  }));
}
(function () {
  const masterView = document.getElementById('masterView');
  if (masterView && !document.getElementById('einvoiceCardHost')) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>🧾 E-Invois LHDN MyInvois</h3><div id="einvoiceCardHost"></div>';
    masterView.appendChild(card);
  }
  renderEinvoiceCard();
})();

// =========================================================================
// v5.8 — TOKEN KESELAMATAN SETIAP KEDAI
// Pemilik jana token dalam panel pemilik, link pengguna bawa token sekali,
// app simpan token pada peranti dan hantar bersama setiap data.
// Token lama tidak sah selepas pemilik jana token baharu.
// =========================================================================
function shopToken() {
  const fromUrl = new URLSearchParams(location.search).get('t');
  if (fromUrl) {
    try { localStorage.setItem('POS_TOKEN_' + CURRENT_SHOP_ID, fromUrl); } catch (e) {}
    return fromUrl;
  }
  try { return localStorage.getItem('POS_TOKEN_' + CURRENT_SHOP_ID) || ''; } catch (e) { return ''; }
}
shopToken();

// =========================================================================
// v5.9 — STOK LANJUTAN: amaran stok rendah, tarikh luput, stocktake,
// pembekal dan pesanan belian (PO).
// =========================================================================
function stockAlerts() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const low = [], expiring = [], expired = [];
  (state.products || []).forEach(p => {
    if (Number(p.stock) <= (Number(p.minStock) || 5)) low.push(p);
    if (p.expiryDate) {
      const d = new Date(p.expiryDate); d.setHours(0, 0, 0, 0);
      const days = Math.round((d - today) / 86400000);
      if (days < 0) expired.push({ p, days });
      else if (days <= 7) expiring.push({ p, days });
    }
  });
  return { low, expiring, expired };
}
function renderStockCard() {
  const host = document.getElementById('stockCardHost');
  if (!host) return;
  const a = stockAlerts();
  const suppliers = (state.settings && state.settings.suppliers) || [];
  host.innerHTML =
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:10px 0">' +
    [['⚠️ Stok Rendah', a.low.length, '#fff7ed', '#9a3412'], ['⏳ Luput ≤7 Hari', a.expiring.length, '#fefce8', '#854d0e'], ['🚫 Sudah Luput', a.expired.length, '#fef2f2', '#991b1b']]
      .map(x => '<div style="background:' + x[2] + ';border-radius:16px;padding:14px;text-align:center"><small>' + x[0] + '</small><div style="font-size:24px;font-weight:900;color:' + x[3] + '">' + x[1] + '</div></div>').join('') + '</div>' +
    (a.low.length ? '<h4>Stok Rendah — tekan untuk stocktake</h4>' + a.low.map(p =>
      '<div class="owner-row" style="align-items:center;margin:5px 0"><span style="flex:1">' + escHtml(p.name) + ' · stok <b>' + p.stock + '</b>' + (p.expiryDate ? ' · luput ' + escHtml(p.expiryDate) : '') + '</span>' +
      '<button class="btn btn-outline" data-stocktake="' + escHtml(p.id) + '">Stocktake</button>' +
      '<button class="btn btn-outline" data-expiry="' + escHtml(p.id) + '">Tarikh Luput</button></div>').join('') : '<p style="color:var(--muted)">Stok semua mencukupi. 🎉</p>') +
    (a.expiring.length || a.expired.length ? '<h4>Amaran Luput</h4>' +
      a.expired.map(x => '<p>🚫 ' + escHtml(x.p.name) + ' luput ' + Math.abs(x.days) + ' hari lepas</p>').join('') +
      a.expiring.map(x => '<p>⏳ ' + escHtml(x.p.name) + ' luput dalam ' + x.days + ' hari</p>').join('') : '') +
    '<h4 style="margin-top:16px">🚚 Pembekal & Pesanan Belian</h4>' +
    '<div class="owner-row"><input id="supplierName" placeholder="Nama pembekal" style="flex:2"><input id="supplierPhone" placeholder="Telefon" style="flex:1"><button class="btn btn-success" id="supplierAddBtn">Tambah</button></div>' +
    suppliers.map((s, i) => '<div class="owner-row" style="align-items:center;margin:5px 0"><span style="flex:1">🚚 <b>' + escHtml(s.name) + '</b> ' + escHtml(s.phone || '') + '</span>' +
      '<button class="btn btn-outline" data-po="' + i + '">Jana PO Stok Rendah</button></div>').join('');
  host.querySelectorAll('[data-stocktake]').forEach(b => b.addEventListener('click', () => {
    const p = state.products.find(x => x.id === b.dataset.stocktake);
    if (!p) return;
    const val = prompt('Stocktake ' + p.name + '\nStok dalam sistem: ' + p.stock + '\nMasukkan stok fizikal sebenar:', p.stock);
    if (val === null) return;
    const actual = Number(val);
    if (isNaN(actual) || actual < 0) return showToast('Jumlah tidak sah.');
    const delta = actual - Number(p.stock);
    p.stock = actual;
    saveLocalState();
    queuePost({ action: 'saveProduct', product: p }, 'product-' + p.id);
    if (typeof auditLog === 'function') auditLog('STOCKTAKE', p.name + ' beza ' + delta, 0);
    renderStockCard(); if (typeof renderProducts === 'function') renderProducts();
    showToast('Stocktake ' + p.name + ' disimpan: ' + actual + ' (beza ' + delta + ').');
  }));
  host.querySelectorAll('[data-expiry]').forEach(b => b.addEventListener('click', () => {
    const p = state.products.find(x => x.id === b.dataset.expiry);
    if (!p) return;
    const val = prompt('Tarikh luput ' + p.name + ' (YYYY-MM-DD):', p.expiryDate || '');
    if (val === null) return;
    p.expiryDate = val.trim();
    saveLocalState();
    queuePost({ action: 'saveProduct', product: p }, 'product-' + p.id);
    renderStockCard();
    showToast('Tarikh luput disimpan.');
  }));
  const addBtn = document.getElementById('supplierAddBtn');
  if (addBtn) addBtn.addEventListener('click', () => {
    const name = document.getElementById('supplierName').value.trim();
    const phone = document.getElementById('supplierPhone').value.trim();
    if (!name) return showToast('Isi nama pembekal.');
    state.settings.suppliers = suppliers.concat([{ name, phone }]);
    saveLocalState();
    queuePost({ action: 'saveSettings', settings: { suppliers: state.settings.suppliers } }, 'settings-suppliers');
    renderStockCard();
  });
  host.querySelectorAll('[data-po]').forEach(b => b.addEventListener('click', () => {
    const s = suppliers[Number(b.dataset.po)];
    if (!s) return;
    const lines = a.low.map(p => '• ' + p.name + ' — baki ' + p.stock + ', pesan ' + Math.max(10, (Number(p.minStock) || 5) * 2) + ' unit');
    const text = 'PESANAN BELIAN\n' + ((state.settings && state.settings.shopName) || CURRENT_SHOP_ID) + '\nKepada: ' + s.name + '\nTarikh: ' + new Date().toLocaleDateString('ms-MY') + '\n\n' + (lines.join('\n') || 'Tiada stok rendah.') + '\n\nTerima kasih.';
    if (s.phone) window.open('https://wa.me/' + s.phone.replace(/\D/g, '') + '?text=' + encodeURIComponent(text), '_blank');
    else { navigator.clipboard && navigator.clipboard.writeText(text); showToast('PO disalin. Tampal kepada pembekal.'); }
    if (typeof auditLog === 'function') auditLog('PO_JANA', s.name, 0);
  }));
}
(function () {
  const view = document.getElementById('purchaseView') || document.getElementById('masterView');
  if (view && !document.getElementById('stockCardHost')) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>📦 Stok Lanjutan</h3><div id="stockCardHost"></div>';
    view.appendChild(card);
  }
  renderStockCard();
})();

// =========================================================================
// v6.0 — PROMOSI + KESETIAAN PELANGGAN
// Kod promosi peratus/RM, mata kesetiaan ikut nombor telefon pelanggan:
// RM1 belanja = 1 mata, 100 mata = RM1 diskaun tebus.
// =========================================================================
function promoList() { return (state.settings && state.settings.promos) || []; }
function loyaltyMap() { return (state.settings && state.settings.loyalty) || {}; }
function applyPromoCode(code) {
  const promo = promoList().find(p => p.code.toUpperCase() === String(code || '').trim().toUpperCase() && p.active !== false);
  if (!promo) { showToast('Kod promosi tidak sah atau tamat.'); return null; }
  const subtotal = cart.reduce((s, i) => s + i.price * i.qty, 0);
  const disc = promo.type === 'percent' ? subtotal * Number(promo.value) / 100 : Number(promo.value);
  document.getElementById('discountInput').value = Math.min(subtotal, disc).toFixed(2);
  renderCart();
  if (typeof auditLog === 'function') auditLog('PROMOSI', promo.code, disc);
  showToast('Promosi ' + promo.code + ' dipakai: diskaun RM' + Math.min(subtotal, disc).toFixed(2));
  return promo;
}
function loyaltyPoints(phone) { return Number(loyaltyMap()[String(phone || '').replace(/\D/g, '')]) || 0; }
function addLoyaltyPoints(phone, amount) {
  const key = String(phone || '').replace(/\D/g, '');
  if (!key) return 0;
  const map = Object.assign({}, loyaltyMap());
  map[key] = (Number(map[key]) || 0) + Math.floor(Number(amount) || 0);
  state.settings.loyalty = map;
  saveLocalState();
  queuePost({ action: 'saveSettings', settings: { loyalty: map } }, 'settings-loyalty');
  return map[key];
}
function redeemLoyalty(phone) {
  const pts = loyaltyPoints(phone);
  const rm = Math.floor(pts / 100);
  if (rm < 1) { showToast('Mata belum cukup. Baki ' + pts + ' mata (100 mata = RM1).'); return 0; }
  const subtotal = cart.reduce((s, i) => s + i.price * i.qty, 0);
  const use = Math.min(rm, subtotal);
  document.getElementById('discountInput').value = use.toFixed(2);
  const map = Object.assign({}, loyaltyMap());
  map[String(phone).replace(/\D/g, '')] = pts - Math.round(use * 100);
  state.settings.loyalty = map;
  saveLocalState();
  queuePost({ action: 'saveSettings', settings: { loyalty: map } }, 'settings-loyalty');
  renderCart();
  showToast('Tebus ' + Math.round(use * 100) + ' mata = diskaun RM' + use.toFixed(2));
  return use;
}
function renderPromoCard() {
  const host = document.getElementById('promoCardHost');
  if (!host) return;
  host.innerHTML =
    '<div class="owner-row"><input id="promoCode" placeholder="Kod (cth RAYA10)" style="flex:1">' +
    '<select id="promoType"><option value="percent">Peratus %</option><option value="amount">RM tetap</option></select>' +
    '<input id="promoValue" type="number" placeholder="Nilai" style="flex:1">' +
    '<button class="btn btn-success" id="promoAddBtn">Tambah Promosi</button></div>' +
    promoList().map((p, i) => '<div class="owner-row" style="align-items:center;margin:5px 0"><span style="flex:1">🏷️ <b>' + escHtml(p.code) + '</b> — ' +
      (p.type === 'percent' ? p.value + '%' : 'RM' + Number(p.value).toFixed(2)) + '</span>' +
      '<button class="btn btn-outline" data-promo-del="' + i + '">Padam</button></div>').join('') +
    '<p style="font-size:12px;color:var(--muted)">Juruwang guna kod di troli Jualan. Kesetiaan: RM1 = 1 mata, 100 mata = RM1. Pelanggan berdaftar: ' + Object.keys(loyaltyMap()).length + '</p>';
  document.getElementById('promoAddBtn').addEventListener('click', () => {
    const code = document.getElementById('promoCode').value.trim().toUpperCase();
    const type = document.getElementById('promoType').value;
    const value = Number(document.getElementById('promoValue').value);
    if (!code || !value) return showToast('Isi kod dan nilai promosi.');
    state.settings.promos = promoList().filter(p => p.code !== code).concat([{ code, type, value, active: true }]);
    saveLocalState();
    queuePost({ action: 'saveSettings', settings: { promos: state.settings.promos } }, 'settings-promos');
    renderPromoCard();
    showToast('Promosi ' + code + ' disimpan.');
  });
  host.querySelectorAll('[data-promo-del]').forEach(b => b.addEventListener('click', () => {
    state.settings.promos = promoList().filter((_, i) => i !== Number(b.dataset.promoDel));
    saveLocalState();
    queuePost({ action: 'saveSettings', settings: { promos: state.settings.promos } }, 'settings-promos');
    renderPromoCard();
  }));
}
(function () {
  const masterView = document.getElementById('masterView');
  if (masterView && !document.getElementById('promoCardHost')) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>🏷️ Promosi & Kesetiaan Pelanggan</h3><div id="promoCardHost"></div>';
    masterView.appendChild(card);
  }
  renderPromoCard();
  const discountInput = document.getElementById('discountInput');
  if (discountInput && !document.getElementById('promoUseRow')) {
    const row = document.createElement('div');
    row.id = 'promoUseRow';
    row.className = 'owner-row';
    row.style.marginTop = '8px';
    row.innerHTML = '<input id="promoUseCode" placeholder="Kod promosi" style="flex:1">' +
      '<button class="btn btn-outline" id="promoUseBtn">Pakai Kod</button>' +
      '<input id="loyaltyPhone" placeholder="Telefon pelanggan" style="flex:1">' +
      '<button class="btn btn-outline" id="loyaltyRedeemBtn">Tebus Mata</button>';
    discountInput.closest('.card,section,div').appendChild(row);
    document.getElementById('promoUseBtn').addEventListener('click', () =>
      applyPromoCode(document.getElementById('promoUseCode').value));
    document.getElementById('loyaltyRedeemBtn').addEventListener('click', () =>
      redeemLoyalty(document.getElementById('loyaltyPhone').value));
  }
})();

// =========================================================================
// v6.1 — PAPAN PEMUKA PELBAGAI CAWANGAN (panel pemilik)
// Jualan hari ini + bulan ini setiap kedai/cawangan dalam satu paparan.
// =========================================================================
async function loadBranchDashboard() {
  const host = document.getElementById('branchDashHost');
  if (!host) return;
  host.innerHTML = '<p style="color:var(--muted)">Memuatkan jualan semua cawangan…</p>';
  const res = await apiGet({ action: 'getBranchSummary', masterPass: ownerPass47 });
  if (!res || !res.ok) { host.innerHTML = '<p style="color:#b91c1c">Gagal muat. Cuba semula.</p>'; return; }
  const rows = (res.branches || []).slice().sort((a, b) => b.monthTotal - a.monthTotal);
  const totToday = rows.reduce((s, r) => s + r.todayTotal, 0);
  const totMonth = rows.reduce((s, r) => s + r.monthTotal, 0);
  host.innerHTML =
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:10px 0">' +
    [['🏢 Cawangan', rows.length], ['💰 Jualan Hari Ini', 'RM ' + totToday.toFixed(2)], ['📅 Jualan Bulan Ini', 'RM ' + totMonth.toFixed(2)]]
      .map(x => '<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:16px;padding:14px;text-align:center"><small style="color:var(--muted)">' + x[0] + '</small><div style="font-size:20px;font-weight:900;color:#075985">' + x[1] + '</div></div>').join('') + '</div>' +
    '<table style="width:100%;font-size:13px;border-collapse:collapse"><tr><th style="text-align:left;padding:8px">Cawangan</th><th style="text-align:right;padding:8px">Hari Ini</th><th style="text-align:right;padding:8px">Bulan Ini</th><th style="text-align:right;padding:8px">Resit Bulan</th></tr>' +
    rows.map(r => '<tr><td style="padding:8px;border-bottom:1px solid #e0f2fe"><b>' + escHtml(r.shopName) + '</b><br><small style="color:var(--muted)">' + escHtml(r.shopId) + ' · ' + escHtml(r.status || '') + '</small></td>' +
      '<td style="padding:8px;border-bottom:1px solid #e0f2fe;text-align:right">RM ' + r.todayTotal.toFixed(2) + '</td>' +
      '<td style="padding:8px;border-bottom:1px solid #e0f2fe;text-align:right;font-weight:900">RM ' + r.monthTotal.toFixed(2) + '</td>' +
      '<td style="padding:8px;border-bottom:1px solid #e0f2fe;text-align:right">' + r.monthCount + '</td></tr>').join('') +
    '</table>';
}
(function () {
  if (!IS_OWNER_LINK) return;
  const view = document.getElementById('ownerView');
  if (view && !document.getElementById('branchDashHost')) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>🏢 Papan Pemuka Cawangan</h3><div id="branchDashHost"></div>' +
      '<button class="btn btn-outline" id="branchRefreshBtn" style="margin-top:10px">🔄 Muat Semula</button>';
    view.appendChild(card);
    document.getElementById('branchRefreshBtn').addEventListener('click', loadBranchDashboard);
  }
})();

// =========================================================================
// v6.2 — SOKONGAN PERKAKASAN
// Cetak label harga + kod bar, buka laci wang (ESC/POS melalui cetakan),
// paparan pelanggan pada skrin kedua yang ikut troli secara langsung.
// =========================================================================
function printPriceLabels() {
  const area = document.getElementById('printArea');
  if (!area) return;
  area.className = 'print-labels';
  area.innerHTML = '<style>@media print{.label-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}.price-label{border:1px solid #000;border-radius:3mm;padding:4mm;text-align:center;page-break-inside:avoid}.price-label b{font-size:15pt}.price-label .bc{font-family:monospace;letter-spacing:2px;font-size:13pt}}</style>' +
    '<div class="label-grid">' + (state.products || []).map(p =>
      '<div class="price-label"><div>' + escHtml(p.name) + '</div><b>RM ' + Number(p.price).toFixed(2) + '</b>' +
      '<div class="bc">||||| ' + escHtml(p.barcode || p.id) + ' |||||</div></div>').join('') + '</div>';
  window.print();
  if (typeof auditLog === 'function') auditLog('CETAK_LABEL', (state.products || []).length + ' produk', 0);
}
function openCashDrawer() {
  // Laci wang disambung ke pencetak resit: arahan ESC/POS kick dihantar
  // bersama cetakan. Pencetak yang menyokong akan membuka laci automatik.
  const area = document.getElementById('printArea');
  if (!area) return;
  area.className = 'print-receipt';
  area.innerHTML = '<div style="font-family:monospace;font-size:1px;color:#fff">\x1B\x70\x00\x19\xFA</div>';
  window.print();
  if (typeof auditLog === 'function') auditLog('BUKA_LACI', currentCashier ? currentCashier() : '', 0);
  showToast('Isyarat laci wang dihantar ke pencetak.');
}
let customerDisplayWin = null;
function openCustomerDisplay() {
  customerDisplayWin = window.open('', 'posCustomerDisplay', 'width=900,height=600');
  if (!customerDisplayWin) { showToast('Benarkan popup untuk paparan pelanggan.'); return; }
  updateCustomerDisplay();
  showToast('Paparan pelanggan dibuka. Seret ke skrin kedua.');
}
function updateCustomerDisplay() {
  if (!customerDisplayWin || customerDisplayWin.closed) return;
  const total = cart.reduce((s, i) => s + i.price * i.qty, 0);
  const shop = (state.settings && state.settings.shopName) || CURRENT_SHOP_ID;
  customerDisplayWin.document.body.innerHTML =
    '<div style="font-family:Arial;background:#082f49;color:#fff;min-height:100vh;padding:32px;box-sizing:border-box">' +
    '<h1 style="margin:0 0 6px">' + escHtml(shop) + '</h1><p style="color:#7dd3fc">Selamat datang!</p>' +
    (cart.length ? cart.map(i => '<div style="display:flex;justify-content:space-between;font-size:24px;padding:10px 0;border-bottom:1px solid #155e75"><span>' +
      escHtml(i.name) + ' × ' + i.qty + '</span><b>RM ' + (i.price * i.qty).toFixed(2) + '</b></div>').join('')
      : '<p style="font-size:22px;color:#bae6fd">Sila buat pesanan di kaunter.</p>') +
    '<div style="display:flex;justify-content:space-between;font-size:40px;font-weight:900;margin-top:24px"><span>JUMLAH</span><span>RM ' + total.toFixed(2) + '</span></div></div>';
}
(function () {
  const masterView = document.getElementById('masterView');
  if (masterView && !document.getElementById('hardwareCardHost')) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>🖨️ Perkakasan Kaunter</h3><div id="hardwareCardHost">' +
      '<div class="owner-row">' +
      '<button class="btn btn-success" id="labelPrintBtn">🏷️ Cetak Label Harga</button>' +
      '<button class="btn btn-outline" id="drawerBtn">💵 Buka Laci Wang</button>' +
      '<button class="btn btn-outline" id="custDisplayBtn">🖥️ Paparan Pelanggan</button></div>' +
      '<p style="font-size:12px;color:var(--muted)">Label dicetak ikut produk semasa. Laci wang mesti disambung ke pencetak resit. Paparan pelanggan dibuka dalam tetingkap baharu untuk skrin kedua dan ikut troli secara langsung.</p></div>';
    masterView.appendChild(card);
    document.getElementById('labelPrintBtn').addEventListener('click', printPriceLabels);
    document.getElementById('drawerBtn').addEventListener('click', openCashDrawer);
    document.getElementById('custDisplayBtn').addEventListener('click', openCustomerDisplay);
  }
  setInterval(updateCustomerDisplay, 1200);
})();

// =========================================================================
// v6.3 — SANDARAN AUTOMATIK + PEMULIHAN
// Sandaran harian automatik database kedai ke folder Sandaran dalam folder
// kedai sendiri. Admin boleh buat sandaran sekarang dan lihat senarai.
// =========================================================================
async function runBackupNow() {
  showToast('Membuat sandaran…');
  const res = await apiPost({ action: 'createBackup' });
  if (res && res.ok) {
    showToast('Sandaran siap: ' + res.name);
    if (typeof auditLog === 'function') auditLog('SANDARAN', res.name, 0);
    renderBackupCard();
  } else showToast('Sandaran gagal. Cuba semula.');
}
async function renderBackupCard() {
  const host = document.getElementById('backupCardHost');
  if (!host) return;
  host.innerHTML = '<p style="color:var(--muted)">Memuatkan senarai sandaran…</p>';
  const res = await apiGet({ action: 'listBackups', shopId: CURRENT_SHOP_ID, token: (typeof shopToken === 'function' ? shopToken() : '') });
  const list = (res && res.ok && res.backups) || [];
  host.innerHTML =
    '<div class="owner-row"><button class="btn btn-success" id="backupNowBtn">💾 Sandaran Sekarang</button>' +
    '<button class="btn btn-outline" id="backupAutoBtn">⏰ Aktifkan Sandaran Harian Automatik</button></div>' +
    '<p style="font-size:12px;color:var(--muted)">Sandaran disimpan dalam folder kedai sendiri. Pemulihan: buka fail sandaran, semak data, kemudian hubungi pemilik app untuk pulihkan ke database aktif.</p>' +
    (list.length ? list.map(b => '<div class="owner-row" style="align-items:center;margin:5px 0"><span style="flex:1">🗄️ ' + escHtml(b.name) + '<br><small style="color:var(--muted)">' + escHtml(b.date) + '</small></span>' +
      '<a class="btn btn-outline" href="' + escHtml(b.url) + '" target="_blank" rel="noopener">Buka</a></div>').join('')
      : '<p style="color:var(--muted);font-size:13px">Belum ada sandaran.</p>');
  document.getElementById('backupNowBtn').addEventListener('click', runBackupNow);
  document.getElementById('backupAutoBtn').addEventListener('click', async () => {
    const r = await apiPost({ action: 'enableDailyBackup' });
    showToast(r && r.ok ? 'Sandaran harian automatik diaktifkan (2 pagi).' : 'Gagal aktifkan.');
  });
}
(function () {
  const masterView = document.getElementById('masterView');
  if (masterView && !document.getElementById('backupCardHost')) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>🗄️ Sandaran & Pemulihan</h3><div id="backupCardHost"></div>';
    masterView.appendChild(card);
  }
})();

// =========================================================================
// v6.4 — PORTAL PEMILIK MODEN: hero, statistik lesen, carian kedai,
// kiraan hari lesen berbaki. Fungsi asal kekal sepenuhnya.
// =========================================================================
(function () {
  if (!IS_OWNER_LINK) return;
  const card = document.querySelector('#ownerPanel .owner-card');
  if (!card || document.getElementById('ownerHeroChips')) return;
  const h2 = card.querySelector('h2');
  if (h2) h2.textContent = '👑 Portal Pemilik POS';
  const chips = document.createElement('div');
  chips.id = 'ownerHeroChips';
  chips.className = 'owner-hero-chips';
  chips.innerHTML = ['🏢 Rangkaian Cawangan', '🔑 Token Keselamatan', '📅 Kawalan Lesen', '🖨️ Poster QR', '📊 Jualan Langsung']
    .map(x => '<span>' + x + '</span>').join('');
  const login = document.getElementById('ownerLogin');
  if (login) card.insertBefore(chips, login);
  const pass = document.getElementById('ownerPassInput');
  if (pass) {
    pass.addEventListener('keydown', e => {
      if (e.key === 'Enter') document.getElementById('ownerLoginBtn').click();
    });
  }
  // statistik + carian selepas log masuk, ikut senarai kedai sebenar
  const main = document.getElementById('ownerMain');
  if (main && !document.getElementById('ownerStats')) {
    const stats = document.createElement('div');
    stats.id = 'ownerStats';
    stats.className = 'owner-stats';
    main.insertBefore(stats, main.firstChild);
    const search = document.createElement('input');
    search.id = 'ownerShopSearch';
    search.className = 'form-control';
    search.placeholder = '🔎 Cari kedai / cawangan…';
    search.style.marginTop = '14px';
    const list = document.getElementById('ownerShopList');
    if (list) list.parentNode.insertBefore(search, list);
    search.addEventListener('input', () => {
      const q = search.value.trim().toUpperCase();
      document.querySelectorAll('#ownerShopList .owner-shop').forEach(el => {
        el.style.display = !q || el.textContent.toUpperCase().includes(q) ? '' : 'none';
      });
    });
  }
  const listEl = document.getElementById('ownerShopList');
  if (listEl) {
    const refresh = () => {
      const shops = listEl.querySelectorAll('.owner-shop');
      if (!shops.length) return;
      let aktif = 0, tamat = 0;
      shops.forEach(el => {
        const badge = el.querySelector('.owner-badge');
        if (badge && badge.textContent.trim() === 'AKTIF') aktif++; else tamat++;
        const dateInput = el.querySelector('input[type="date"]');
        if (dateInput && dateInput.value && !el.querySelector('.owner-days')) {
          const days = Math.ceil((new Date(dateInput.value + 'T00:00:00') - new Date().setHours(0, 0, 0, 0)) / 86400000);
          const tag = document.createElement('div');
          tag.className = 'owner-days muted';
          tag.style.cssText = 'font-size:12.5px;margin-top:4px;font-weight:800;color:' + (days < 0 ? '#fca5a5' : days <= 14 ? '#fcd34d' : '#6ee7b7');
          tag.textContent = days < 0 ? '⚠️ Lesen tamat ' + Math.abs(days) + ' hari lepas'
            : days === 0 ? '⚠️ Lesen tamat hari ini' : '⏳ Baki lesen ' + days + ' hari';
          dateInput.closest('.owner-row').after(tag);
        }
      });
      const stats = document.getElementById('ownerStats');
      if (stats) stats.innerHTML =
        [['🏪 Jumlah Kedai', shops.length], ['✅ Lesen Aktif', aktif], ['⚠️ Tamat / Gantung', tamat]]
          .map(x => '<div class="owner-stat"><small>' + x[0] + '</small><div>' + x[1] + '</div></div>').join('');
    };
    new MutationObserver(refresh).observe(listEl, { childList: true });
  }
})();

// v6.9 — PELBAGAI: barang tiada dalam katalog, isi nama + harga terus ke troli
(function(){
  function ensureCard(){
    var grid=document.getElementById('productGrid'); if(!grid||document.getElementById('pelbagaiCard'))return;
    var d=document.createElement('div'); d.className='product-card pelbagai-card'; d.id='pelbagaiCard';
    d.innerHTML='<div class="product-emoji">🧺</div><div class="product-name">Pelbagai</div><div class="product-meta"><span class="product-price">Isi nama &amp; harga</span></div>';
    d.addEventListener('click',openPelbagai); grid.insertBefore(d,grid.firstChild);
  }
  function openPelbagai(){
    var m=document.getElementById('pelbagaiModal');
    if(!m){ m=document.createElement('div'); m.id='pelbagaiModal'; m.className='modal-backdrop'; m.style.zIndex='1500';
      m.innerHTML='<div class="modal-card" style="max-width:420px"><h3 style="margin:0 0 6px">🧺 Pelbagai</h3><p style="color:var(--muted);font-size:13px;margin:0 0 14px">Barang tiada dalam katalog — isi nama dan harga, terus masuk troli dan bayar seperti biasa.</p><label>Nama barang</label><input id="pelbagaiNama" class="form-control" placeholder="cth: Kuih lapis" style="margin:6px 0 12px"><label>Harga (RM)</label><input id="pelbagaiHarga" class="form-control" type="number" min="0" step="0.01" inputmode="decimal" placeholder="cth: 2.50" style="margin:6px 0 12px"><label>Kuantiti</label><input id="pelbagaiQty" class="form-control" type="number" min="1" step="1" value="1" style="margin:6px 0 16px"><div style="display:flex;gap:10px"><button class="btn btn-outline" id="pelbagaiBatal" style="flex:1">Batal</button><button class="btn btn-primary" id="pelbagaiMasuk" style="flex:2">➕ Masuk Troli</button></div></div>';
      document.body.appendChild(m);
      m.querySelector('#pelbagaiBatal').addEventListener('click',function(){m.classList.remove('open');});
      m.addEventListener('click',function(e){if(e.target===m)m.classList.remove('open');});
      m.querySelector('#pelbagaiMasuk').addEventListener('click',function(){
        var nama=m.querySelector('#pelbagaiNama').value.trim()||'Pelbagai';
        var harga=parseFloat(m.querySelector('#pelbagaiHarga').value);
        var qty=Math.max(1,parseInt(m.querySelector('#pelbagaiQty').value)||1);
        if(!(harga>0)){showToast('Isi harga dahulu.');m.querySelector('#pelbagaiHarga').focus();return;}
        cart.push({id:'PELBAGAI-'+Date.now(),name:nama,costPrice:0,price:harga,qty:qty,note:'Pelbagai'});
        playBeep(940,0.06); renderCart(); m.classList.remove('open');
        showToast(nama+' '+formatRM(harga)+' masuk troli. Terus bayar seperti biasa.');
      });
    }
    m.querySelector('#pelbagaiNama').value=''; m.querySelector('#pelbagaiHarga').value=''; m.querySelector('#pelbagaiQty').value='1';
    m.classList.add('open'); setTimeout(function(){m.querySelector('#pelbagaiNama').focus();},80);
  }
  var grid=document.getElementById('productGrid');
  if(grid){ new MutationObserver(ensureCard).observe(grid,{childList:true}); ensureCard(); }
})();

// v7.1 — BUTANG AUDIT: laporan khas auto kira untuk LHDN & semakan
function buildAudit() {
  const today = new Date().toISOString().slice(0, 10);
  const fromEl = document.getElementById('auditFrom'), toEl = document.getElementById('auditTo');
  if (fromEl && !fromEl.value) fromEl.value = today.slice(0, 8) + '01';
  if (toEl && !toEl.value) toEl.value = today;
  const from = (fromEl && fromEl.value) || today, to = (toEl && toEl.value) || today;
  const all = (state.sales || []).filter(s => { const k = saleDateKey(s); return k >= from && k <= to; });
  const sales = all.filter(s => !s.voided), voided = all.filter(s => s.voided);
  const sum = (arr, f) => arr.reduce((a, s) => a + (Number(f(s)) || 0), 0);
  const byMethod = {}, byCashier = {}, byDay = {};
  sales.forEach(s => {
    byMethod[s.paymentMethod || '-'] = (byMethod[s.paymentMethod || '-'] || 0) + (Number(s.total) || 0);
    const c = s.cashier || 'Juruwang'; byCashier[c] = byCashier[c] || { count: 0, total: 0, discount: 0 };
    byCashier[c].count++; byCashier[c].total += Number(s.total) || 0; byCashier[c].discount += Number(s.discount) || 0;
    const d = saleDateKey(s); byDay[d] = byDay[d] || { count: 0, total: 0, tax: 0 };
    byDay[d].count++; byDay[d].total += Number(s.total) || 0; byDay[d].tax += Number(s.tax) || 0;
  });
  const invs = (state.invoices || []).filter(i => { const k = String(i.date || i.createdAt || '').slice(0, 10); return !k || (k >= from && k <= to); });
  return { from, to, sales, voided, byMethod, byCashier, byDay,
    gross: sum(sales, s => s.subtotal), discount: sum(sales, s => s.discount),
    tax: sum(sales, s => s.tax), service: sum(sales, s => s.service),
    net: sum(sales, s => s.total), profit: sum(sales, s => s.profit),
    voidTotal: sum(voided, s => s.total),
    count: sales.length, voidCount: voided.length, invoiceCount: invs.length, invoiceTotal: sum(invs, i => i.total), invCount: invs.length, invTotal: sum(invs, i => i.total),
    auditCount: (state.auditLog || []).length };
}
function renderAudit() {
  const host = document.getElementById('auditHost'); if (!host) return;
  const a = buildAudit(), rm = n => 'RM ' + Number(n).toFixed(2), s = state.settings || {};
  const big = a.sales.filter(x => Number(x.total) > 10000);
  const ready = [
    ['Nama perniagaan berdaftar', !!s.shopName, s.shopName || 'Belum isi'],
    ['Alamat perniagaan', !!s.shopAddress, s.shopAddress || 'Belum isi — isi dalam borang bawah'],
    ['No. telefon', !!s.shopPhone, s.shopPhone || 'Belum isi — isi dalam borang bawah'],
    ['Emel perniagaan', !!s.shopEmail, s.shopEmail || 'Belum isi — isi dalam borang bawah'],
    ['No. TIN kedai (LHDN)', !!s.tinNo, s.tinNo ? 'Sudah isi' : 'Belum isi — isi dalam borang bawah'],
    ['No. pendaftaran SSM (BRN)', !!s.regNo, s.regNo ? 'Sudah isi' : 'Belum isi — isi dalam borang bawah'],
    ['Kod MSIC', !!s.msicCode, s.msicCode ? 'Sudah isi' : 'Belum isi — isi dalam borang bawah'],
    ['No. pendaftaran SST (jika berdaftar)', !!s.sstNo, s.sstNo ? 'Sudah isi' : 'Kosongkan hanya jika tidak berdaftar SST'],
    ['Kadar SST', true, Number(s.taxRate) > 0 ? s.taxRate + '%' : '0% — betul hanya jika tidak berdaftar SST'],
    ['Jualan melebihi RM10,000', big.length === 0, big.length ? big.length + ' resit perlu e-invois individu, tidak boleh gabung' : 'Tiada — jualan biasa boleh e-invois gabungan bulanan'],
    ['Jejak audit juruwang', a.auditCount > 0, a.auditCount + ' rekod audit terkini dalam app'],
    ['Simpan rekod 7 tahun', true, 'Rekod dalam database kedai + sandaran — jangan padam sebelum 7 tahun']
  ];
  const missing = ready.filter(r => !r[1]);
  host.innerHTML =
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px">' +
    [['Jualan Kasar', rm(a.gross)], ['Diskaun', rm(a.discount)], ['SST Dikutip', rm(a.tax)], ['Caj Perkhidmatan', rm(a.service)],
     ['Jualan Bersih', rm(a.net)], ['Bilangan Resit', a.sales.length], ['Resit Batal', a.voided.length + ' (' + rm(a.voidTotal) + ')'],
     ['Untung Kasar', rm(a.profit)], ['Invois', a.invCount + ' (' + rm(a.invTotal) + ')']]
      .map(x => '<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:16px;padding:14px;text-align:center"><small style="color:var(--muted)">' + x[0] + '</small><div style="font-size:19px;font-weight:900;color:#075985">' + x[1] + '</div></div>').join('') + '</div>' +
    reportTable('📅 Tutup Hari (Z-Report) — Hari · Resit · SST · Jumlah', Object.keys(a.byDay).sort().map(d => [d, a.byDay[d].count + ' resit', rm(a.byDay[d].tax), rm(a.byDay[d].total)])) +
    reportTable('💳 Kaedah Bayaran', Object.keys(a.byMethod).map(m => [m, rm(a.byMethod[m])])) +
    reportTable('👤 Juruwang — Resit · Diskaun · Jumlah', Object.keys(a.byCashier).map(c => [c, a.byCashier[c].count + ' resit', rm(a.byCashier[c].discount), rm(a.byCashier[c].total)])) +
    reportTable('✅ Kesediaan Audit LHDN', ready.map(r => [(r[1] ? '✅ ' : '⚠️ ') + r[0], r[2]])) +
    auditInfoForm(s, missing) + '<p style="color:var(--muted);font-size:12px;margin-top:12px">Laporan ini dikira automatik dari rekod jualan ' + a.from + ' hingga ' + a.to + '. Fail e-invois MyInvois dijana dari menu Invois & LO; penghantaran ke portal LHDN dibuat oleh tokey.</p>';
  const saveBtn = document.getElementById('auditSaveInfoBtn');
  if (saveBtn) saveBtn.addEventListener('click', () => {
    const g = id => document.getElementById(id).value.trim();
    Object.assign(state.settings, { tinNo: g('audTin'), regNo: g('audReg'), msicCode: g('audMsic'), sstNo: g('audSst'), shopAddress: g('audAddr'), shopPhone: g('audPhone'), shopEmail: g('audEmail') });
    saveLocalState();
    queuePost({ action: 'saveSettings', settings: { tinNo: state.settings.tinNo, regNo: state.settings.regNo, msicCode: state.settings.msicCode, sstNo: state.settings.sstNo, shopAddress: state.settings.shopAddress, shopPhone: state.settings.shopPhone, shopEmail: state.settings.shopEmail } }, 'settings-audit');
    showToast('Maklumat LHDN disimpan.'); renderAudit();
  });
  if (typeof auditLog === 'function') auditLog('LAPORAN_AUDIT', a.from + ' hingga ' + a.to, a.net);
}
function exportAuditCsv() {
  const a = buildAudit();
  const lines = [['LAPORAN AUDIT', a.from + ' hingga ' + a.to], [],
    ['Jualan Kasar', a.gross.toFixed(2)], ['Diskaun', a.discount.toFixed(2)], ['SST Dikutip', a.tax.toFixed(2)],
    ['Caj Perkhidmatan', a.service.toFixed(2)], ['Jualan Bersih', a.net.toFixed(2)], ['Bilangan Resit', a.sales.length],
    ['Resit Batal', a.voided.length, a.voidTotal.toFixed(2)], ['Untung Kasar', a.profit.toFixed(2)], [],
    ['HARI', 'RESIT', 'SST RM', 'JUMLAH RM'], ...Object.keys(a.byDay).sort().map(d => [d, a.byDay[d].count, a.byDay[d].tax.toFixed(2), a.byDay[d].total.toFixed(2)]), [],
    ['KAEDAH BAYARAN', 'RM'], ...Object.keys(a.byMethod).map(m => [m, a.byMethod[m].toFixed(2)]), [],
    ['JURUWANG', 'RESIT', 'DISKAUN RM', 'JUMLAH RM'], ...Object.keys(a.byCashier).map(c => [c, a.byCashier[c].count, a.byCashier[c].discount.toFixed(2), a.byCashier[c].total.toFixed(2)])];
  const csv = '﻿' + lines.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
  const el = document.createElement('a');
  el.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  el.download = 'Laporan-Audit-' + a.from + '-' + a.to + '.csv'; el.click();
}
(function () {
  const run = document.getElementById('auditRunBtn'); if (run) run.addEventListener('click', renderAudit);
  const csv = document.getElementById('auditCsvBtn'); if (csv) csv.addEventListener('click', exportAuditCsv);
  const pdf = document.getElementById('auditPdfBtn'); if (pdf) pdf.addEventListener('click', () => { renderAudit(); window.print(); });
  document.querySelectorAll('[data-nav="audit"]').forEach(b => b.addEventListener('click', () => setTimeout(renderAudit, 60)));
})();

function auditInfoForm(s, missing) {
  const f = (id, label, val, ph) => '<label style="flex:1;min-width:200px">' + label + '<input id="' + id + '" class="form-control" value="' + escHtml(val || '') + '" placeholder="' + ph + '" style="margin-top:5px"></label>';
  return '<h4 style="margin:20px 0 6px">📝 Maklumat Wajib LHDN — ' + (missing.length ? '⚠️ ' + missing.length + ' belum lengkap, sila isi' : '✅ Lengkap') + '</h4>' +
    '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
    f('audTin', 'No. TIN kedai', s.tinNo, 'cth C1234567890') + f('audReg', 'No. SSM (BRN)', s.regNo, '12 digit') +
    f('audMsic', 'Kod MSIC', s.msicCode, 'cth 56101') + f('audSst', 'No. SST (jika ada)', s.sstNo, 'Kosong jika tiada') +
    f('audAddr', 'Alamat perniagaan', s.shopAddress, 'Alamat berdaftar') + f('audPhone', 'No. telefon', s.shopPhone, 'cth 0123456789') +
    f('audEmail', 'Emel perniagaan', s.shopEmail, 'cth kedai@email.com') +
    '</div><button class="btn btn-primary" id="auditSaveInfoBtn" style="margin-top:12px">💾 Simpan Maklumat LHDN</button>' +
    '<script>document.getElementById("auditSaveInfoBtn").addEventListener("click",function(){' +
    'var g=function(id){return document.getElementById(id).value.trim();};' +
    'Object.assign(state.settings,{tinNo:g("audTin"),regNo:g("audReg"),msicCode:g("audMsic"),sstNo:g("audSst"),shopAddress:g("audAddr"),shopPhone:g("audPhone"),shopEmail:g("audEmail")});' +
    'saveLocalState();queuePost({action:"saveSettings",settings:{tinNo:state.settings.tinNo,regNo:state.settings.regNo,msicCode:state.settings.msicCode,sstNo:state.settings.sstNo,shopAddress:state.settings.shopAddress,shopPhone:state.settings.shopPhone,shopEmail:state.settings.shopEmail}},"settings-audit");' +
    'showToast("Maklumat LHDN disimpan.");renderAudit();});<\/script>';
}

// v7.2 — AUDIT LHDN PUSAT: format siap isi + auto POS + lampiran + PDF QR
const AUDIT_SECTIONS = [
  { key:'perniagaan', title:'1. Maklumat Perniagaan & TIN', desc:'Identiti perniagaan untuk e-invois dan audit', fields:[
    ['shopName','Nama perniagaan berdaftar'],['regNo','No. SSM (BRN)'],['tinNo','No. TIN LHDN'],['msicCode','Kod MSIC'],
    ['shopAddress','Alamat perniagaan'],['shopPhone','No. telefon'],['shopEmail','Emel perniagaan'],['sstNo','No. SST (jika berdaftar)']] },
  { key:'jualan', title:'2. Rekod Jualan & Resit', desc:'Auto kira dari jualan POS — semak sahaja', auto:true, fields:[['einvoiceConsolidated','E-invois gabungan bulanan dihantar? (Sudah/Belum)']] },
  { key:'pembekal', title:'3. Invois Pembekal & Belian Stok', desc:'Belian untuk sokong kos dan stok', fields:[
    ['purchaseTotal','Jumlah belian tempoh ini (RM)'],['purchaseCount','Bilangan invois pembekal'],['mainSupplier','Pembekal utama'],['supplierPayMethod','Kaedah bayaran pembekal']] },
  { key:'bank', title:'4. Penyata Bank', desc:'Padanan jualan dengan duit masuk bank', fields:[
    ['bankName','Nama bank'],['bankAccount','No. akaun perniagaan'],['bankMonth','Bulan penyata'],['bankInTotal','Jumlah duit masuk (RM)']] },
  { key:'sst', title:'5. SST & Cukai', desc:'Pendaftaran, penyata dan bayaran cukai', fields:[
    ['sstRegistered','Berdaftar SST? (Ya/Tidak)'],['sstRate','Kadar SST (%)'],['sstPeriod','Tempoh penyata SST-02'],['sstSubmitDate','Tarikh hantar penyata'],['sstPaid','Jumlah SST dibayar (RM)'],['taxYear','Tahun taksiran LHDN']] },
  { key:'lain', title:'6. Dokumen Lain', desc:'Lesen, perjanjian sewa, gaji pekerja dan lain-lain', fields:[['otherNotes','Nota dokumen lain']] }
];
let AUDIT_FILES = null;
function auditInfo() { state.settings = state.settings || {}; state.settings.auditInfo = state.settings.auditInfo || {}; return state.settings.auditInfo; }
function auditFieldVal(k) { const s = state.settings || {}; return (s[k] !== undefined && s[k] !== '') ? s[k] : (auditInfo()[k] || ''); }
async function loadAuditFiles(force) {
  if (AUDIT_FILES && !force) return AUDIT_FILES;
  try { const r = await apiPost({ action:'listAuditFiles' }); AUDIT_FILES = (r && r.ok) ? r.files : []; }
  catch (_) { AUDIT_FILES = []; }
  return AUDIT_FILES;
}
function auditThumb(f) {
  const img = /\.(jpg|jpeg|png|gif|webp)$/i.test(f.name);
  const label = img ? '🖼️' : (/\.pdf$/i.test(f.name) ? 'PDF' : '📄');
  return '<div style="border:1px solid #bae6fd;border-radius:14px;overflow:hidden;min-width:128px;max-width:150px">' +
    '<div style="height:76px;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:900;color:#fff;background:linear-gradient(150deg,#38bdf8,#0369a1)">' + label + '</div>' +
    '<div style="padding:8px"><div style="font-weight:800;font-size:12px;word-break:break-all">' + escHtml(f.name.replace(/^[^_]+__/,'')) + '</div>' +
    '<div style="color:#64748b;font-size:11px">' + Math.max(1,Math.round((f.size||0)/1024)) + ' KB</div>' +
    '<div style="display:flex;gap:5px;margin-top:7px"><a href="' + f.url + '" target="_blank" style="flex:1;text-align:center;background:#f0f9ff;border-radius:8px;padding:6px;font-size:11px;font-weight:800">👁️ Buka</a>' +
    '<button data-audit-del="' + f.id + '" style="flex:1;background:#fef2f2;border:0;border-radius:8px;padding:6px;font-size:11px;font-weight:800;color:#b91c1c">🗑️ Padam</button></div></div></div>';
}
function renderAudit() {
  const box = document.getElementById('auditResult'); if (!box) return;
  const a = buildAudit(), rm = n => 'RM ' + Number(n||0).toFixed(2);
  const files = AUDIT_FILES || [];
  let h = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:14px 0">' +
    [['Jualan Kasar',rm(a.gross)],['Diskaun',rm(a.discount)],['SST Dikutip',rm(a.tax)],['Jualan Bersih',rm(a.net)],['Bilangan Resit',a.count],['Resit Batal',a.voidCount+' · '+rm(a.voidTotal)],['Untung Kasar',rm(a.profit)],['Invois',a.invoiceCount+' · '+rm(a.invoiceTotal)]]
    .map(x=>'<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:16px;padding:14px"><div style="color:#64748b;font-size:12px;font-weight:800">'+x[0]+'</div><div style="font-size:20px;font-weight:900">'+x[1]+'</div></div>').join('') + '</div>';
  h += '<p style="color:#64748b;font-size:13px">Semua perkara audit dikumpul di sini: format siap isi, maklumat auto dari POS, lampiran fail setiap bahagian. Tekan <b>Jana PDF Laporan Lengkap</b> bila mahu hantar ke LHDN/akauntan. Rekod disimpan 7 tahun.</p>';
  AUDIT_SECTIONS.forEach(sec => {
    const secFiles = files.filter(f => f.section === sec.key);
    const filled = sec.fields.filter(([k]) => String(auditFieldVal(k)).trim()).length;
    const complete = sec.auto || filled === sec.fields.length;
    h += '<div style="background:#fff;border:1px solid #bae6fd;border-radius:18px;padding:16px;margin-top:14px">' +
      '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><b style="font-size:16px">' + sec.title + '</b><div style="color:#64748b;font-size:13px">' + sec.desc + '</div></div>' +
      '<span style="height:fit-content;border-radius:99px;padding:6px 13px;font-weight:900;font-size:12px;background:' + (complete?'#dcfce7':'#fef3c7') + ';color:' + (complete?'#15803d':'#b45309') + '">' + (complete?'✅ Lengkap':'⚠️ '+filled+'/'+sec.fields.length+' diisi') + ' · ' + secFiles.length + ' fail</span></div>';
    if (sec.auto) {
      h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:12px">' +
        [['Tempoh',a.from+' – '+a.to],['Jualan kasar',rm(a.gross)],['SST dikutip',rm(a.tax)],['Jualan bersih',rm(a.net)],['Resit',a.count],['Resit batal',a.voidCount]]
        .map(x=>'<label style="font-size:12px;font-weight:800">'+x[0]+'<div style="background:#f0fdf4;border:1px solid #86efac;border-radius:12px;padding:11px;margin-top:5px;color:#15803d">'+x[1]+'</div></label>').join('') + '</div>';
    }
    h += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-top:12px">' +
      sec.fields.map(([k,label]) => '<label style="font-size:12px;font-weight:800">' + label + '<input data-audit-field="' + k + '" class="form-control" value="' + escHtml(auditFieldVal(k)) + '" style="margin-top:5px"></label>').join('') + '</div>';
    if (secFiles.length) h += '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">' + secFiles.map(auditThumb).join('') + '</div>';
    h += '<label style="display:block;margin-top:12px;border:2px dashed #0284c7;background:#f0f9ff;border-radius:14px;padding:13px;text-align:center;color:#075985;font-weight:800;cursor:pointer">⬆️ Upload Fail Lampiran<input type="file" multiple data-audit-upload="' + sec.key + '" style="display:none"></label></div>';
  });
  h += '<button class="btn btn-primary" id="auditSaveAllBtn" style="margin-top:16px">💾 Simpan Semua Maklumat Audit</button> ' +
       '<button class="btn btn-primary" id="auditPdfFullBtn" style="margin-top:16px;background:linear-gradient(135deg,#0284c7,#7c3aed)">📄 Jana PDF Laporan Lengkap</button>';
  box.innerHTML = h;
  box.querySelectorAll('[data-audit-upload]').forEach(inp => inp.addEventListener('change', async () => {
    for (const file of inp.files) {
      if (file.size > 15*1024*1024) { showToast('Fail ' + file.name + ' melebihi 15 MB, langkau.'); continue; }
      showToast('Upload ' + file.name + '…');
      const dataUrl = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
      const r = await apiPost({ action:'uploadAuditFile', section: inp.dataset.auditUpload, name: file.name, mime: file.type, dataUrl });
      if (!r || !r.ok) showToast('Upload gagal: ' + ((r && r.error) || 'tiada sambungan'));
    }
    await loadAuditFiles(true); renderAudit(); showToast('Lampiran audit dikemas kini.');
  }));
  box.querySelectorAll('[data-audit-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Padam lampiran ini?')) return;
    await apiPost({ action:'deleteAuditFile', fileId: b.dataset.auditDel });
    await loadAuditFiles(true); renderAudit();
  }));
  document.getElementById('auditSaveAllBtn').addEventListener('click', () => {
    const info = auditInfo();
    box.querySelectorAll('[data-audit-field]').forEach(i => { info[i.dataset.auditField] = i.value.trim(); });
    ['shopName','regNo','tinNo','msicCode','shopAddress','shopPhone','shopEmail','sstNo'].forEach(k => { if (info[k] !== undefined) state.settings[k] = info[k]; });
    saveLocalState();
    queuePost({ action:'saveSettings', settings:{ auditInfo: info, shopName:state.settings.shopName, regNo:state.settings.regNo, tinNo:state.settings.tinNo, msicCode:state.settings.msicCode, shopAddress:state.settings.shopAddress, shopPhone:state.settings.shopPhone, shopEmail:state.settings.shopEmail, sstNo:state.settings.sstNo } }, 'settings-audit');
    if (typeof logAudit === 'function') logAudit('LAPORAN_AUDIT', 'Maklumat audit disimpan');
    showToast('Semua maklumat audit disimpan.'); renderAudit();
  });
  document.getElementById('auditPdfFullBtn').addEventListener('click', printAuditPdf);
  if (!AUDIT_FILES) loadAuditFiles().then(renderAudit);
}
function printAuditPdf() {
  const a = buildAudit(), rm = n => 'RM ' + Number(n||0).toFixed(2), s = state.settings || {};
  const files = AUDIT_FILES || [];
  const secHtml = AUDIT_SECTIONS.map(sec => {
    let rows = '';
    if (sec.auto) rows += [['Tempoh',a.from+' – '+a.to],['Jualan kasar',rm(a.gross)],['Diskaun',rm(a.discount)],['SST dikutip',rm(a.tax)],['Caj perkhidmatan',rm(a.service)],['Jualan bersih',rm(a.net)],['Bilangan resit',a.count],['Resit batal',a.voidCount+' · '+rm(a.voidTotal)],['Untung kasar',rm(a.profit)],['Invois',a.invoiceCount+' · '+rm(a.invoiceTotal)]]
      .map(x=>'<tr><td>'+x[0]+'</td><td><b>'+x[1]+'</b></td></tr>').join('');
    rows += sec.fields.map(([k,label]) => '<tr><td>' + label + '</td><td><b>' + escHtml(auditFieldVal(k) || '—') + '</b></td></tr>').join('');
    return '<h2>' + sec.title + '</h2><table>' + rows + '</table>';
  }).join('');
  const dayRows = Object.keys(a.byDay||{}).sort().map(d=>'<tr><td>'+d+'</td><td>'+a.byDay[d].count+'</td><td>'+rm(a.byDay[d].tax)+'</td><td>'+rm(a.byDay[d].total)+'</td></tr>').join('');
  const qrCards = files.map(f => {
    const sec = AUDIT_SECTIONS.find(x=>x.key===f.section);
    return '<div class="qr"><img width="170" height="170" src="https://api.qrserver.com/v1/create-qr-code/?size=340x340&margin=8&data=' + encodeURIComponent(f.url) + '">' +
      '<div class="qn">' + escHtml(f.name.replace(/^[^_]+__/,'')) + '</div><div class="qs">' + (sec?sec.title:f.section) + '</div>' +
      '<div class="qd">' + Math.max(1,Math.round((f.size||0)/1024)) + ' KB</div><div class="scan">Imbas untuk buka fail</div></div>';
  }).join('');
  const w = window.open('', '_blank');
  w.document.write('<html><head><title>Laporan Audit LHDN</title><style>body{font-family:Arial;color:#0c2d48;margin:36px}h1{margin:0}h2{margin:26px 0 8px;color:#075985}table{width:100%;border-collapse:collapse}td,th{border:1px solid #bae6fd;padding:8px;text-align:left}.qrgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.qr{border:1.5px solid #bae6fd;border-radius:16px;padding:18px 10px;text-align:center;break-inside:avoid}.qn{font-weight:900;font-size:13px;word-break:break-all;margin-top:10px}.qs{color:#0369a1;font-weight:800;font-size:12px}.qd{color:#64748b;font-size:11px}.scan{background:#f0f9ff;color:#075985;border-radius:99px;padding:5px;font-size:11px;font-weight:800;margin-top:8px}@media print{body{margin:14mm}}</style></head><body>' +
    '<h1>Laporan Audit LHDN</h1><p><b>' + escHtml(s.shopName || CURRENT_SHOP_ID) + '</b> · Tempoh ' + a.from + ' – ' + a.to + ' · Dijana ' + new Date().toLocaleString('ms-MY') + '</p>' +
    secHtml + '<h2>Pecahan Jualan Ikut Hari (Z-Report)</h2><table><tr><th>Tarikh</th><th>Resit</th><th>SST</th><th>Jumlah</th></tr>' + dayRows + '</table>' +
    '<h2>Lampiran Audit (' + files.length + ' fail)</h2>' + (files.length ? '<div class="qrgrid">' + qrCards + '</div>' : '<p>Tiada lampiran.</p>') +
    '<p style="color:#64748b;font-size:12px;margin-top:24px">Setiap QR membuka fail asal lampiran. Rekod perniagaan disimpan 7 tahun.</p>' +
    '<script>window.onload=function(){setTimeout(function(){window.print()},600)}<\/script></body></html>');
  w.document.close();
}

// v7.2.1 — kunci link pengguna serta-merta (CSS), Audit tokey sahaja
(function(){ if (typeof IS_USER_LINK==='undefined' || !IS_USER_LINK) return;
  const st=document.createElement('style');
  st.textContent='body:not(.master-unlocked) [data-nav="purchase"],body:not(.master-unlocked) [data-nav="invoice"],body:not(.master-unlocked) [data-nav="report"],body:not(.master-unlocked) [data-nav="audit"],body:not(.master-unlocked) [data-nav="owner"],body:not(.master-unlocked) [data-nav="master"],body:not(.master-unlocked) [data-nav="theme"]{display:none!important}';
  document.head.appendChild(st);
  setInterval(()=>{ document.body.classList.toggle('master-unlocked', typeof isMasterUnlocked!=='undefined' && !!isMasterUnlocked); },500);
})();

// v7.3 — DESIGN B GELAP NEON KESELURUHAN APP (pilihan Naim)
(function(){
  const st=document.createElement('style'); st.id='designBNeon';
  st.textContent = `
  body{background:radial-gradient(900px 500px at 15% -5%,#1e3a8a 0,transparent 60%),radial-gradient(800px 500px at 95% 10%,#4c1d95 0,transparent 55%),#020617!important;color:#e2e8f0!important}
  .panel,.card-box,.modal-card,.admin-grid>div,.layout-grid>div{background:rgba(15,23,42,.88)!important;border:1px solid rgba(56,189,248,.35)!important;border-radius:20px!important;box-shadow:0 0 26px -10px rgba(56,189,248,.55)!important;color:#e2e8f0!important}
  h1,h2,h3,h4,b,strong,label{color:#f1f5f9!important}
  p,small,.legend{color:#94a3b8!important}
  .form-control,input,select,textarea{background:rgba(2,6,23,.85)!important;border:1px solid rgba(56,189,248,.4)!important;color:#f1f5f9!important;border-radius:13px!important}
  input::placeholder,textarea::placeholder{color:#64748b!important}
  .btn-primary{background:linear-gradient(135deg,#0284c7,#7c3aed)!important;border:0!important;color:#fff!important;border-radius:14px!important;box-shadow:0 10px 24px -12px rgba(124,58,237,.8)!important}
  .btn-success{background:linear-gradient(135deg,#059669,#0ea5e9)!important;border:0!important;color:#fff!important;border-radius:14px!important}
  .btn-outline{background:rgba(15,23,42,.8)!important;border:1px solid rgba(56,189,248,.45)!important;color:#7dd3fc!important;border-radius:14px!important}
  .nav-tabs{background:rgba(2,6,23,.94)!important;border:1px solid rgba(56,189,248,.4)!important;backdrop-filter:blur(10px)}
  .nav-btn{color:#cbd5e1!important}.nav-btn.active{background:linear-gradient(135deg,#0284c7,#7c3aed)!important;color:#fff!important}
  .product-grid>*,.kds-grid>*,.purchase-grid>*,.invoice-list>*{background:rgba(15,23,42,.88)!important;border:1px solid rgba(56,189,248,.3)!important;border-radius:18px!important;color:#e2e8f0!important}
  table{color:#e2e8f0!important}th{background:rgba(2,132,199,.25)!important;color:#bae6fd!important}td{border-color:rgba(56,189,248,.2)!important}
  .cart-summary,.inv-total-box,.lo-box{background:rgba(2,6,23,.9)!important;border:1px solid rgba(56,189,248,.35)!important;color:#e2e8f0!important}
  .pay-method-btn{background:rgba(15,23,42,.9)!important;border:1px solid rgba(56,189,248,.4)!important;color:#e2e8f0!important}
  .pay-method-btn.active{background:linear-gradient(135deg,#0284c7,#7c3aed)!important;color:#fff!important}
  header,.topbar,.brand{background:rgba(2,6,23,.85)!important;color:#f1f5f9!important}
  @media print{body{background:#fff!important;color:#000!important}.panel,.card-box{box-shadow:none!important}}
  `;
  document.head.appendChild(st);
})();
// v7.3.1 — jalur carian/kategori/troli turut gelap neon
(function(){const st=document.createElement('style');st.textContent=`
.cat-bar,.search-box,.cart-context-bar,.panel-header,.tables-header,.cart-list,.cart-actions{background:rgba(15,23,42,.9)!important;border:1px solid rgba(56,189,248,.35)!important;color:#e2e8f0!important;border-radius:16px!important}
.cat-bar button,.cat-bar .chip{background:rgba(2,6,23,.85)!important;color:#bae6fd!important;border:1px solid rgba(56,189,248,.4)!important}
.cat-bar button.active{background:linear-gradient(135deg,#0284c7,#7c3aed)!important;color:#fff!important}
`;document.head.appendChild(st);})();
// v7.3.2 — kekalkan gelap neon lawan tema lama yang timpa kemudian
(function(){
  function apply(){
    let st=document.getElementById('designBNeonForce');
    if(!st){st=document.createElement('style');st.id='designBNeonForce';document.head.appendChild(st);}
    st.textContent=`body .cat-bar,body .search-box,body .cart-context-bar,body .panel-header,body .tables-header,body .cart-list,body .cart-actions,body .cart-header,body .topbar{background:rgba(15,23,42,.92)!important;border-color:rgba(56,189,248,.4)!important;color:#e2e8f0!important}
    body .cat-bar *,body .cart-context-bar *,body .panel-header *{color:#e2e8f0!important}
    body .cat-bar button{background:rgba(2,6,23,.9)!important;color:#bae6fd!important;border:1px solid rgba(56,189,248,.45)!important}
    body .cat-bar button.active{background:linear-gradient(135deg,#0284c7,#7c3aed)!important;color:#fff!important}`;
    document.head.appendChild(st);
  }
  apply(); setInterval(apply,1200);
})();

// v7.4 — gambar sebenar produk (upload) + ikon kekal pilihan
(function(){
  const iconInput=document.getElementById('prodIcon');
  if(iconInput && !document.getElementById('prodImageFile')){
    const wrap=document.createElement('div'); wrap.className='form-group';
    wrap.innerHTML='<label>Gambar sebenar produk (pilihan — kosong guna ikon)</label><input type="file" id="prodImageFile" accept="image/*" class="form-control"><img id="prodImagePreview" style="display:none;max-width:120px;border-radius:14px;margin-top:8px">';
    iconInput.closest('.form-group')?.after(wrap) || iconInput.after(wrap);
    document.getElementById('prodImageFile').addEventListener('change',e=>{
      const f=e.target.files[0]; if(!f)return;
      const img=new Image(); img.onload=()=>{
        const cv=document.createElement('canvas'); const sc=Math.min(1,480/img.width);
        cv.width=img.width*sc; cv.height=img.height*sc; cv.getContext('2d').drawImage(img,0,0,cv.width,cv.height);
        window._prodImageData=cv.toDataURL('image/jpeg',.82);
        const pv=document.getElementById('prodImagePreview'); pv.src=window._prodImageData; pv.style.display='block';
      }; img.src=URL.createObjectURL(f);
    });
  }
  const origRender=renderProducts;
  renderProducts=function(){
    origRender();
    document.querySelectorAll('#productGrid .product-card').forEach(card=>{
      const name=card.querySelector('.product-name')?.textContent;
      const p=(state.products||[]).find(x=>x.name===name);
      if(p && p.image){ const em=card.querySelector('.product-emoji'); if(em) em.innerHTML='<img src="'+p.image+'" style="width:64px;height:64px;object-fit:cover;border-radius:16px">'; }
    });
  };
  const saveBtn=document.getElementById('saveProductBtn');
  if(saveBtn) saveBtn.addEventListener('click',()=>{
    if(window._prodImageData){ const name=document.getElementById('prodName').value.trim();
      const p=(state.products||[]).find(x=>x.name===name);
      if(p){ p.image=window._prodImageData; saveLocalState(); queuePost({action:'saveProduct',product:structuredClone(p)},'product:'+p.id); renderProducts(); }
      window._prodImageData='';
    }
  },true);
})();

// v7.5 — Troli Design C dua lajur, butang BAYAR bawah sekali lebar penuh
(function(){const st=document.createElement('style');st.textContent=`
.cart-summary{display:grid!important;grid-template-columns:1.15fr .85fr;gap:8px 16px;align-items:start}
.cart-summary .sum-row{grid-column:1;display:flex;justify-content:space-between;gap:10px;padding:6px 0}
.cart-summary .sum-row.total{font-size:22px;font-weight:900;color:#38bdf8;border-top:1px dashed rgba(56,189,248,.5);padding-top:12px}
.cart-summary .cart-actions{grid-column:2;grid-row:1/span 5;display:grid;gap:10px}
.cart-summary #checkoutBtn{grid-column:1/-1;order:99;width:100%;font-size:17px!important;padding:16px!important;border-radius:16px!important}
@media(max-width:560px){.cart-summary{grid-template-columns:1fr}.cart-summary .cart-actions{grid-column:1;grid-row:auto;grid-template-columns:1fr 1fr}}
`;document.head.appendChild(st);
// alih checkout keluar cart-actions ke bawah summary
function movePay(){const s=document.querySelector('.cart-summary'),b=document.getElementById('checkoutBtn');if(s&&b&&b.parentElement!==s)s.appendChild(b);}
movePay();setInterval(movePay,1500);})();
// v7.5.1 — baiki limpahan troli
(function(){const st=document.createElement('style');st.textContent=`
.cart-summary{grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr)!important;overflow:hidden}
.cart-summary *{min-width:0!important;max-width:100%!important;box-sizing:border-box}
.cart-summary input{width:100%!important}
.cart-summary .btn{white-space:normal!important;word-break:break-word}
`;document.head.appendChild(st);})();
// v7.5.2 — baris promosi troli kemas 2 lajur, tiada limpahan
(function(){const st=document.createElement('style');st.textContent=`
#promoUseRow{display:grid!important;grid-template-columns:minmax(0,1fr) auto;gap:8px;width:100%}
#promoUseRow input{min-width:0!important;width:100%!important}
.cart-summary .sum-row{flex-wrap:wrap}
.owner-row{flex-wrap:wrap}
`;document.head.appendChild(st);
function fixPromo(){const r=document.getElementById('promoUseRow'),s=document.querySelector('.cart-summary');
 if(r&&s&&r.parentElement!==s){const total=s.querySelector('.sum-row.total');s.insertBefore(r,total);} }
fixPromo();setInterval(fixPromo,1200);})();

// v7.5.3 — troli susun menegak kemas, butang tidak sempit
(function(){const st=document.createElement('style');st.textContent=`
.cart-summary{display:block!important;overflow:hidden}
.cart-summary .sum-row{display:flex!important;justify-content:space-between;align-items:center;gap:12px;padding:7px 0;flex-wrap:nowrap}
.cart-summary .sum-row input{width:110px!important;flex:0 0 110px}
#promoUseRow{display:grid!important;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin:10px 0;width:100%}
#promoUseRow input{min-width:0!important;width:100%!important}
.cart-summary .cart-actions{display:grid!important;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}
.cart-summary .cart-actions .btn{white-space:normal!important;padding:14px 8px!important;border-radius:15px!important}
.cart-summary #checkoutBtn{display:block;width:100%;margin-top:10px}
`;document.head.appendChild(st);})();

// v7.5.4 — buang telefon pelanggan / Tebus Mata dari troli
(function(){const st=document.createElement('style');st.textContent='#loyaltyPhone,#loyaltyRedeemBtn{display:none!important}';document.head.appendChild(st);})();
