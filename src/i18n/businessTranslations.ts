import type { LanguageCode } from '../types';

export interface BusinessStrings {
  businessTab: string;
  businessTitle: string;
  businessSubtitle: string;
  sampleModeNotice: string;
  releaseGateNote: string;
  resetSampleData: string;
  navOverview: string;
  navSales: string;
  navPos: string;
  navPurchases: string;
  navParties: string;
  navInventory: string;
  navExpenses: string;
  navPayments: string;
  navAccounting: string;
  navSettings: string;

  // Date presets & filters
  presetToday: string;
  presetYesterday: string;
  presetLast7: string;
  presetLast30: string;
  presetThisMonth: string;
  presetPrevMonth: string;
  allSalesmen: string;
  allRoutes: string;
  reconciledBadge: string;
  vsPreviousPeriod: string;
  noPriorData: string;

  // Analytics KPIs & charts
  kpiFieldSales: string;
  kpiCollected: string;
  kpiOutstanding: string;
  kpiVisitCompletion: string;
  kpiInvoicedSales: string;
  kpiNetProfit: string;
  kpiReceivables: string;
  kpiPayables: string;
  kpiStockValue: string;
  kpiLowStock: string;
  chartSalesTrend: string;
  chartPaymentSplit: string;
  chartSalesmanPerf: string;
  chartVisitStatus: string;
  chartTopProducts: string;
  chartAgeing: string;
  chartExpensesByCat: string;
  cash: string;
  upi: string;
  balance: string;
  visited: string;
  noSale: string;
  skipped: string;
  open: string;
  openSheetDrilldown: string;
  noDataPeriod: string;
  fairComparisonNote: string;
  dataTableToggle: string;

  // Sales & Billing
  salesTitle: string;
  newInvoice: string;
  newQuotation: string;
  convertToInvoice: string;
  printInvoice: string;
  createFromFieldSale: string;
  docNumber: string;
  draftOfflineLabel: string;
  statusDraft: string;
  statusPosted: string;
  statusConverted: string;
  statusCancelled: string;
  taxExclusive: string;
  taxInclusive: string;
  intraState: string;
  interState: string;
  exempt: string;
  postInvoice: string;
  saveDraft: string;
  issueCreditNote: string;
  alreadyInvoiced: string;
  fieldSalesBridgeTitle: string;
  fieldSalesBridgeDesc: string;
  close: string;
  cancel: string;
  save: string;
  deleteLabel: string;
  searchPlaceholder: string;
  date: string;
  dueDate: string;
  party: string;
  item: string;
  qty: string;
  rate: string;
  discountPct: string;
  taxable: string;
  gst: string;
  total: string;
  paid: string;
  actions: string;
  roundOff: string;
  grandTotal: string;
  amountInWords: string;
  placeOfSupply: string;
  taxInvoiceHeading: string;
  addLine: string;

  // POS
  posTitle: string;
  posSubtitle: string;
  barcodePlaceholder: string;
  completeCounterSale: string;
  clearCart: string;
  cartEmpty: string;

  // Parties
  partiesTitle: string;
  addParty: string;
  customers: string;
  suppliers: string;
  both: string;
  gstin: string;
  creditDays: string;
  viewLedger: string;
  statementTitle: string;
  printStatement: string;
  linkedShop: string;

  // Purchases & Inventory
  purchasesTitle: string;
  newPurchaseBill: string;
  newPurchaseOrder: string;
  supplierInvoiceNo: string;
  dupSupplierBillError: string;
  inventoryTitle: string;
  itemsTab: string;
  stockLedgerTab: string;
  transferTab: string;
  adjustTab: string;
  warehousesTab: string;
  addItem: string;
  sku: string;
  hsnSac: string;
  sellingPrice: string;
  purchaseCost: string;
  minStock: string;
  onHand: string;
  avgCost: string;
  stockValue: string;
  stockStatusOk: string;
  stockStatusLow: string;
  stockStatusOut: string;
  negativeStockBlocked: string;
  postAdjustment: string;
  postTransfer: string;
  fromWarehouse: string;
  toWarehouse: string;
  reason: string;
  adjustmentTypeIn: string;
  adjustmentTypeOut: string;

  // Expenses & Payments
  expensesTitle: string;
  addExpense: string;
  addOtherIncome: string;
  category: string;
  paymentsTitle: string;
  recordPaymentIn: string;
  recordPaymentOut: string;
  cashBankTitle: string;
  transferFunds: string;
  referenceUtr: string;
  paymentMode: string;
  accountLabel: string;

