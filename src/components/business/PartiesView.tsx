import { useMemo, useState } from 'react';
import { BookOpen, FileSpreadsheet, Plus, Printer, X } from 'lucide-react';
import type { Shop } from '../../types';
import { INDIAN_STATES, type Party, type PartyType } from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import type { BusinessRepository } from '../../repositories/businessRepository';
import { formatPaiseINR, isValidGstinFormat, resolveStateName } from '../../utils/billing';
import { makeBizId } from '../../utils/businessStore';
import type { ImportTemplateKind } from '../../utils/masterDataImport';

interface PartiesViewProps {
  dataset: BusinessDataset;
  repo: BusinessRepository;
  shops: Shop[];
  actorUid: string;
  actorName: string;
  bt: BusinessStrings;
  onRefreshDataset: () => Promise<void>;
  onOpenImport?: (kind: ImportTemplateKind) => void;
}

export function PartiesView({
  dataset,
  repo,
  shops,
  actorUid,
  bt,
  onRefreshDataset,
  onOpenImport,
}: PartiesViewProps) {
  const [filter, setFilter] = useState<'all' | PartyType>('all');
  const [ledgerParty, setLedgerParty] = useState<Party | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Form state
  const [name, setName] = useState('');
  const [type, setType] = useState<PartyType>('customer');
  const [phone, setPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [city, setCity] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [stateCode, setStateCode] = useState(dataset.settings.stateCode || '29');
  const [creditDays, setCreditDays] = useState('0');
  const [linkedShopId, setLinkedShopId] = useState('');

  const visibleParties = useMemo(
    () =>
      dataset.parties.filter((p) =>
        filter === 'all' ? true : p.type === filter || p.type === 'both',
      ),
    [dataset.parties, filter],
  );

  const partyLedgerRows = useMemo(() => {
    if (!ledgerParty) return [];
    const rows: Array<{ date: string; ref: string; label: string; debit: number; credit: number }> = [];
    for (const d of dataset.salesDocs) {
      if (d.partyId !== ledgerParty.id || d.status !== 'posted') continue;
      if (d.docType === 'invoice') {
        rows.push({ date: d.docDate, ref: d.docNumber, label: 'Sales Invoice', debit: d.grandTotalPaise, credit: 0 });
      } else if (d.docType === 'credit_note') {
        rows.push({ date: d.docDate, ref: d.docNumber, label: 'Credit Note', debit: 0, credit: d.grandTotalPaise });
      }
    }
    for (const b of dataset.purchaseDocs) {
      if (b.partyId !== ledgerParty.id || b.status !== 'posted') continue;
      if (b.docType === 'purchase_bill') {
        rows.push({ date: b.docDate, ref: b.docNumber, label: 'Purchase Bill', debit: 0, credit: b.grandTotalPaise });
      } else if (b.docType === 'debit_note') {
        rows.push({ date: b.docDate, ref: b.docNumber, label: 'Debit Note', debit: b.grandTotalPaise, credit: 0 });
      }
    }
    for (const p of dataset.payments) {
      if (p.partyId !== ledgerParty.id || p.status !== 'posted') continue;
      if (p.direction === 'in') {
        rows.push({ date: p.paymentDate, ref: p.paymentNumber, label: `Payment In (${p.mode.toUpperCase()})`, debit: 0, credit: p.amountPaise });
      } else {
        rows.push({ date: p.paymentDate, ref: p.paymentNumber, label: `Payment Out (${p.mode.toUpperCase()})`, debit: p.amountPaise, credit: 0 });
      }
    }
    return rows.sort((a, b) => a.date.localeCompare(b.date));
  }, [ledgerParty, dataset.salesDocs, dataset.purchaseDocs, dataset.payments]);

  const computePartyBalance = (partyId: string) => {
    let dr = 0;
    let cr = 0;
    for (const d of dataset.salesDocs) {
      if (d.partyId === partyId && d.status === 'posted') {
        if (d.docType === 'invoice') dr += d.grandTotalPaise;
        else if (d.docType === 'credit_note') cr += d.grandTotalPaise;
      }
    }
    for (const b of dataset.purchaseDocs) {
      if (b.partyId === partyId && b.status === 'posted') {
        if (b.docType === 'purchase_bill') cr += b.grandTotalPaise;
        else if (b.docType === 'debit_note') dr += b.grandTotalPaise;
      }
    }
    for (const p of dataset.payments) {
      if (p.partyId === partyId && p.status === 'posted') {
        if (p.direction === 'in') cr += p.amountPaise;
        else dr += p.amountPaise;
      }
    }
    return dr - cr;
  };

  const handleSaveParty = async () => {
    setErrorMsg('');
    if (name.trim().length < 2) {
      setErrorMsg('Party name is required (min 2 characters).');
      return;
    }
    if (gstin.trim() && !isValidGstinFormat(gstin)) {
      setErrorMsg('Invalid GSTIN format.');
      return;
    }
    const nowMs = Date.now();
    const newParty: Party = {
      id: makeBizId('party'),
      type,
      name: name.trim(),
      contactPerson: '',
      phone: phone.trim(),
      email: '',
      gstin: gstin.trim().toUpperCase(),
      billingAddress: billingAddress.trim(),
      shippingAddress: billingAddress.trim(),
      city: city.trim(),
      pinCode: pinCode.trim(),
      stateCode,
      stateName: resolveStateName(stateCode),
      creditDays: Math.max(0, Number(creditDays) || 0),
      creditLimitPaise: 0,
      openingBalancePaise: 0,
      openingBalanceSide: type === 'supplier' ? 'cr' : 'dr',
      linkedShopId: linkedShopId || undefined,
      notes: '',
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    await repo.saveParty(newParty, actorUid);
    await onRefreshDataset();
    setName('');
    setPhone('');
    setGstin('');
    setBillingAddress('');
    setLinkedShopId('');
    setShowAdd(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-ink">{bt.partiesTitle}</h2>
        <div className="flex flex-wrap gap-2">
          {onOpenImport && (
            <button
              type="button"
              onClick={() => onOpenImport(filter === 'supplier' ? 'suppliers' : filter === 'customer' ? 'customers' : 'parties')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Import Excel/CSV
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            {bt.addParty}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All'],
          ['customer', bt.customers],
          ['supplier', bt.suppliers],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              filter === key ? 'bg-brand-dark text-white' : 'border border-line bg-surface text-ink-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-line bg-surface overflow-x-auto">
        {visibleParties.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs text-ink-muted space-y-1">
            <p className="font-medium text-ink">No customers or suppliers added yet.</p>
            <p>Add a party directly or import using a blank Excel/CSV template.</p>
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2.5 font-medium">{bt.party}</th>
                <th className="px-3 py-2.5 font-medium">Type</th>
                <th className="px-3 py-2.5 font-medium">{bt.gstin}</th>
                <th className="px-3 py-2.5 font-medium">{bt.stateLabel}</th>
                <th className="px-3 py-2.5 font-medium text-right">{bt.balance}</th>
                <th className="px-3 py-2.5 font-medium text-right">{bt.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {visibleParties.map((p) => {
                const bal = computePartyBalance(p.id);
                return (
                  <tr key={p.id} className="hover:bg-surface-muted/40">
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-ink">{p.name}</div>
                      <div className="text-[11px] text-ink-muted">
                        {p.phone || '—'}
                        {p.linkedShopId ? ` · ${bt.linkedShop}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 capitalize text-ink-muted">{p.type}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">{p.gstin || 'Unregistered'}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{p.stateName} ({p.stateCode})</td>
                    <td className={`px-3 py-2.5 text-right font-semibold ${bal > 0 ? 'text-brand' : bal < 0 ? 'text-danger' : 'text-ink-muted'}`}>
                      {formatPaiseINR(Math.abs(bal))} {bal > 0 ? 'Dr' : bal < 0 ? 'Cr' : ''}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setLedgerParty(p)}
                        className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs text-ink hover:border-brand"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        {bt.viewLedger}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Add Party Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
          <div className="w-full max-w-lg rounded-xl bg-surface p-5 shadow-xl space-y-3">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <h3 className="text-sm font-bold text-ink">{bt.addParty}</h3>
              <button type="button" onClick={() => setShowAdd(false)}><X className="h-4 w-4 text-ink-muted" /></button>
            </div>
            {errorMsg && <p className="rounded bg-danger-soft px-2.5 py-1.5 text-xs text-danger">{errorMsg}</p>}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Business / Party name" className="rounded-lg border border-line px-3 py-2 sm:col-span-2" />
              <select value={type} onChange={(e) => setType(e.target.value as PartyType)} className="rounded-lg border border-line bg-surface px-3 py-2">
                <option value="customer">{bt.customers}</option>
                <option value="supplier">{bt.suppliers}</option>
                <option value="both">{bt.both}</option>
              </select>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" className="rounded-lg border border-line px-3 py-2" />
              <input value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="GSTIN (optional)" className="rounded-lg border border-line px-3 py-2 font-mono uppercase" />
              <select value={stateCode} onChange={(e) => setStateCode(e.target.value)} className="rounded-lg border border-line bg-surface px-3 py-2">
                {INDIAN_STATES.map((s) => (
                  <option key={s.code} value={s.code}>{s.name} ({s.code})</option>
                ))}
              </select>
              <input value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} placeholder="Billing address" className="rounded-lg border border-line px-3 py-2 sm:col-span-2" />
              <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" className="rounded-lg border border-line px-3 py-2" />
              <input value={pinCode} onChange={(e) => setPinCode(e.target.value)} placeholder="PIN Code" className="rounded-lg border border-line px-3 py-2" />
              <input value={creditDays} onChange={(e) => setCreditDays(e.target.value)} placeholder="Credit days" type="number" className="rounded-lg border border-line px-3 py-2" />
              <select value={linkedShopId} onChange={(e) => setLinkedShopId(e.target.value)} className="rounded-lg border border-line bg-surface px-3 py-2">
                <option value="">Link field shop (optional)</option>
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>{s.shopName}</option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAdd(false)} className="rounded-lg border border-line px-3 py-1.5 text-xs">{bt.cancel}</button>
              <button type="button" onClick={handleSaveParty} className="rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white">{bt.save}</button>
            </div>
          </div>
        </div>
      )}

      {/* Party Statement Modal */}
      {ledgerParty && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 print:static print:bg-white print:p-0">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-surface p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h3 className="text-sm font-bold text-ink">{bt.statementTitle} — {ledgerParty.name}</h3>
                <p className="text-[11px] text-ink-muted">{ledgerParty.billingAddress} · {ledgerParty.gstin || 'Unregistered'}</p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs">
                  <Printer className="h-3.5 w-3.5" /> {bt.printStatement}
                </button>
                <button type="button" onClick={() => setLedgerParty(null)}><X className="h-4 w-4 text-ink-muted" /></button>
              </div>
            </div>
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-line bg-surface-muted text-ink-muted">
                <tr>
                  <th className="px-2.5 py-2">{bt.date}</th>
                  <th className="px-2.5 py-2">{bt.docNumber}</th>
                  <th className="px-2.5 py-2">Particulars</th>
                  <th className="px-2.5 py-2 text-right">{bt.debit}</th>
                  <th className="px-2.5 py-2 text-right">{bt.credit}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {partyLedgerRows.map((r, i) => (
                  <tr key={`${r.ref}_${i}`}>
                    <td className="px-2.5 py-2">{r.date}</td>
                    <td className="px-2.5 py-2 font-mono">{r.ref}</td>
                    <td className="px-2.5 py-2">{r.label}</td>
                    <td className="px-2.5 py-2 text-right">{r.debit > 0 ? formatPaiseINR(r.debit) : '—'}</td>
                    <td className="px-2.5 py-2 text-right">{r.credit > 0 ? formatPaiseINR(r.credit) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
