/**
 * =========================================================================
 * UNIVERSAL POS 3D PRO v4.8 (SAAS MULTI-KEDAI + BELIAN STOK + INVOIS/LO)
 * =========================================================================
 * Pangkalan Data Utama: Google Sheets
 *
 * CARA PASANG:
 * 1. Buka Google Sheets baru -> Extensions -> Apps Script.
 * 2. Padam kod asal dan tampal seluruh kod Code.gs ini.
 * 3. Klik Save, pilih fungsi 'setupDatabase' di bar atas, dan klik Run.
 * 4. Klik Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Salin Web App URL dan tampal tepat pada BARIS KE-5 dalam fail index.html.
 * =========================================================================
 */

const MASTER_PASS = '101010';


const DB_SCHEMAS = {
  'Shops': [
    'shopId', 'shopName', 'shopType', 'ownerName', 'phone', 'address',
    'status', 'expiryDate', 'ownerPassword', 'paperSize', 'taxRate',
    'serviceRate', 'tableCount', 'receiptFooter', 'qrImage', 'isSetupDone', 'createdAt',
    'regNo', 'shopEmail', 'bankName', 'bankAccount', 'bankHolder',
    'invoicePrefix', 'paymentTermsDays', 'signatoryName', 'signatoryTitle', 'navHidden', 'folderId', 'spreadsheetId', 'staffJson', 'duitnowPayload', 'tinNo', 'msicCode', 'shopToken', 'suppliersJson', 'promosJson', 'loyaltyJson', 'sstNo', 'auditJson'
  ],
  'Products': [
    'shopId', 'id', 'barcode', 'name', 'category', 'costPrice', 'price', 'stock', 'minStock', 'icon', 'image'
  ],
  'Purchases': [
    'shopId', 'purchaseNo', 'date', 'supplierName', 'refNo', 'paymentMethod', 'totalCost', 'notes', 'itemsJson'
  ],
  'Tables': [
    'shopId', 'tableName', 'status', 'itemsJson', 'updatedAt'
  ],
  'KDS': [
    'shopId', 'orderId', 'tableName', 'itemsJson', 'time', 'status'
  ],
  'Sales': [
    'shopId', 'receiptNo', 'date', 'orderType', 'paymentMethod',
    'subtotal', 'discount', 'tax', 'service', 'total', 'totalCost',
    'profit', 'cashReceived', 'change', 'itemsJson',
    'paymentRef', 'proofAmount', 'proofUrl', 'proofMethod'
  ],
  'Invoices': [
    'shopId', 'invoiceId', 'docType', 'docNo', 'docDate', 'dueDate', 'status',
    'customerId', 'customerName', 'customerAddress', 'customerPhone', 'customerEmail',
    'contactPerson', 'loNo', 'loDate', 'referenceNo', 'itemsJson',
    'subtotal', 'discount', 'taxRate', 'taxAmount', 'deliveryCharge', 'total',
    'amountPaid', 'paymentMethod', 'paymentDate', 'paymentRef',
    'notes', 'terms', 'stockDeducted', 'createdAt', 'updatedAt'
  ],
  'Customers': [
    'shopId', 'customerId', 'name', 'address', 'phone', 'email',
    'contactPerson', 'notes', 'createdAt', 'updatedAt'
  ],
  'AuditLog': [
    'shopId', 'id', 'ts', 'cashier', 'action', 'detail', 'amount'
  ],
  'SyncLog': [
    'opId', 'shopId', 'action', 'ts'
  ]
};

function ensureSheetSchema(sh, headers) {
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
  } else {
    const current = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0]
      .map(function(v) { return String(v || '').trim(); });
    headers.forEach(function(h, idx) {
      if (current[idx] !== h) sh.getRange(1, idx + 1).setValue(h);
    });
  }
  sh.getRange(1, 1, 1, headers.length)
    .setBackground('#0284c7')
    .setFontColor('#ffffff')
    .setFontWeight('bold');
  sh.setFrozenRows(1);
}

function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // Cipta folder bukti resit sekali gus supaya kebenaran Drive diluluskan
  // semasa setup dalam editor (tanpa ini simpan gambar bukti akan gagal senyap).
  try { getProofFolder(); } catch (e) {}

  const schemas = DB_SCHEMAS;

  Object.keys(schemas).forEach(function(sheetName) {
    let sh = ss.getSheetByName(sheetName);
    if (!sh) sh = ss.insertSheet(sheetName);
    ensureSheetSchema(sh, schemas[sheetName]);
  });

  // Setiap akaun pengguna: folder + database berasingan (migrasi sekali)
  sheetToObjects(getSheetSafe('Shops')).forEach(function(shop) {
    try { migrateShopToOwnFolder(shop); } catch (e) {}
  });

  // Cipta Kedai Demo lalai jika belum ada
  const shopSheet = ss.getSheetByName('Shops');
  if (shopSheet.getLastRow() === 1) {
    shopSheet.appendRow([
      'DEMO01', 'KEDAI UNIVERSAL DEMO PRO', 'UNIVERSAL', 'Pemilik Demo', '012-3456789',
      'No. 12, Jalan Utama, Selama, Perak', 'AKTIF', '2099-12-31',
      '888888', '80', 0, 0, 12, 'Terima kasih! Sila datang lagi.', '', true,
      new Date().toISOString(),
      '', '', '', '', '', 'INV', 30, '', 'Pengurus / Pemilik Perniagaan', '[]', '', ''
    ]);
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

let CURRENT_SHOP_SS = null;
let CURRENT_SHOP_ROW = null;
function registrySheet() { return getSheetSafe('Shops'); }
function findShopRow(shopId) {
  return sheetToObjects(SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Shops') || getSheetSafe('Shops'))
    .find(s => String(s.shopId || '').trim().toUpperCase() === String(shopId || '').trim().toUpperCase()) || null;
}
function setShopContext(shopId) {
  CURRENT_SHOP_ROW = findShopRow(shopId);
  CURRENT_SHOP_SS = null;
  if (CURRENT_SHOP_ROW && CURRENT_SHOP_ROW.spreadsheetId) {
    try { CURRENT_SHOP_SS = SpreadsheetApp.openById(String(CURRENT_SHOP_ROW.spreadsheetId)); } catch (_) { CURRENT_SHOP_SS = null; }
  }
  return CURRENT_SHOP_ROW;
}
function parentFolder() {
  const parents = DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId()).getParents();
  return parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
}
function createShopFolderDatabase(shopId, shopName, shopType) {
  const folder = parentFolder().createFolder(shopId + ' - ' + shopName);
  const ss = SpreadsheetApp.create('Database ' + shopId);
  DriveApp.getFileById(ss.getId()).moveTo(folder);
  Object.keys(DB_SCHEMAS).forEach(function(name) {
    if (name === 'Shops') return;
    let sh = ss.getSheetByName(name) || ss.insertSheet(name);
    ensureSheetSchema(sh, DB_SCHEMAS[name]);
  });
  const first = ss.getSheets()[0];
  if (first && !DB_SCHEMAS[first.getName()]) ss.deleteSheet(first);
  const prodSheet = ss.getSheetByName('Products');
  getStarterProductsByType(shopId, shopType).forEach(r => prodSheet.appendRow(r));
  folder.createFolder('Resit Bukti');
  return { folderId: folder.getId(), spreadsheetId: ss.getId() };
}
function migrateShopToOwnFolder(shop) {
  if (shop.spreadsheetId) return shop;
  const created = createShopFolderDatabase(shop.shopId, shop.shopName || shop.shopId, shop.shopType || 'UNIVERSAL');
  const target = SpreadsheetApp.openById(created.spreadsheetId);
  const master = SpreadsheetApp.getActiveSpreadsheet();
  ['Products','Purchases','Tables','KDS','Sales','Invoices','Customers','SyncLog'].forEach(function(name) {
    const src = master.getSheetByName(name); if (!src) return;
    const rows = sheetToObjects(src).filter(r => String(r.shopId || '').trim().toUpperCase() === String(shop.shopId).toUpperCase());
    if (!rows.length) return;
    const dst = target.getSheetByName(name);
    const headers = DB_SCHEMAS[name];
    // elak pendua produk contoh: kosongkan tab sasaran dahulu untuk Products
    if (name === 'Products' && dst.getLastRow() > 1) dst.getRange(2, 1, dst.getLastRow() - 1, headers.length).clearContent();
    const values = rows.map(r => headers.map(h => r[h] === undefined ? '' : r[h]));
    dst.getRange(dst.getLastRow() + 1, 1, values.length, headers.length).setValues(values);
  });
  const sh = getSheetSafe('Shops');
  sh.getRange(shop._row, 28).setValue(created.folderId);
  sh.getRange(shop._row, 29).setValue(created.spreadsheetId);
  shop.folderId = created.folderId; shop.spreadsheetId = created.spreadsheetId;
  return shop;
}

function getSheetSafe(name) {
  const ss = (name === 'Shops' || !CURRENT_SHOP_SS) ? SpreadsheetApp.getActiveSpreadsheet() : CURRENT_SHOP_SS;
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
  }
  if (DB_SCHEMAS[name]) ensureSheetSchema(sh, DB_SCHEMAS[name]);
  return sh;
}