  // Accounting & GST
  accountingTitle: string;
  tabCoa: string;
  tabJournals: string;
  tabTrialBalance: string;
  tabProfitLoss: string;
  tabBalanceSheet: string;
  tabCashFlow: string;
  tabGstPrep: string;
  balancedStatus: string;
  unbalancedWarning: string;
  reverseEntry: string;
  reversedLabel: string;
  debit: string;
  credit: string;
  assets: string;
  liabilities: string;
  equity: string;
  income: string;
  expensesLabel: string;
  cogs: string;
  grossProfit: string;
  netProfit: string;
  gstDisclaimer: string;
  outwardSupplies: string;
  inwardItc: string;
  netGstEstimate: string;
  hsnSummaryTitle: string;
  noFakeEinvoiceNote: string;

  // Settings
  settingsTitle: string;
  legalName: string;
  stateLabel: string;
  fyLabel: string;
  invoicePrefix: string;
  allowNegativeStock: string;
  roundOffEnabled: string;
  termsLabel: string;
  footerLabel: string;
  bankDetailsLabel: string;
  upiIdLabel: string;
  historicalSnapshotNote: string;
  settingsSaved: string;

  // Phase 5.1 Environment & Dry-Run Reconciliation
  envPreview: string;
  envEmulator: string;
  envLiveDisabled: string;
  dataIntegrityTitle: string;
  dataIntegrityDesc: string;
  runDryRunBtn: string;
  downloadManifestBtn: string;
  dryRunPassed: string;
  dryRunFailed: string;
  trialBalanceLabel: string;
  balanceSheetLabel: string;
  stockLedgerLabel: string;
  balancedLabel: string;
  mismatchLabel: string;
  errorsLabel: string;
  warningsLabel: string;
  liveWritesBlockedNote: string;
  envSelectorLabel: string;
  loadingData: string;
  savingData: string;
  retryBtn: string;
  emulatorErrorHint: string;
  emulatorEmptyTitle: string;
  emulatorEmptyHint: string;
  emulatorUnavailableTitle: string;
  permissionDeniedTitle: string;
  permissionDeniedHint: string;
  emulatorDraftOnlyNotice: string;
}

