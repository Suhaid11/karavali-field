# Karavali Field — Phase 5 Design System & UX

**Brand:** Karavali Field — *Every galli. Every rupee.*  
**Aesthetic:** Clean, sunlit Bengaluru distributor SaaS console paired with zero-clutter mobile-first usability.

---

## 1. Visual Tokens (Reused from `src/index.css`)
- **Canvas:** `#F4F6F9` (`--color-canvas`)
- **Surface:** `#FFFFFF` (`--color-surface`) with `1px solid #D4DCE6` (`--color-line`) — single-level elevation, no nested card shadows.
- **Primary Brand:** `#0B57D0` (`--color-brand`), deep slate header `#0B1F3A` (`--color-brand-dark`).
- **Semantic Status Colors:** Ok `#067647` / `#DCFAE6`, Warn `#A14A00` / `#FEF3C7`, Danger `#B42318` / `#FEE4E2`.
- **Typography:** `Plus Jakarta Sans` headings, `DM Sans` body, `Noto Sans Kannada` / `Noto Sans Devanagari` script fallbacks, `IBM Plex Mono` / `.tabular-nums` on every monetary figure, quantity, date, and count.

## 2. Navigation Discipline
- **Top bar remains uncluttered:** Add exactly one new Admin-only top-level tab: **Business** (alongside `Shops`, `Routes`, `Sheet`, `Team`, `Settings`).
- **Salesmen remain focused:** Salesman navigation (`Today`, `Shops`, `Sheet`, `Settings`) stays untouched and lean; `Business` + `echarts` are code-split via `React.lazy`.
- **Inside Business Hub (`BusinessShell`):** Clean grouped workspace sidebar (desktop) / compact scrollable section rail (mobile):
  1. **Overview & Analytics** (Apache ECharts dashboard)
  2. **Sales & POS** (Invoices, Quotations, Orders, Challans, Credit Notes, Quick POS)
  3. **Purchases & Stock** (POs, Receipts, Bills, Debit Notes, Warehouses, Stock Ledger, Items)
  4. **Parties** (Customers, Suppliers, Ledgers & Ageing)
  5. **Expenses & Payments** (Expenses, Other Income, Payment-in/out, Cash & Bank)
  6. **Accounts & GST** (COA, Journals, GL, Trial Balance, P&L, Balance Sheet, Cash Flow, GST Prep)
  7. **Settings** (Business profile, GSTIN, FY, Invoice numbering & terms)

## 3. UI & Accessibility Standards
- **Zero-pill static metadata:** Status badges restricted strictly to dynamic workflow states (`draft`, `posted`, `overdue`, `low stock`); static metadata uses unboxed inline text separated by `·`.
- **No decorative clutter:** No pulsing dots, no fake telemetry tickers, no thick left-border accent stripes.
- **Print-ready invoices:** Dedicated `@media print` invoice view (CBIC Rule 46 layout) usable directly via `window.print()`.
- **Accessible Charts:** Every Apache ECharts box uses `ResizeObserver`, strict `dispose()` on unmount, keyboard-focusable container with `aria-label` and data summary, and a clean tabular view underneath or toggleable for screen readers.
- **Localization:** Every label, button, status, filter, empty state, and chart legend uses `TRANSLATIONS` in **English, Kannada, and Hindi**.