function safeJsonParse(text, fallback) {
  try { return JSON.parse(text || ''); } catch (_) { return fallback; }
}
function dateOnlyText(v) {
  if (!v) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(v).slice(0, 10);
}

function sheetToObjects(sheet) {
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  const headers = data[0];
  const rows = [];
  for (let i = 1; i < data.length; i++) {
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = data[i][j];
    }
    obj._row = i + 1;
    rows.push(obj);
  }
  return rows;
}

function doGet(e) {
  try {
    const action = (e.parameter.action || 'ping').trim();
    const shopId = (e.parameter.shopId || 'DEMO01').trim().toUpperCase();

    if (action === 'ping') {
      return jsonResponse({ ok: true, message: 'Universal POS v3 API Aktif', time: new Date().toISOString() });
    }

    if (action === 'getVersion') {
      return jsonResponse({ ok: true, version: getShopVersion(shopId) });
    }

    if (action === 'getShopData') {
      setShopContext(shopId); return jsonResponse(handleGetShopData(shopId));
    }

    if (action === 'listBackups') {
      setShopContext(shopId);
      return jsonResponse(handleListBackups(shopId));
    }

    if (action === 'getBranchSummary') {
      const mp = (e.parameter.masterPass || '').trim();
      if (mp !== MASTER_PASS) return jsonResponse({ ok: false, error: 'Akses pemilik tidak sah.' });
      return jsonResponse(handleBranchSummary());
    }

    if (action === 'getAllShops') {
      const masterPass = (e.parameter.masterPass || '').trim();
      if (masterPass !== MASTER_PASS) {
        return jsonResponse({ ok: false, error: 'Akses Master Admin tidak sah.' });
      }
      const shops = sheetToObjects(getSheetSafe('Shops'));
      return jsonResponse({ ok: true, shops: shops.map(function(s){ var x=Object.assign({},s); delete x.ownerPassword; return x; }) });
    }

    return jsonResponse({ ok: false, error: 'Tindakan GET tidak dikenali: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.toString() });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const body = JSON.parse(e.postData.contents || '{}');
    const action = body.action || '';
    const shopId = (body.shopId || 'DEMO01').trim().toUpperCase();

    setShopContext(shopId);
    if (action !== 'registerShop' && action !== 'updateShopStatus' && action !== 'rotateToken' && action !== 'getAllShops') {
      const shopRow = findShopRow(shopId);
      const savedToken = shopRow ? String(shopRow.shopToken || '') : '';
      if (savedToken && String(body.token || '') !== savedToken) {
        return jsonResponse({ ok: false, error: 'Token kedai tidak sah. Minta link baharu dari pemilik.' });
      }
    }
    if (action === 'syncBatch') {
      return jsonResponse(handleSyncBatch(shopId, body));
    }
    const result = (() => {
    switch (action) {
      case 'registerShop':
        return handleRegisterShop(body);
      case 'createBackup':
        return handleCreateBackup(shopId);
      case 'enableDailyBackup':
        return handleEnableDailyBackup();
      case 'rotateToken':
        return handleRotateToken(body);
      case 'updateShopStatus':
        return handleUpdateShopStatus(body);
      case 'uploadAuditFile':
        return handleUploadAuditFile(shopId, body);
      case 'listAuditFiles':
        return handleListAuditFiles(shopId);
      case 'deleteAuditFile':
        return handleDeleteAuditFile(shopId, body.fileId);
      case 'saveSettings':
        return handleSaveSettings(shopId, body.settings || {});
      case 'saveProduct':
        return handleSaveProduct(shopId, body.product || {});
      case 'deleteProduct':
        return handleDeleteProduct(shopId, body.productId);
      case 'savePurchase':
        return handleSavePurchase(shopId, body.purchase, body.stockUpdates || []);
      case 'saveTableAndKds':
        return handleSaveTableAndKds(shopId, body);
      case 'completeKds':
        return handleCompleteKds(shopId, body.orderId, body.tableName);
      case 'clearTable':
        return handleClearTable(shopId, body.tableName);
      case 'saveSale':
        return handleSaveSale(shopId, body.receipt, body.stockUpdates || [], body.proofDataUrl || '');
      case 'voidSale':
        return handleVoidSale(shopId, body.receiptNo);
      case 'saveInvoice':
        return handleSaveInvoice(shopId, body.invoice || {}, body.customer || null, body.stockUpdates || []);
      case 'deleteInvoice':
        return handleDeleteInvoice(shopId, body.invoiceId, body.stockUpdates || []);
      case 'saveCustomer':
        return handleSaveCustomer(shopId, body.customer || {});
      case 'deleteCustomer':
        return handleDeleteCustomer(shopId, body.customerId);
      default:
        return { ok: false, error: 'Tindakan POST tidak dikenali: ' + action };
    }
    })();
    if (result && result.ok) bumpShopVersion(shopId);
    return jsonResponse(result);
  } catch (err) {
    return jsonResponse({ ok: false, error: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

function handleGetShopData(shopId) {
  const shops = sheetToObjects(getSheetSafe('Shops'));
  const shop = shops.find(s => String(s.shopId || '').trim().toUpperCase() === shopId);

  if (!shop) {
    return { ok: false, notFound: true, error: 'Kod Kedai "' + shopId + '" tidak ditemui dalam pangkalan data.' };
  }

  const today = new Date().toISOString().slice(0, 10);
  const exp = shop.expiryDate ? String(shop.expiryDate).slice(0, 10) : '2099-12-31';
  const isExpired = exp < today;
  if (shop.status !== 'AKTIF' || isExpired) {
    return {
      ok: false,
      suspended: true,
      shopName: shop.shopName,
      error: isExpired
        ? 'Tempoh langganan kedai ini telah tamat (' + exp + '). Sila hubungi Master Admin.'
        : 'Akaun kedai ini digantung sementara. Sila hubungi Master Admin.'
    };
  }

  const products = sheetToObjects(getSheetSafe('Products'))
    .filter(p => String(p.shopId || '').trim().toUpperCase() === shopId)
    .map(p => ({
      id: String(p.id),
      barcode: String(p.barcode || ''),
      name: String(p.name),
      category: String(p.category || 'Umum'),
      costPrice: Number(p.costPrice) || 0,
      price: Number(p.price) || 0,
      stock: Number(p.stock) || 0,
      minStock: Number(p.minStock) || 5,
      icon: String(p.icon || '📦'),
      image: String(p.image || '')
    }));

  const purchases = sheetToObjects(getSheetSafe('Purchases'))
    .filter(p => String(p.shopId || '').trim().toUpperCase() === shopId)
    .map(p => ({
      purchaseNo: String(p.purchaseNo),
      date: String(p.date),
      supplierName: String(p.supplierName || ''),
      refNo: String(p.refNo || ''),
      paymentMethod: String(p.paymentMethod || 'Tunai'),
      totalCost: Number(p.totalCost) || 0,
      notes: String(p.notes || ''),
      items: JSON.parse(p.itemsJson || '[]')
    }))
    .reverse().slice(0, 500);

  const tablesArr = sheetToObjects(getSheetSafe('Tables'))
    .filter(t => String(t.shopId || '').trim().toUpperCase() === shopId);
  const tables = {};
  tablesArr.forEach(t => {
    try {
      tables[t.tableName] = {
        status: t.status || 'occupied',
        items: JSON.parse(t.itemsJson || '[]'),
        updatedAt: t.updatedAt || ''
      };
    } catch (_) {}
  });

  const kdsOrders = sheetToObjects(getSheetSafe('KDS'))
    .filter(k => String(k.shopId || '').trim().toUpperCase() === shopId && k.status === 'pending')
    .map(k => ({
      id: String(k.orderId),
      table: String(k.tableName),
      items: JSON.parse(k.itemsJson || '[]'),
      time: String(k.time || ''),
      status: String(k.status)
    }))
    .reverse();

  const sales = sheetToObjects(getSheetSafe('Sales'))
    .filter(r => String(r.shopId || '').trim().toUpperCase() === shopId)
    .map(r => ({
      receiptNo: String(r.receiptNo),
      date: String(r.date),
      orderType: String(r.orderType),
      paymentMethod: String(r.paymentMethod),
      subtotal: Number(r.subtotal) || 0,
      discount: Number(r.discount) || 0,
      tax: Number(r.tax) || 0,
      service: Number(r.service) || 0,
      total: Number(r.total) || 0,
      totalCost: Number(r.totalCost) || 0,
      profit: Number(r.profit) || 0,
      cashReceived: Number(r.cashReceived) || 0,
      change: Number(r.change) || 0,
      items: JSON.parse(r.itemsJson || '[]'),
      paymentProof: r.paymentRef || r.proofUrl ? {
        refNo: String(r.paymentRef || ''), amount: Number(r.proofAmount) || 0,
        proofUrl: String(r.proofUrl || ''), method: String(r.proofMethod || '')
      } : null
    }))
    .reverse().slice(0, 1000);

  const invoices = sheetToObjects(getSheetSafe('Invoices'))
    .filter(x => String(x.shopId || '').trim().toUpperCase() === shopId)
    .map(x => ({
      invoiceId: String(x.invoiceId),
      docType: String(x.docType || 'INVOIS'),
      docNo: String(x.docNo || ''),
      docDate: dateOnlyText(x.docDate),
      dueDate: dateOnlyText(x.dueDate),
      status: String(x.status || 'Draf'),
      customerId: String(x.customerId || ''),
      customerName: String(x.customerName || ''),
      customerAddress: String(x.customerAddress || ''),
      customerPhone: String(x.customerPhone || ''),
      customerEmail: String(x.customerEmail || ''),
      contactPerson: String(x.contactPerson || ''),
      loNo: String(x.loNo || ''),
      loDate: dateOnlyText(x.loDate),
      referenceNo: String(x.referenceNo || ''),
      items: safeJsonParse(x.itemsJson, []),
      subtotal: Number(x.subtotal) || 0,
      discount: Number(x.discount) || 0,
      taxRate: Number(x.taxRate) || 0,
      taxAmount: Number(x.taxAmount) || 0,
      deliveryCharge: Number(x.deliveryCharge) || 0,
      total: Number(x.total) || 0,
      amountPaid: Number(x.amountPaid) || 0,
      paymentMethod: String(x.paymentMethod || ''),
      paymentDate: dateOnlyText(x.paymentDate),
      paymentRef: String(x.paymentRef || ''),
      notes: String(x.notes || ''),
      terms: String(x.terms || ''),
      stockDeducted: x.stockDeducted === true || String(x.stockDeducted).toUpperCase() === 'TRUE',
      createdAt: String(x.createdAt || ''),
      updatedAt: String(x.updatedAt || '')
    }))
    .reverse();

  const customers = sheetToObjects(getSheetSafe('Customers'))
    .filter(c => String(c.shopId || '').trim().toUpperCase() === shopId)
    .map(c => ({
      customerId: String(c.customerId),
      name: String(c.name || ''),
      address: String(c.address || ''),
      phone: String(c.phone || ''),
      email: String(c.email || ''),
      contactPerson: String(c.contactPerson || ''),
      notes: String(c.notes || ''),
      createdAt: String(c.createdAt || ''),
      updatedAt: String(c.updatedAt || '')
    }));

  return {
    ok: true,
    version: getShopVersion(shopId),
    settings: {
      shopId: shop.shopId,
      shopName: shop.shopName,
      shopType: shop.shopType || 'UNIVERSAL',
      ownerName: shop.ownerName || '',
      shopPhone: shop.phone || '',
      shopAddress: shop.address || '',
      status: shop.status,
      expiryDate: exp,
      ownerPassword: String(shop.ownerPassword || '888888'),
      paperSize: String(shop.paperSize || '80'),
      taxRate: Number(shop.taxRate) || 0,
      serviceRate: Number(shop.serviceRate) || 0,
      tableCount: Number(shop.tableCount) || 12,
      receiptFooter: shop.receiptFooter || 'Terima kasih! Sila datang lagi.',
      qrImage: shop.qrImage || '',
      regNo: shop.regNo || '',
      shopEmail: shop.shopEmail || '',
      bankName: shop.bankName || '',
      bankAccount: shop.bankAccount || '',
      bankHolder: shop.bankHolder || '',
      invoicePrefix: shop.invoicePrefix || 'INV',
      paymentTermsDays: shop.paymentTermsDays === '' || shop.paymentTermsDays === undefined ? 30 : Number(shop.paymentTermsDays) || 0,
      signatoryName: shop.signatoryName || '',
      signatoryTitle: shop.signatoryTitle || 'Pengurus / Pemilik Perniagaan',
      navHidden: safeJsonParse(shop.navHidden, []),
      staff: safeJsonParse(shop.staffJson, []),
      duitnowPayload: shop.duitnowPayload || '',
      tinNo: shop.tinNo || '',
      msicCode: shop.msicCode || '',
      sstNo: shop.sstNo || '',
      auditInfo: safeJsonParse(shop.auditJson, {}),
      suppliers: safeJsonParse(shop.suppliersJson, []),
      promos: safeJsonParse(shop.promosJson, []),
      loyalty: safeJsonParse(shop.loyaltyJson, {}),
      isSetupDone: shop.isSetupDone === true || String(shop.isSetupDone).toUpperCase() === 'TRUE'
    },
    products: products,
    purchases: purchases,
    tables: tables,
    kdsOrders: kdsOrders,
    sales: sales,
    invoices: invoices,
    customers: customers,
    auditLog: sheetToObjects(getSheetSafe('AuditLog'))
      .filter(x => String(x.shopId || '').trim().toUpperCase() === shopId)
      .slice(-200).reverse()
      .map(x => ({ id: x.id, ts: x.ts, cashier: x.cashier, action: x.action, detail: x.detail, amount: Number(x.amount) || 0 }))
  };
}

function getStarterProductsByType(shopId, shopType) {
  const ts = Date.now();
  if (shopType === 'FNB') {
    return [
      [shopId, 'P' + ts + '1', '888001', 'Nasi Lemak Ayam', 'Makanan', 4.50, 9.50, 50, 10, '🍛'],
      [shopId, 'P' + ts + '2', '888002', 'Mee Goreng Mamak', 'Makanan', 3.50, 7.50, 50, 10, '🍜'],
      [shopId, 'P' + ts + '3', '888003', 'Teh Tarik Kaw', 'Minuman', 1.00, 3.00, 100, 15, '☕']
    ];
  }
  if (shopType === 'RUNCIT') {
    return [
      [shopId, 'P' + ts + '1', '955001', 'Air Mineral 500ml', 'Minuman', 0.80, 1.50, 120, 20, '💧'],
      [shopId, 'P' + ts + '2', '955002', 'Beras Super 5kg', 'Barangan Dapur', 16.50, 21.00, 30, 5, '🌾'],
      [shopId, 'P' + ts + '3', '955003', 'Minyak Masak 1kg', 'Barangan Dapur', 5.80, 6.90, 40, 10, '🧴']
    ];
  }
  if (shopType === 'BUTIK') {
    return [
      [shopId, 'P' + ts + '1', '777001', 'Baju T-Shirt Cotton (M)', 'Pakaian', 15.00, 35.00, 25, 5, '👕'],
      [shopId, 'P' + ts + '2', '777002', 'Tudung Bawal Premium', 'Aksesori', 12.00, 29.00, 40, 5, '🧣'],
      [shopId, 'P' + ts + '3', '777003', 'Beg Tangan Kasual', 'Beg', 35.00, 79.00, 15, 3, '👜']
    ];
  }
  if (shopType === 'BENGKEL') {
    return [
      [shopId, 'P' + ts + '1', '666001', 'Minyak Enjin 4T 1L', 'Alat Ganti', 22.00, 38.00, 30, 5, '🛢️'],
      [shopId, 'P' + ts + '2', '666002', 'Servis Tukar Minyak Hitam', 'Upah Servis', 0.00, 15.00, 999, 1, '🔧'],
      [shopId, 'P' + ts + '3', '666003', 'Palam Pencucuh (Spark Plug)', 'Alat Ganti', 8.00, 18.00, 40, 5, '⚡']
    ];
  }
  return [
    [shopId, 'P' + ts + '1', '888001', 'Produk Contoh A', 'Umum', 5.00, 10.00, 50, 5, '📦'],
    [shopId, 'P' + ts + '2', '888002', 'Nasi Lemak Istimewa', 'Makanan', 4.50, 9.00, 40, 5, '🍛'],
    [shopId, 'P' + ts + '3', '955001', 'Air Mineral 500ml', 'Minuman', 0.80, 1.50, 100, 15, '💧']
  ];
}

function handleRegisterShop(body) {
  if (String(body.masterPass || '') !== MASTER_PASS) {
    return { ok: false, error: 'Kata laluan Master Admin tidak sah.' };
  }
  const sh = getSheetSafe('Shops');
  const shops = sheetToObjects(sh);
  const newId = String(body.newShopId || ('KEDAI' + Date.now().toString().slice(-4)))
    .trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');

  if (shops.some(s => String(s.shopId || '').trim().toUpperCase() === newId)) {
    return { ok: false, error: 'Kod Kedai "' + newId + '" sudah wujud. Sila guna kod lain.' };
  }

  const shopType = String(body.shopType || 'UNIVERSAL').toUpperCase();
  const ownerPassword = String(body.ownerPassword || Math.floor(100000 + Math.random() * 900000));

  sh.appendRow([
    newId,
    body.shopName || 'KEDAI BARU',
    shopType,
    body.ownerName || '',
    body.phone || '',
    body.address || 'Malaysia',
    'AKTIF',
    body.expiryDate || '2027-12-31',
    ownerPassword,
    '80', 0, 0, 12,
    'Terima kasih! Sila datang lagi.',
    '',
    false,
    new Date().toISOString(),
    '', '', '', '', '', 'INV', 30, '', 'Pengurus / Pemilik Perniagaan', '[]', '', ''
  ]);

  const created = createShopFolderDatabase(newId, body.shopName || 'KEDAI BARU', shopType);
  const row = sh.getLastRow();
  sh.getRange(row, 28).setValue(created.folderId);
  sh.getRange(row, 29).setValue(created.spreadsheetId);

  return { ok: true, shopId: newId, ownerPassword: ownerPassword };
}

function handleUpdateShopStatus(body) {
  if (String(body.masterPass || '') !== MASTER_PASS) {
    return { ok: false, error: 'Kata laluan Master Admin tidak sah.' };
  }
  const sh = getSheetSafe('Shops');
  const shops = sheetToObjects(sh);
  const target = shops.find(s => String(s.shopId || '').trim().toUpperCase() === String(body.targetShopId || '').trim().toUpperCase());
  if (!target) return { ok: false, error: 'Kedai tidak ditemui.' };

  if (body.status) sh.getRange(target._row, 7).setValue(body.status);
  if (body.expiryDate) sh.getRange(target._row, 8).setValue(body.expiryDate);
  if (body.ownerPassword) sh.getRange(target._row, 9).setValue(body.ownerPassword);
  return { ok: true };
}

function handleSaveSettings(shopId, s) {
  const sh = getSheetSafe('Shops');
  const shops = sheetToObjects(sh);
  const target = shops.find(x => String(x.shopId || '').trim().toUpperCase() === shopId);
  if (!target) return { ok: false, error: 'Kedai tidak ditemui.' };

  const row = target._row;
  if (s.shopName !== undefined) sh.getRange(row, 2).setValue(s.shopName);
  if (s.shopType !== undefined) sh.getRange(row, 3).setValue(s.shopType);
  if (s.ownerName !== undefined) sh.getRange(row, 4).setValue(s.ownerName);
  if (s.shopPhone !== undefined) sh.getRange(row, 5).setValue(s.shopPhone);
  if (s.shopAddress !== undefined) sh.getRange(row, 6).setValue(s.shopAddress);
  if (s.ownerPassword !== undefined) sh.getRange(row, 9).setValue(s.ownerPassword);
  if (s.paperSize !== undefined) sh.getRange(row, 10).setValue(s.paperSize);
  if (s.taxRate !== undefined) sh.getRange(row, 11).setValue(s.taxRate);
  if (s.serviceRate !== undefined) sh.getRange(row, 12).setValue(s.serviceRate);
  if (s.tableCount !== undefined) sh.getRange(row, 13).setValue(s.tableCount);
  if (s.receiptFooter !== undefined) sh.getRange(row, 14).setValue(s.receiptFooter);
  if (s.qrImage !== undefined) sh.getRange(row, 15).setValue(s.qrImage);
  if (s.isSetupDone !== undefined) sh.getRange(row, 16).setValue(s.isSetupDone);
  if (s.regNo !== undefined) sh.getRange(row, 18).setValue(s.regNo);
  if (s.shopEmail !== undefined) sh.getRange(row, 19).setValue(s.shopEmail);
  if (s.bankName !== undefined) sh.getRange(row, 20).setValue(s.bankName);
  if (s.bankAccount !== undefined) sh.getRange(row, 21).setValue(s.bankAccount);
  if (s.bankHolder !== undefined) sh.getRange(row, 22).setValue(s.bankHolder);
  if (s.invoicePrefix !== undefined) sh.getRange(row, 23).setValue(s.invoicePrefix);
  if (s.paymentTermsDays !== undefined) sh.getRange(row, 24).setValue(s.paymentTermsDays);
  if (s.signatoryName !== undefined) sh.getRange(row, 25).setValue(s.signatoryName);
  if (s.signatoryTitle !== undefined) sh.getRange(row, 26).setValue(s.signatoryTitle);
  if (s.navHidden !== undefined) sh.getRange(row, 27).setValue(JSON.stringify(Array.isArray(s.navHidden) ? s.navHidden : []));
  if (s.staff !== undefined) sh.getRange(row, 30).setValue(JSON.stringify(Array.isArray(s.staff) ? s.staff : []));
  if (s.duitnowPayload !== undefined) sh.getRange(row, 31).setValue(s.duitnowPayload);
  if (s.tinNo !== undefined) sh.getRange(row, 32).setValue(s.tinNo);
  if (s.msicCode !== undefined) sh.getRange(row, 33).setValue(s.msicCode);
  if (s.suppliers !== undefined) sh.getRange(row, 35).setValue(JSON.stringify(s.suppliers || []));
  if (s.promos !== undefined) sh.getRange(row, 36).setValue(JSON.stringify(s.promos || []));
  if (s.loyalty !== undefined) sh.getRange(row, 37).setValue(JSON.stringify(s.loyalty || {}));
  if (s.sstNo !== undefined) sh.getRange(row, 38).setValue(s.sstNo);
  if (s.auditInfo !== undefined) sh.getRange(row, 39).setValue(JSON.stringify(s.auditInfo || {}));

  return { ok: true };
}

function handleSaveProduct(shopId, p) {
  const sh = getSheetSafe('Products');
  const rows = sheetToObjects(sh);
  const existing = rows.find(x => String(x.shopId || '').trim().toUpperCase() === shopId && String(x.id) === String(p.id));
  const rowVals = [
    shopId, p.id, p.barcode || '', p.name, p.category || 'Umum',
    Number(p.costPrice) || 0, Number(p.price) || 0, Number(p.stock) || 0,
    Number(p.minStock) || 5, p.icon || '📦', p.image || ''
  ];
  if (existing) {
    sh.getRange(existing._row, 1, 1, rowVals.length).setValues([rowVals]);
  } else {
    sh.appendRow(rowVals);
  }
  return { ok: true };
}

function handleDeleteProduct(shopId, productId) {
  const sh = getSheetSafe('Products');
  const rows = sheetToObjects(sh);
  const target = rows.find(x => String(x.shopId || '').trim().toUpperCase() === shopId && String(x.id) === String(productId));
  if (target) sh.deleteRow(target._row);
  return { ok: true };
}

function handleSavePurchase(shopId, pur, stockUpdates) {
  const purSh = getSheetSafe('Purchases');
  if (pur && pur.purchaseNo && sheetToObjects(purSh).some(r =>
    String(r.shopId || '').trim().toUpperCase() === shopId && String(r.purchaseNo) === String(pur.purchaseNo))) {
    return { ok: true, duplicate: true };
  }
  purSh.appendRow([
    shopId, pur.purchaseNo, pur.date, pur.supplierName || 'Pembekal Umum',
    pur.refNo || '-', pur.paymentMethod || 'Tunai', Number(pur.totalCost) || 0,
    pur.notes || '', JSON.stringify(pur.items || [])
  ]);

  if (stockUpdates && stockUpdates.length) {
    const prodSh = getSheetSafe('Products');
    const prodRows = sheetToObjects(prodSh);
    stockUpdates.forEach(u => {
      const target = prodRows.find(p => String(p.shopId || '').trim().toUpperCase() === shopId && String(p.id) === String(u.id));
      if (target) {
        if (u.newCostPrice !== undefined) prodSh.getRange(target._row, 6).setValue(u.newCostPrice);
        prodSh.getRange(target._row, 8).setValue(
          u.delta !== undefined ? Math.max(0, (Number(target.stock) || 0) + Number(u.delta)) : u.newStock
        );
      }
    });
  }
  return { ok: true };
}

function handleSaveTableAndKds(shopId, body) {
  const tblSh = getSheetSafe('Tables');
  const tblRows = sheetToObjects(tblSh);
  const existing = tblRows.find(t => String(t.shopId || '').trim().toUpperCase() === shopId && String(t.tableName) === String(body.tableName));
  const tblVals = [shopId, body.tableName, 'occupied', JSON.stringify(body.items || []), body.time || ''];
  if (existing) tblSh.getRange(existing._row, 1, 1, tblVals.length).setValues([tblVals]);
  else tblSh.appendRow(tblVals);

  const kdsSh = getSheetSafe('KDS');
  if (body.kdsId && sheetToObjects(kdsSh).some(k =>
    String(k.shopId || '').trim().toUpperCase() === shopId && String(k.orderId) === String(body.kdsId))) {
    return { ok: true, duplicate: true };
  }
  kdsSh.appendRow([shopId, body.kdsId || ('KDS-' + Date.now().toString().slice(-5)), body.tableName, JSON.stringify(body.items || []), body.time || '', 'pending']);
  return { ok: true };
}

function handleCompleteKds(shopId, orderId, tableName) {
  const kdsSh = getSheetSafe('KDS');
  const kdsRows = sheetToObjects(kdsSh);
  const target = kdsRows.find(k => String(k.shopId || '').trim().toUpperCase() === shopId && String(k.orderId) === String(orderId));
  if (target) kdsSh.getRange(target._row, 6).setValue('done');

  if (tableName) {
    const tblSh = getSheetSafe('Tables');
    const tblRows = sheetToObjects(tblSh);
    const t = tblRows.find(x => String(x.shopId || '').trim().toUpperCase() === shopId && String(x.tableName) === String(tableName));
    if (t) tblSh.getRange(t._row, 3).setValue('billing');
  }
  return { ok: true };
}

function handleClearTable(shopId, tableName) {
  const tblSh = getSheetSafe('Tables');
  const tblRows = sheetToObjects(tblSh);
  const t = tblRows.find(x => String(x.shopId || '').trim().toUpperCase() === shopId && String(x.tableName) === String(tableName));
  if (t) tblSh.deleteRow(t._row);
  return { ok: true };
}

function getProofFolder() {
  const folders = DriveApp.getFoldersByName('POS-SYSTEM-PRO Resit Bukti');
  return folders.hasNext() ? folders.next() : DriveApp.createFolder('POS-SYSTEM-PRO Resit Bukti');
}

function saveProofImage(shopId, receiptNo, proofDataUrl) {
  if (!proofDataUrl || String(proofDataUrl).indexOf('base64,') < 0) return '';
  try {
    let folder = null;
    const shopRow = (CURRENT_SHOP_ROW && String(CURRENT_SHOP_ROW.shopId).toUpperCase() === String(shopId).toUpperCase())
      ? CURRENT_SHOP_ROW : findShopRow(shopId);
    if (shopRow && shopRow.folderId) {
      const shopFolder = DriveApp.getFolderById(String(shopRow.folderId));
      const subs = shopFolder.getFoldersByName('Resit Bukti');
      folder = subs.hasNext() ? subs.next() : shopFolder.createFolder('Resit Bukti');
    } else {
      folder = getProofFolder();
    }
    const base64 = String(proofDataUrl).split('base64,')[1];
    const blob = Utilities.newBlob(Utilities.base64Decode(base64), 'image/jpeg',
      shopId + '-' + String(receiptNo || 'resit').replace(/[^A-Za-z0-9-]/g, '') + '.jpg');
    return folder.createFile(blob).getUrl();
  } catch (_) { return ''; }
}
function saleRowValues(shopId, r, proofUrl) {
  const proof = r.paymentProof || {};
  return [
    shopId, r.receiptNo, r.date, r.orderType, r.paymentMethod,
    r.subtotal, r.discount, r.tax, r.service, r.total,
    r.totalCost || 0, r.profit || 0, r.cashReceived, r.change,
    JSON.stringify(r.items || []),
    proof.refNo || '', Number(proof.amount) || '', proofUrl || proof.proofUrl || '', proof.method || ''
  ];
}
function handleSaveSale(shopId, r, stockUpdates, proofDataUrl) {
  const salesSh = getSheetSafe('Sales');
  if (r && r.receiptNo && sheetToObjects(salesSh).some(x =>
    String(x.shopId || '').trim().toUpperCase() === shopId && String(x.receiptNo) === String(r.receiptNo))) {
    return { ok: true, duplicate: true };
  }
  salesSh.appendRow(saleRowValues(shopId, r, saveProofImage(shopId, r.receiptNo, proofDataUrl)));

  if (r.orderType && r.orderType !== 'Walk-In / Kaunter') {
    handleClearTable(shopId, r.orderType);
  }

  if (stockUpdates && stockUpdates.length) {
    const prodSh = getSheetSafe('Products');
    const prodRows = sheetToObjects(prodSh);
    stockUpdates.forEach(u => {
      const target = prodRows.find(p => String(p.shopId || '').trim().toUpperCase() === shopId && String(p.id) === String(u.id));
      if (target) prodSh.getRange(target._row, 8).setValue(
        u.delta !== undefined ? Math.max(0, (Number(target.stock) || 0) + Number(u.delta)) : u.newStock
      );
    });
  }
  return { ok: true };
}

function handleVoidSale(shopId, receiptNo) {
  const salesSh = getSheetSafe('Sales');
  const rows = sheetToObjects(salesSh);
  const target = rows.find(r => String(r.shopId || '').trim().toUpperCase() === shopId && String(r.receiptNo) === String(receiptNo));
  if (target) salesSh.deleteRow(target._row);
  return { ok: true };
}


function applyStockUpdates(shopId, stockUpdates) {
  if (!stockUpdates || !stockUpdates.length) return;
  const prodSh = getSheetSafe('Products');
  const prodRows = sheetToObjects(prodSh);
  stockUpdates.forEach(function(u) {
    const target = prodRows.find(function(p) {
      return String(p.shopId || '').trim().toUpperCase() === shopId && String(p.id) === String(u.id);
    });
    if (target) prodSh.getRange(target._row, 8).setValue(
      u.delta !== undefined ? Math.max(0, (Number(target.stock) || 0) + Number(u.delta)) : u.newStock
    );
  });
}

function handleSaveCustomer(shopId, c) {
  if (!c.customerId || !c.name) return { ok: false, error: 'Maklumat pelanggan tidak lengkap.' };
  const sh = getSheetSafe('Customers');
  const rows = sheetToObjects(sh);
  const existing = rows.find(function(x) {
    return String(x.shopId || '').trim().toUpperCase() === shopId && String(x.customerId) === String(c.customerId);
  });
  const vals = [
    shopId, c.customerId, c.name || '', c.address || '', c.phone || '', c.email || '',
    c.contactPerson || '', c.notes || '',
    c.createdAt || new Date().toISOString(), new Date().toISOString()
  ];
  if (existing) sh.getRange(existing._row, 1, 1, vals.length).setValues([vals]);
  else sh.appendRow(vals);
  return { ok: true };
}

function handleDeleteCustomer(shopId, customerId) {
  const sh = getSheetSafe('Customers');
  const rows = sheetToObjects(sh);
  const target = rows.find(function(x) {
    return String(x.shopId || '').trim().toUpperCase() === shopId && String(x.customerId) === String(customerId);
  });
  if (target) sh.deleteRow(target._row);
  return { ok: true };
}

function handleSaveInvoice(shopId, inv, customer, stockUpdates) {
  if (!inv.invoiceId || !inv.docNo || !inv.customerName) {
    return { ok: false, error: 'Maklumat invois tidak lengkap.' };
  }
  const sh = getSheetSafe('Invoices');
  const rows = sheetToObjects(sh);
  const duplicate = rows.find(function(x) {
    return String(x.shopId || '').trim().toUpperCase() === shopId
      && String(x.invoiceId) !== String(inv.invoiceId)
      && String(x.docNo || '').trim().toUpperCase() === String(inv.docNo).trim().toUpperCase();
  });
  if (duplicate) return { ok: false, error: 'Nombor dokumen ' + inv.docNo + ' sudah digunakan.' };

  if (customer && customer.customerId && customer.name) handleSaveCustomer(shopId, customer);

  const existing = rows.find(function(x) {
    return String(x.shopId || '').trim().toUpperCase() === shopId && String(x.invoiceId) === String(inv.invoiceId);
  });
  const vals = [
    shopId, inv.invoiceId, inv.docType || 'INVOIS', inv.docNo, inv.docDate || '', inv.dueDate || '',
    inv.status || 'Draf', inv.customerId || '', inv.customerName || '', inv.customerAddress || '',
    inv.customerPhone || '', inv.customerEmail || '', inv.contactPerson || '',
    inv.loNo || '', inv.loDate || '', inv.referenceNo || '',
    JSON.stringify(inv.items || []),
    Number(inv.subtotal) || 0, Number(inv.discount) || 0, Number(inv.taxRate) || 0,
    Number(inv.taxAmount) || 0, Number(inv.deliveryCharge) || 0, Number(inv.total) || 0,
    Number(inv.amountPaid) || 0, inv.paymentMethod || '', inv.paymentDate || '', inv.paymentRef || '',
    inv.notes || '', inv.terms || '', !!inv.stockDeducted,
    inv.createdAt || new Date().toISOString(), new Date().toISOString()
  ];
  if (existing) sh.getRange(existing._row, 1, 1, vals.length).setValues([vals]);
  else sh.appendRow(vals);

  applyStockUpdates(shopId, stockUpdates);
  return { ok: true, invoiceId: inv.invoiceId, docNo: inv.docNo };
}

function handleDeleteInvoice(shopId, invoiceId, stockUpdates) {
  const sh = getSheetSafe('Invoices');
  const rows = sheetToObjects(sh);
  const target = rows.find(function(x) {
    return String(x.shopId || '').trim().toUpperCase() === shopId && String(x.invoiceId) === String(invoiceId);
  });
  if (target) sh.deleteRow(target._row);
  applyStockUpdates(shopId, stockUpdates);
  return { ok: true };
}


// =========================================================================
// v4.4 — SYNC BERKUMPULAN untuk offline-first & ramai juruwang
// Satu permintaan bawa sehingga 50 operasi. Setiap operasi ada opId unik;
// operasi yang sudah diproses tidak diulang (idempotent), jadi retry
// selepas internet putus tidak menggandakan jualan atau stok.
// =========================================================================
function shopVersionKey(shopId) { return 'posver_' + shopId; }
function getShopVersion(shopId) {
  try {
    const v = CacheService.getScriptCache().get(shopVersionKey(shopId));
    return v === null ? 0 : Number(v) || 0;
  } catch (_) { return 0; }
}
function bumpShopVersion(shopId) {
  try {
    const next = getShopVersion(shopId) + 1;
    CacheService.getScriptCache().put(shopVersionKey(shopId), String(next), 21600);
    return next;
  } catch (_) { return 0; }
}

function applySyncOp(shopId, op) {
  switch (op.action) {
    case 'saveSettings': return handleSaveSettings(shopId, op.settings || {});
    case 'saveAudit': return handleSaveAudit(shopId, op.entry || {});
    case 'saveProduct': return handleSaveProduct(shopId, op.product || {});
    case 'deleteProduct': return handleDeleteProduct(shopId, op.productId);
    case 'savePurchase': return handleSavePurchase(shopId, op.purchase, op.stockUpdates || []);
    case 'saveTableAndKds': return handleSaveTableAndKds(shopId, op);
    case 'completeKds': return handleCompleteKds(shopId, op.orderId, op.tableName);
    case 'clearTable': return handleClearTable(shopId, op.tableName);
    case 'saveSale': return handleSaveSale(shopId, op.receipt, op.stockUpdates || [], op.proofDataUrl || '');
    case 'voidSale': return handleVoidSale(shopId, op.receiptNo);
    case 'saveInvoice': return handleSaveInvoice(shopId, op.invoice || {}, op.customer || null, op.stockUpdates || []);
    case 'deleteInvoice': return handleDeleteInvoice(shopId, op.invoiceId, op.stockUpdates || []);
    case 'saveCustomer': return handleSaveCustomer(shopId, op.customer || {});
    case 'deleteCustomer': return handleDeleteCustomer(shopId, op.customerId);
    default: return { ok: false, error: 'Operasi tidak dikenali: ' + op.action };
  }
}

function handleSyncBatch(shopId, body) {
  const ops = Array.isArray(body.ops) ? body.ops.slice(0, 50) : [];
  const logSh = getSheetSafe('SyncLog');
  const doneIds = new Set(
    sheetToObjects(logSh)
      .filter(r => String(r.shopId || '').trim().toUpperCase() === shopId)
      .map(r => String(r.opId))
  );
  const acked = [];
  const failed = [];
  const newLogRows = [];
  const nowIso = new Date().toISOString();

  // Laluan pantas jualan: tulis semua baris sekali gus + stok delta terkumpul.
  // Ini kunci kelancaran bila ramai juruwang upload serentak selepas offline.
  const saleOps = ops.filter(o => o.action === 'saveSale' && o.opId && !doneIds.has(String(o.opId)));
  const saleOpIds = new Set(saleOps.map(o => String(o.opId)));
  if (saleOps.length) {
    const salesSh = getSheetSafe('Sales');
    const existingReceipts = new Set(
      sheetToObjects(salesSh)
        .filter(r => String(r.shopId || '').trim().toUpperCase() === shopId)
        .map(r => String(r.receiptNo))
    );
    const rows = [];
    const stockAgg = {};
    saleOps.forEach(op => {
      const r = op.receipt || {};
      if (r.receiptNo && !existingReceipts.has(String(r.receiptNo))) {
        existingReceipts.add(String(r.receiptNo));
        rows.push(saleRowValues(shopId, r, saveProofImage(shopId, r.receiptNo, op.proofDataUrl)));
        (op.stockUpdates || []).forEach(u => {
          const key = String(u.id);
          stockAgg[key] = (stockAgg[key] || 0) + (Number(u.delta) || 0);
        });
        if (r.orderType && r.orderType !== 'Walk-In / Kaunter') handleClearTable(shopId, r.orderType);
      }
      acked.push(op.opId);
      newLogRows.push([op.opId, shopId, op.action, nowIso]);
    });
    if (rows.length) {
      salesSh.getRange(salesSh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    }
    const aggUpdates = Object.keys(stockAgg)
      .filter(id => stockAgg[id] !== 0)
      .map(id => ({ id: id, delta: stockAgg[id] }));
    if (aggUpdates.length) applyStockUpdates(shopId, aggUpdates);
  }

  ops.forEach(op => {
    if (!op.opId) return;
    if (saleOpIds.has(String(op.opId))) return;
    if (doneIds.has(String(op.opId))) { acked.push(op.opId); return; }
    try {
      const res = applySyncOp(shopId, op);
      if (res && res.ok === false) failed.push({ opId: op.opId, error: res.error || 'gagal' });
      // Ack juga operasi gagal kekal (cth no dokumen pendua) supaya
      // queue tidak tersangkut selamanya pada satu operasi rosak.
      acked.push(op.opId);
      newLogRows.push([op.opId, shopId, op.action, nowIso]);
    } catch (err) {
      failed.push({ opId: op.opId, error: String(err) });
      acked.push(op.opId);
      newLogRows.push([op.opId, shopId, op.action, nowIso]);
    }
  });

  if (newLogRows.length) {
    logSh.getRange(logSh.getLastRow() + 1, 1, newLogRows.length, 4).setValues(newLogRows);
  }
  const version = bumpShopVersion(shopId);
  return { ok: true, acked: acked, failed: failed, version: version };
}

function handleSaveAudit(shopId, e) {
  const sh = getSheetSafe('AuditLog');
  const rows = sheetToObjects(sh);
  if (rows.some(x => String(x.id) === String(e.id))) return { ok: true, duplicate: true };
  sh.appendRow([shopId, e.id || '', e.ts || new Date().toISOString(), e.cashier || '', e.action || '', e.detail || '', Number(e.amount) || 0]);
  return { ok: true };
}

function handleRotateToken(body) {
  if (String(body.masterPass || '') !== MASTER_PASS) return { ok: false, error: 'Kata laluan pemilik salah.' };
  const shopId = String(body.shopId || '').trim().toUpperCase();
  const sh = getSheetSafe('Shops');
  const shops = sheetToObjects(sh);
  const target = shops.find(x => String(x.shopId || '').trim().toUpperCase() === shopId);
  if (!target) return { ok: false, error: 'Kedai tidak ditemui.' };
  const token = Utilities.getUuid().replace(/-/g, '').slice(0, 24);
  sh.getRange(target._row, 34).setValue(token);
  return { ok: true, token: token };
}

function handleBranchSummary() {
  const shops = sheetToObjects(getSheetSafe('Shops'));
  const now = new Date();
  const todayKey = Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const monthKey = todayKey.slice(0, 7);
  const branches = shops.map(function (s) {
    const shopId = String(s.shopId || '').trim().toUpperCase();
    let todayTotal = 0, monthTotal = 0, monthCount = 0;
    try {
      setShopContext(shopId);
      const sales = sheetToObjects(getSheetSafe('Sales'));
      sales.forEach(function (r) {
        const d = String(r.date || '').slice(0, 10);
        const total = Number(r.total) || 0;
        if (d === todayKey) todayTotal += total;
        if (d.slice(0, 7) === monthKey) { monthTotal += total; monthCount++; }
      });
    } catch (err) {}
    return { shopId: shopId, shopName: s.shopName || shopId, status: s.status || '',
      todayTotal: Math.round(todayTotal * 100) / 100,
      monthTotal: Math.round(monthTotal * 100) / 100, monthCount: monthCount };
  });
  return { ok: true, branches: branches };
}

function backupFolder(shopId) {
  const shop = findShopRow(shopId);
  if (!shop || !shop.folderId) return null;
  const parent = DriveApp.getFolderById(String(shop.folderId));
  const it = parent.getFoldersByName('Sandaran');
  return it.hasNext() ? it.next() : parent.createFolder('Sandaran');
}
function handleCreateBackup(shopId) {
  const shop = findShopRow(shopId);
  if (!shop || !shop.spreadsheetId) return { ok: false, error: 'Database kedai belum wujud.' };
  const folder = backupFolder(shopId);
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd-HHmm');
  const name = 'Sandaran-' + shopId + '-' + stamp;
  const copy = DriveApp.getFileById(String(shop.spreadsheetId)).makeCopy(name, folder);
  // kekalkan 30 sandaran terkini sahaja
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (x, y) { return y.getDateCreated() - x.getDateCreated(); });
  files.slice(30).forEach(function (f) { f.setTrashed(true); });
  return { ok: true, name: name, url: copy.getUrl() };
}
function handleListBackups(shopId) {
  const folder = backupFolder(shopId);
  if (!folder) return { ok: true, backups: [] };
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (x, y) { return y.getDateCreated() - x.getDateCreated(); });
  return { ok: true, backups: files.slice(0, 30).map(function (f) {
    return { name: f.getName(), url: f.getUrl(),
      date: Utilities.formatDate(f.getDateCreated(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm') };
  }) };
}
function dailyBackupAllShops() {
  sheetToObjects(getSheetSafe('Shops')).forEach(function (s) {
    const id = String(s.shopId || '').trim().toUpperCase();
    if (id && s.spreadsheetId) { try { handleCreateBackup(id); } catch (err) {} }
  });
}
function handleEnableDailyBackup() {
  const exists = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'dailyBackupAllShops';
  });
  if (!exists) {
    ScriptApp.newTrigger('dailyBackupAllShops').timeBased().everyDays(1).atHour(2).create();
  }
  return { ok: true };
}

// v7.2 — Lampiran Audit LHDN dalam folder kedai sendiri
function auditFolder(shopId) {
  const shopRow = findShopRow(shopId);
  if (!shopRow || !shopRow.folderId) throw new Error('Folder kedai tidak ditemui.');
  const shopFolder = DriveApp.getFolderById(String(shopRow.folderId));
  const subs = shopFolder.getFoldersByName('Lampiran Audit');
  return subs.hasNext() ? subs.next() : shopFolder.createFolder('Lampiran Audit');
}
function handleUploadAuditFile(shopId, body) {
  const folder = auditFolder(shopId);
  const section = String(body.section || 'umum').replace(/[^A-Za-z0-9-]/g, '');
  const name = section + '__' + String(body.name || 'fail').replace(/[\\/]/g, '-');
  const base64 = String(body.dataUrl || '').split('base64,')[1];
  if (!base64) return { ok: false, error: 'Fail kosong.' };
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), body.mime || 'application/octet-stream', name);
  const file = folder.createFile(blob);
  return { ok: true, file: { id: file.getId(), name: file.getName(), url: file.getUrl(), size: file.getSize(), section: section } };
}
function handleListAuditFiles(shopId) {
  const folder = auditFolder(shopId);
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const name = f.getName();
    files.push({ id: f.getId(), name: name, url: f.getUrl(), size: f.getSize(),
      section: name.indexOf('__') > 0 ? name.split('__')[0] : 'umum',
      date: f.getDateCreated().toISOString() });
  }
  return { ok: true, files: files };
}
function handleDeleteAuditFile(shopId, fileId) {
  const folder = auditFolder(shopId);
  const it = folder.getFiles();
  while (it.hasNext()) { const f = it.next(); if (f.getId() === fileId) { f.setTrashed(true); return { ok: true }; } }
  return { ok: false, error: 'Fail tidak ditemui.' };
}