const en: BusinessStrings = {
  businessTab: 'Business',
  businessTitle: 'Business Suite',
  businessSubtitle: 'Billing, stock, accounts & field sales intelligence',
  sampleModeNotice: 'Preview storage mode — local business data only (no writes to production Firestore).',
  releaseGateNote: 'Phase 4.1 production gate remains NOT READY pending Java rules emulator & field pilot.',
  resetSampleData: 'Reset sample data',
  navOverview: 'Overview & Analytics',
  navSales: 'Sales & Invoices',
  navPos: 'Quick Sale / POS',
  navPurchases: 'Purchases',
  navParties: 'Parties & Ledgers',
  navInventory: 'Items & Inventory',
  navExpenses: 'Expenses & Income',
  navPayments: 'Payments & Cash',
  navAccounting: 'Accounts & GST',
  navSettings: 'Business Settings',

  presetToday: 'Today',
  presetYesterday: 'Yesterday',
  presetLast7: 'Last 7 days',
  presetLast30: 'Last 30 days',
  presetThisMonth: 'This month',
  presetPrevMonth: 'Last month',
  allSalesmen: 'All salesmen',
  allRoutes: 'All routes',
  reconciledBadge: 'Reconciled to Sheet',
  vsPreviousPeriod: 'vs prior period',
  noPriorData: 'No prior baseline',

  kpiFieldSales: 'Field sales',
  kpiCollected: 'Collected',
  kpiOutstanding: 'Field balance',
  kpiVisitCompletion: 'Visit completion',
  kpiInvoicedSales: 'Invoiced sales',
  kpiNetProfit: 'Net profit (P&L)',
  kpiReceivables: 'Receivables',
  kpiPayables: 'Payables',
  kpiStockValue: 'Stock value (MWA)',
  kpiLowStock: 'Low / out stock',
  chartSalesTrend: 'Field sales & collections trend',
  chartPaymentSplit: 'Payment mode breakdown',
  chartSalesmanPerf: 'Salesman performance',
  chartVisitStatus: 'Visit outcomes by day',
  chartTopProducts: 'Top field products',
  chartAgeing: 'Receivables & payables ageing',
  chartExpensesByCat: 'Operating expenses by category',
  cash: 'Cash',
  upi: 'UPI',
  balance: 'Balance',
  visited: 'Visited',
  noSale: 'No sale',
  skipped: 'Skipped',
  open: 'Open',
  openSheetDrilldown: 'Open Sheet',
  noDataPeriod: 'No records in selected period.',
  fairComparisonNote: 'Includes completed visits, no-sale stops, and average sale per visited shop for fair workload context.',
  dataTableToggle: 'Show data table',

  salesTitle: 'Sales Documents & Invoices',
  newInvoice: 'New invoice',
  newQuotation: 'New quotation',
  convertToInvoice: 'Convert to invoice',
  printInvoice: 'Print / PDF',
  createFromFieldSale: 'Invoice field sale',
  docNumber: 'Doc #',
  draftOfflineLabel: 'Draft (no serial)',
  statusDraft: 'Draft',
  statusPosted: 'Posted',
  statusConverted: 'Converted',
  statusCancelled: 'Cancelled',
  taxExclusive: 'Tax exclusive',
  taxInclusive: 'Tax inclusive',
  intraState: 'Intra-state (CGST + SGST)',
  interState: 'Inter-state (IGST)',
  exempt: 'Exempt / Unregistered',
  postInvoice: 'Finalize & post',
  saveDraft: 'Save draft',
  issueCreditNote: 'Credit note',
  alreadyInvoiced: 'Invoiced',
  fieldSalesBridgeTitle: 'Field visits ready to invoice',
  fieldSalesBridgeDesc: 'Linking a visit prevents double-counting between field closeout and accounting invoices.',
  close: 'Close',
  cancel: 'Cancel',
  save: 'Save',
  deleteLabel: 'Delete',
  searchPlaceholder: 'Search name, SKU, doc #…',
  date: 'Date',
  dueDate: 'Due date',
  party: 'Party',
  item: 'Item',
  qty: 'Qty',
  rate: 'Rate',
  discountPct: 'Disc %',
  taxable: 'Taxable',
  gst: 'GST',
  total: 'Total',
  paid: 'Paid',
  actions: 'Actions',
  roundOff: 'Round-off',
  grandTotal: 'Grand total',
  amountInWords: 'Amount in words',
  placeOfSupply: 'Place of supply',
  taxInvoiceHeading: 'TAX INVOICE',
  addLine: 'Add line',

  posTitle: 'Quick Sale / Counter POS',
  posSubtitle: 'Fast keyboard-wedge barcode billing with live stock deduction (no payment gateway).',
  barcodePlaceholder: 'Scan barcode or search item name / SKU…',
  completeCounterSale: 'Complete sale & receipt',
  clearCart: 'Clear',
  cartEmpty: 'Add items from the left to begin counter billing.',

  partiesTitle: 'Customers & Suppliers',
  addParty: 'Add party',
  customers: 'Customers',
  suppliers: 'Suppliers',
  both: 'Both',
  gstin: 'GSTIN',
  creditDays: 'Credit days',
  viewLedger: 'Ledger',
  statementTitle: 'Party Statement',
  printStatement: 'Print statement',
  linkedShop: 'Linked shop',

  purchasesTitle: 'Purchase Bills & Orders',
  newPurchaseBill: 'New purchase bill',
  newPurchaseOrder: 'New PO',
  supplierInvoiceNo: 'Supplier bill #',
  dupSupplierBillError: 'Duplicate supplier invoice number for this financial year.',
  inventoryTitle: 'Products, Services & Inventory',
  itemsTab: 'Items',
  stockLedgerTab: 'Stock ledger',
  transferTab: 'Transfer',
  adjustTab: 'Adjust',
  warehousesTab: 'Warehouses',
  addItem: 'Add item',
  sku: 'SKU',
  hsnSac: 'HSN / SAC',
  sellingPrice: 'Sell price',
  purchaseCost: 'Purchase cost',
  minStock: 'Min stock',
  onHand: 'On hand',
  avgCost: 'Avg cost',
  stockValue: 'Value',
  stockStatusOk: 'Healthy',
  stockStatusLow: 'Low stock',
  stockStatusOut: 'Out of stock',
  negativeStockBlocked: 'Insufficient stock — negative stock is blocked in Business Settings.',
  postAdjustment: 'Post stock adjustment',
  postTransfer: 'Transfer stock',
  fromWarehouse: 'From warehouse',
  toWarehouse: 'To warehouse',
  reason: 'Reason',
  adjustmentTypeIn: 'Stock In (+)',
  adjustmentTypeOut: 'Stock Out (−)',

  expensesTitle: 'Expenses & Other Income',
  addExpense: 'Add expense',
  addOtherIncome: 'Add income',
  category: 'Category',
  paymentsTitle: 'Unified Payments',
  recordPaymentIn: 'Payment in',
  recordPaymentOut: 'Payment out',
  cashBankTitle: 'Cash & Bank Accounts',
  transferFunds: 'Transfer funds',
  referenceUtr: 'Reference / UTR',
  paymentMode: 'Mode',
  accountLabel: 'Account',

  accountingTitle: 'Double-Entry Accounting & GST Prep',
  tabCoa: 'Chart of Accounts',
  tabJournals: 'Journals',
  tabTrialBalance: 'Trial Balance',
  tabProfitLoss: 'Profit & Loss',
  tabBalanceSheet: 'Balance Sheet',
  tabCashFlow: 'Cash Flow',
  tabGstPrep: 'GST Prep',
  balancedStatus: 'Balanced',
  unbalancedWarning: 'Out of balance',
  reverseEntry: 'Reverse',
  reversedLabel: 'Reversed',
  debit: 'Debit',
  credit: 'Credit',
  assets: 'Assets',
  liabilities: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expensesLabel: 'Expenses',
  cogs: 'Cost of Goods Sold',
  grossProfit: 'Gross Profit',
  netProfit: 'Net Profit',
  gstDisclaimer: 'Preparation and reconciliation summary only — CA review required before filing on the GST portal.',
  outwardSupplies: 'Outward supplies (Sales / CN)',
  inwardItc: 'Inward supplies / ITC estimate',
  netGstEstimate: 'Estimated net GST payable',
  hsnSummaryTitle: 'HSN / SAC Summary',
  noFakeEinvoiceNote: 'E-Invoice IRN/QR and E-Way Bill generation are not enabled (requires licensed GSP/IRP integration).',

  settingsTitle: 'Business Settings',
  legalName: 'Legal business name',
  stateLabel: 'Home state',
  fyLabel: 'Financial year',
  invoicePrefix: 'Invoice prefix',
  allowNegativeStock: 'Allow negative stock',
  roundOffEnabled: 'Auto round-off to nearest ₹1',
  termsLabel: 'Invoice terms & conditions',
  footerLabel: 'Invoice footer note',
  bankDetailsLabel: 'Bank details (printed on invoice)',
  upiIdLabel: 'UPI ID',
  historicalSnapshotNote: 'Changing settings never alters previously posted invoices — each document keeps its own immutable snapshot.',
  settingsSaved: 'Business settings saved locally.',
  envPreview: 'Preview data (local)',
  envEmulator: 'Emulator data',
  envLiveDisabled: 'Live writes blocked',
  dataIntegrityTitle: 'Data Environment & Dry-Run Reconciliation',
  dataIntegrityDesc: 'Validates preview storage read-only without modifying beatadda_preview_biz_* keys or writing to live Firestore.',
  runDryRunBtn: 'Run dry-run check',
  downloadManifestBtn: 'Download manifest JSON',
  dryRunPassed: 'Dry-run checks passed — ready for controlled emulator testing.',
  dryRunFailed: 'Dry-run found validation or reconciliation issues.',
  trialBalanceLabel: 'Trial balance',
  balanceSheetLabel: 'Balance sheet',
  stockLedgerLabel: 'Stock ledger',
  balancedLabel: 'Balanced',
  mismatchLabel: 'Mismatch',
  errorsLabel: 'Errors',
  warningsLabel: 'Warnings',
  liveWritesBlockedNote: 'Target project: karavali-feild-route (live writes remain blocked until release gates pass).',
  envSelectorLabel: 'Data environment',
  loadingData: 'Loading business data…',
  savingData: 'Saving…',
  retryBtn: 'Retry',
  emulatorErrorHint: 'Emulator mode never falls back to Preview data. Ensure the local Firestore Emulator is running on 127.0.0.1:8080 (requires Java 21+).',
  emulatorEmptyTitle: 'Emulator connected — no business data initialized',
  emulatorEmptyHint: 'The local Firestore Emulator responded with an empty database (no businessSettings document). Preview data is never silently imported.',
  emulatorUnavailableTitle: 'Firestore Emulator unavailable',
  permissionDeniedTitle: 'Permission denied in Firestore Emulator',
  permissionDeniedHint: 'This account does not have access to Business Suite records. No fallback to Preview data or prior account data was performed.',
  emulatorDraftOnlyNotice: 'Emulator mode is restricted to draft & master-data edits until dynamic Emulator transaction tests pass.',
};

const kn: BusinessStrings = {
  ...en,
  businessTab: 'ವ್ಯಾಪಾರ',
  businessTitle: 'ವ್ಯಾಪಾರ ಸೂಟ್',
  businessSubtitle: 'ಬಿಲ್ಲಿಂಗ್, ದಾಸ್ತಾನು, ಲೆಕ್ಕಪತ್ರ ಮತ್ತು ಮಾರಾಟ ವಿಶ್ಲೇಷಣೆ',
  sampleModeNotice: 'ಪೂರ್ವವೀಕ್ಷಣಾ ಸಂಗ್ರಹ ವಿಧಾನ — ಸ್ಥಳೀಯ ಡೇಟಾ ಮಾತ್ರ (ಲೈವ್ Firestore ಗೆ ಬರೆಯುವುದಿಲ್ಲ).',
  releaseGateNote: 'Phase 4.1 ಬಿಡುಗಡೆ ಸ್ಥಿತಿ NOT READY — Java ಎಮ್ಯುಲೇಟರ್ ಮತ್ತು ಫೀಲ್ಡ್ ಪೈಲಟ್ ಬಾಕಿ ಇವೆ.',
  resetSampleData: 'ಮಾದರಿ ಡೇಟಾ ಮರುಹೊಂದಿಸಿ',
  navOverview: 'ವಿಶ್ಲೇಷಣೆ',
  navSales: 'ಮಾರಾಟ ಮತ್ತು ಬಿಲ್‌ಗಳು',
  navPos: 'ತ್ವರಿತ ಮಾರಾಟ / POS',
  navPurchases: 'ಖರೀದಿಗಳು',
  navParties: 'ಗ್ರಾಹಕರು & ಪೂರೈಕೆದಾರರು',
  navInventory: 'ವಸ್ತುಗಳು & ದಾಸ್ತಾನು',
  navExpenses: 'ವೆಚ್ಚ & ಆದಾಯ',
  navPayments: 'ಪಾವತಿ & ನಗದು',
  navAccounting: 'ಲೆಕ್ಕಪತ್ರ & GST',
  navSettings: 'ವ್ಯಾಪಾರ ಸೆಟ್ಟಿಂಗ್‌ಗಳು',
  presetToday: 'ಇಂದು',
  presetYesterday: 'ನಿನ್ನೆ',
  presetLast7: 'ಕಳೆದ 7 ದಿನ',
  presetLast30: 'ಕಳೆದ 30 ದಿನ',
  presetThisMonth: 'ಈ ತಿಂಗಳು',
  presetPrevMonth: 'ಕಳೆದ ತಿಂಗಳು',
  allSalesmen: 'ಎಲ್ಲಾ ಸೇಲ್ಸ್‌ಮನ್',
  allRoutes: 'ಎಲ್ಲಾ ಮಾರ್ಗಗಳು',
  reconciledBadge: 'ಶೀಟ್‌ಗೆ ಹೊಂದಾಣಿಕೆಯಾಗಿದೆ',
  kpiFieldSales: 'ಫೀಲ್ಡ್ ಮಾರಾಟ',
  kpiCollected: 'ವಸೂಲಾತಿ',
  kpiOutstanding: 'ಬಾಕಿ ಮೊತ್ತ',
  kpiVisitCompletion: 'ಭೇಟಿ ಪೂರ್ಣತೆ',
  kpiInvoicedSales: 'ಇನ್‌ವಾಯ್ಸ್ ಮಾರಾಟ',
  kpiNetProfit: 'ನಿವ್ವಳ ಲಾಭ',
  kpiReceivables: 'ಬರಬೇಕಾದ ಹಣ',
  kpiPayables: 'ಕೊಡಬೇಕಾದ ಹಣ',
  kpiStockValue: 'ದಾಸ್ತಾನು ಮೌಲ್ಯ',
  kpiLowStock: 'ಕಡಿಮೆ ದಾಸ್ತಾನು',
  cash: 'ನಗದು',
  upi: 'UPI',
  balance: 'ಬಾಕಿ',
  visited: 'ಭೇಟಿ ನೀಡಲಾಗಿದೆ',
  noSale: 'ಮಾರಾಟವಿಲ್ಲ',
  skipped: 'ಬಿಡಲಾಗಿದೆ',
  open: 'ತೆರೆದಿದೆ',
  newInvoice: 'ಹೊಸ ಇನ್‌ವಾಯ್ಸ್',
  newQuotation: 'ಹೊಸ ಕೊಟೇಶನ್',
  printInvoice: 'ಪ್ರಿಂಟ್ / PDF',
  postInvoice: 'ಅಂತಿಮಗೊಳಿಸಿ',
  saveDraft: 'ಡ್ರಾಫ್ಟ್ ಉಳಿಸಿ',
  close: 'ಮುಚ್ಚಿ',
  cancel: 'ರದ್ದುಮಾಡಿ',
  save: 'ಉಳಿಸಿ',
  deleteLabel: 'ಅಳಿಸಿ',
  date: 'ದಿನಾಂಕ',
  total: 'ಒಟ್ಟು',
  paid: 'ಪಾವತಿಸಲಾಗಿದೆ',
  grandTotal: 'ಅಂತಿಮ ಮೊತ್ತ',
  gstDisclaimer: 'ಇದು ಸಿದ್ಧತೆ ಮತ್ತು ಹೊಂದಾಣಿಕೆ ವರದಿ ಮಾತ್ರ — GST ಸಲ್ಲಿಕೆಗೆ ಮೊದಲು CA ಪರಿಶೀಲನೆ ಅಗತ್ಯ.',
  envPreview: 'ಪೂರ್ವವೀಕ್ಷಣಾ ಡೇಟಾ (ಸ್ಥಳೀಯ)',
  envEmulator: 'ಎಮ್ಯುಲೇಟರ್ ಡೇಟಾ',
  envLiveDisabled: 'ಲೈವ್ ಬರವಣಿಗೆ ನಿರ್ಬಂಧಿಸಲಾಗಿದೆ',
  dataIntegrityTitle: 'ಡೇಟಾ ಪರಿಸರ & ಡ್ರೈ-ರನ್ ಹೊಂದಾಣಿಕೆ',
  dataIntegrityDesc: 'ಪೂರ್ವವೀಕ್ಷಣಾ ಕೀಗಳನ್ನು ಬದಲಾಯಿಸದೆ ಅಥವಾ ಲೈವ್ Firestore ಗೆ ಬರೆಯದೆ ಡೇಟಾವನ್ನು ಪರಿಶೀಲಿಸುತ್ತದೆ.',
  runDryRunBtn: 'ಡ್ರೈ-ರನ್ ಪರಿಶೀಲಿಸಿ',
  downloadManifestBtn: 'ಮ್ಯಾನಿಫೆಸ್ಟ್ JSON ಡೌನ್‌ಲೋಡ್',
  dryRunPassed: 'ಡ್ರೈ-ರನ್ ಪರಿಶೀಲನೆ ಯಶಸ್ವಿ — ನಿಯಂತ್ರಿತ ಪರೀಕ್ಷೆಗೆ ಸಿದ್ಧವಾಗಿದೆ.',
  dryRunFailed: 'ಡ್ರೈ-ರನ್ ಪರಿಶೀಲನೆಯಲ್ಲಿ ದೋಷಗಳು ಕಂಡುಬಂದಿವೆ.',
  trialBalanceLabel: 'ಟ್ರಯಲ್ ಬ್ಯಾಲೆನ್ಸ್',
  balanceSheetLabel: 'ಬ್ಯಾಲೆನ್ಸ್ ಶೀಟ್',
  stockLedgerLabel: 'ದಾಸ್ತಾನು ಲೆಡ್ಜರ್',
  balancedLabel: 'ಸಮತೋಲಿತ',
  mismatchLabel: 'ಹೊಂದಾಣಿಕೆಯಿಲ್ಲ',
  errorsLabel: 'ದೋಷಗಳು',
  warningsLabel: 'ಎಚ್ಚರಿಕೆಗಳು',
  liveWritesBlockedNote: 'ಗುರಿ ಪ್ರಾಜೆಕ್ಟ್: karavali-feild-route (ಬಿಡುಗಡೆ ಗೇಟ್ ಪೂರ್ಣಗೊಳ್ಳುವವರೆಗೆ ಲೈವ್ ಬರವಣಿಗೆ ನಿರ್ಬಂಧಿಸಲಾಗಿದೆ).',
  envSelectorLabel: 'ಡೇಟಾ ಪರಿಸರ',
  loadingData: 'ವ್ಯಾಪಾರ ಡೇಟಾ ಲೋಡ್ ಆಗುತ್ತಿದೆ…',
  savingData: 'ಉಳಿಸಲಾಗುತ್ತಿದೆ…',
  retryBtn: 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ',
  emulatorErrorHint: 'ಎಮ್ಯುಲೇಟರ್ ವಿಧಾನವು ಪೂರ್ವವೀಕ್ಷಣಾ ಡೇಟಾಕ್ಕೆ ಹಿಂತಿರುಗುವುದಿಲ್ಲ. 127.0.0.1:8080 ನಲ್ಲಿ ಸ್ಥಳೀಯ Firestore ಎಮ್ಯುಲೇಟರ್ ಚಾಲನೆಯಲ್ಲಿದೆಯೇ ಎಂದು ಪರಿಶೀಲಿಸಿ (Java 21+ ಅಗತ್ಯ).',
  emulatorEmptyTitle: 'ಎಮ್ಯುಲೇಟರ್ ಸಂಪರ್ಕವಾಗಿದೆ — ವ್ಯಾಪಾರ ಡೇಟಾ ಪ್ರಾರಂಭವಾಗಿಲ್ಲ',
  emulatorEmptyHint: 'ಸ್ಥಳೀಯ Firestore ಎಮ್ಯುಲೇಟರ್ ಖಾಲಿ ಡೇಟಾಬೇಸ್ ಅನ್ನು ಮರಳಿಸಿದೆ (businessSettings ದಾಖಲೆ ಇಲ್ಲ). ಪೂರ್ವವೀಕ್ಷಣಾ ಡೇಟಾವನ್ನು ಆಮದು ಮಾಡಿಕೊಳ್ಳುವುದಿಲ್ಲ.',
  emulatorUnavailableTitle: 'Firestore ಎಮ್ಯುಲೇಟರ್ ಲಭ್ಯವಿಲ್ಲ',
  permissionDeniedTitle: 'Firestore ಎಮ್ಯುಲೇಟರ್‌ನಲ್ಲಿ ಅನುಮತಿ ನಿರಾಕರಿಸಲಾಗಿದೆ',
  permissionDeniedHint: 'ಈ ಖಾತೆಗೆ ವ್ಯಾಪಾರ ದಾಖಲೆಗಳಿಗೆ ಪ್ರವೇಶವಿಲ್ಲ. ಪೂರ್ವವೀಕ್ಷಣಾ ಡೇಟಾಕ್ಕೆ ಹಿಂತಿರುಗುವುದಿಲ್ಲ.',
  emulatorDraftOnlyNotice: 'ಎಮ್ಯುಲೇಟರ್ ವಹಿವಾಟು ಪರೀಕ್ಷೆಗಳು ಪೂರ್ಣಗೊಳ್ಳುವವರೆಗೆ ಎಮ್ಯುಲೇಟರ್‌ನಲ್ಲಿ ಡ್ರಾಫ್ಟ್ & ಮಾಸ್ಟರ್-ಡೇಟಾ ಮಾತ್ರ ಅನುಮತಿಸಲಾಗಿದೆ.',
};

const hi: BusinessStrings = {
  ...en,
  businessTab: 'व्यापार',
  businessTitle: 'व्यापार सूट',
  businessSubtitle: 'बिलिंग, स्टॉक, लेखा और फील्ड बिक्री विश्लेषण',
  sampleModeNotice: 'प्रीव्यू स्टोरेज मोड — केवल स्थानीय व्यावसायिक डेटा (लाइव Firestore में नहीं लिखा जाता)।',
  releaseGateNote: 'Phase 4.1 रिलीज़ गेट अभी NOT READY है — Java एम्युलेटर व फील्ड पायलट बाकी हैं।',
  resetSampleData: 'नमूना डेटा रीसेट करें',
  navOverview: 'सारांश और विश्लेषण',
  navSales: 'बिक्री और इनवॉइस',
  navPos: 'त्वरित बिक्री / POS',
  navPurchases: 'खरीद',
  navParties: 'ग्राहक व सप्लायर',
  navInventory: 'आइटम और स्टॉक',
  navExpenses: 'खर्च और आय',
  navPayments: 'भुगतान व नकद',
  navAccounting: 'खाते और GST',
  navSettings: 'व्यापार सेटिंग्स',
  presetToday: 'आज',
  presetYesterday: 'कल',
  presetLast7: 'पिछले 7 दिन',
  presetLast30: 'पिछले 30 दिन',
  presetThisMonth: 'इस माह',
  presetPrevMonth: 'पिछले माह',
  allSalesmen: 'सभी सेल्समैन',
  allRoutes: 'सभी रूट',
  reconciledBadge: 'शीट से मिलान पूर्ण',
  kpiFieldSales: 'फील्ड बिक्री',
  kpiCollected: 'संग्रह',
  kpiOutstanding: 'बकाया राशि',
  kpiVisitCompletion: 'विजिट पूर्णता',
  kpiInvoicedSales: 'इनवॉइस बिक्री',
  kpiNetProfit: 'शुद्ध लाभ',
  kpiReceivables: 'प्राप्त होने वाला',
  kpiPayables: 'देय राशि',
  kpiStockValue: 'स्टॉक मूल्य',
  kpiLowStock: 'कम स्टॉक',
  cash: 'नकद',
  upi: 'UPI',
  balance: 'बकाया',
  visited: 'विजिट की गई',
  noSale: 'कोई बिक्री नहीं',
  skipped: 'छोड़ी गई',
  open: 'खुली',
  newInvoice: 'नया इनवॉइस',
  newQuotation: 'नया कोटेशन',
  printInvoice: 'प्रिंट / PDF',
  postInvoice: 'फाइनल पोस्ट करें',
  saveDraft: 'ड्राफ्ट सहेजें',
  close: 'बंद करें',
  cancel: 'रद्द करें',
  save: 'सहेजें',
  deleteLabel: 'हटाएं',
  date: 'तारीख',
  total: 'कुल',
  paid: 'भुगतान',
  grandTotal: 'कुल योग',
  gstDisclaimer: 'यह केवल तैयारी और मिलान सारांश है — GST फाइलिंग से पहले CA समीक्षा आवश्यक है।',
  envPreview: 'प्रीव्यू डेटा (स्थानीय)',
  envEmulator: 'एम्युलेटर डेटा',
  envLiveDisabled: 'लाइव लेखन अवरुद्ध',
  dataIntegrityTitle: 'डेटा वातावरण व ड्राई-रन मिलान',
  dataIntegrityDesc: 'प्रीव्यू कुंजियों को बदले बिना या लाइव Firestore में लिखे बिना रीड-ओनली जांच करता है।',
  runDryRunBtn: 'ड्राई-रन जांच चलाएं',
  downloadManifestBtn: 'मैनिफेस्ट JSON डाउनलोड',
  dryRunPassed: 'ड्राई-रन जांच सफल — नियंत्रित एम्युलेटर परीक्षण हेतु तैयार।',
  dryRunFailed: 'ड्राई-रन जांच में सत्यापन या मिलान त्रुटियां मिलीं।',
  trialBalanceLabel: 'ट्रायल बैलेंस',
  balanceSheetLabel: 'बैलेंस शीट',
  stockLedgerLabel: 'स्टॉक लेजर',
  balancedLabel: 'संतुलित',
  mismatchLabel: 'असमानता',
  errorsLabel: 'त्रुटियां',
  warningsLabel: 'चेतावनियां',
  liveWritesBlockedNote: 'लक्ष्य प्रोजेक्ट: karavali-feild-route (रिलीज़ गेट पास होने तक लाइव लेखन अवरुद्ध है)।',
  envSelectorLabel: 'डेटा वातावरण',
  loadingData: 'व्यापार डेटा लोड हो रहा है…',
  savingData: 'सहेजा जा रहा है…',
  retryBtn: 'पुनः प्रयास करें',
  emulatorErrorHint: 'एम्युलेटर मोड कभी भी प्रीव्यू डेटा पर वापस नहीं जाता। सुनिश्चित करें कि स्थानीय Firestore एम्युलेटर 127.0.0.1:8080 पर चल रहा है (Java 21+ आवश्यक)।',
  emulatorEmptyTitle: 'एम्युलेटर कनेक्ट है — व्यावसायिक डेटा प्रारंभ नहीं हुआ',
  emulatorEmptyHint: 'स्थानीय Firestore एम्युलेटर खाली डेटाबेस लौटा रहा है (कोई businessSettings दस्तावेज़ नहीं)। प्रीव्यू डेटा स्वतः आयात नहीं किया जाता।',
  emulatorUnavailableTitle: 'Firestore एम्युलेटर अनुपलब्ध है',
  permissionDeniedTitle: 'Firestore एम्युलेटर में अनुमति अस्वीकृत',
  permissionDeniedHint: 'इस खाते को व्यापार रिकॉर्ड तक पहुंच नहीं है। प्रीव्यू या पिछले खाते का डेटा नहीं दिखाया गया।',
  emulatorDraftOnlyNotice: 'डायनामिक एम्युलेटर ट्रांज़ैक्शन परीक्षण पास होने तक एम्युलेटर मोड केवल ड्राफ्ट व मास्टर-डेटा संपादन तक सीमित है।',
};

export const BUSINESS_TRANSLATIONS: Record<LanguageCode, BusinessStrings> = { en, kn, hi };
