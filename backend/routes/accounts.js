import { Router } from 'express';
import { getStore } from '../db.js';
import { filterListByCompany, resolveEntryCompany } from '../utils/companyUtils.js';

const router = Router();

function applyLedgerDelta(ledgers, ledgerName, amount, isDebit, companyId = null) {
  const cid = Number(companyId) || null;
  const target =
    (cid ? (ledgers || []).find((l) => l.name === ledgerName && (Number(l.company_id) || 1) === cid) : null) ||
    (ledgers || []).find((l) => l.name === ledgerName);
  if (!target) return;
  const val = Number(amount) || 0;
  // Asset & Expense increase on Debit, decrease on Credit; Liability & Income increase on Credit, decrease on Debit
  const increasesOnDebit = target.type === 'Asset' || target.type === 'Expense';
  const delta = (increasesOnDebit === isDebit) ? val : -val;
  target.current_balance = Number(target.current_balance || 0) + delta;
}

function syncBranchCashBankFromVoucher(store, voucher, multiplier = 1, branchId = 1) {
  if (!voucher) return;
  const amt = (Number(voucher.amount) || 0) * multiplier;
  const debitName = String(voucher.debit_ledger || '').toLowerCase();
  const creditName = String(voucher.credit_ledger || '').toLowerCase();
  if (store.branchCashBalances) {
    if (debitName.includes('cash')) {
      store.branchCashBalances[branchId] = Number(store.branchCashBalances[branchId] || 0) + amt;
    }
    if (creditName.includes('cash')) {
      store.branchCashBalances[branchId] = Number(store.branchCashBalances[branchId] || 0) - amt;
    }
  }
  if (store.branchBankBalances) {
    if (debitName.includes('bank') && !debitName.includes('borrowing') && !debitName.includes('refinance')) {
      store.branchBankBalances[branchId] = Number(store.branchBankBalances[branchId] || 0) + amt;
    }
    if (creditName.includes('bank') && !creditName.includes('borrowing') && !creditName.includes('refinance')) {
      store.branchBankBalances[branchId] = Number(store.branchBankBalances[branchId] || 0) - amt;
    }
  }
}

// GET /api/accounts — Full chart of accounts (ledgers) & vouchers synced with live store & Company Filter
router.get('/', (req, res) => {
  try {
    const store = getStore();
    res.json({
      ledgers: filterListByCompany(store.ledgers || [], req, store, { branchScoped: false }),
      vouchers: filterListByCompany(store.vouchers || [], req, store)
    });
  } catch (err) {
    console.error('[Pledge360 Accounts] Fetch error:', err);
    res.status(500).json({ error: 'Failed to load accounts data.' });
  }
});

// POST /api/accounts/ledgers
router.post('/ledgers', (req, res) => {
  try {
    const { name, group = 'Current Assets', type = 'Asset', opening_balance = 0, company_id } = req.body || {};
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      return res.status(400).json({ error: 'Ledger account name is required.' });
    }

    const store = getStore();
    const resolved = resolveEntryCompany(req, store, company_id);
    if (resolved.error) {
      return res.status(resolved.status || 403).json({ error: resolved.error });
    }
    const company = resolved.company;

    if (!Array.isArray(store.ledgers)) store.ledgers = [];

    const exists = store.ledgers.some(
      (l) => (Number(l.company_id) || 1) === company.id && l.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (exists) {
      return res.status(409).json({ error: `Ledger "${cleanName}" already exists under ${company.company_name}.` });
    }

    const nextId = store.ledgers.length > 0 ? Math.max(...store.ledgers.map((l) => l.id)) + 1 : 1;
    const opening = Number(opening_balance) || 0;
    const newLedger = {
      id: nextId,
      company_id: company.id,
      company_name: company.company_name,
      code: `LED-${1000 + nextId}`,
      name: cleanName,
      group: String(group),
      type: String(type),
      opening_balance: opening,
      current_balance: opening
    };

    store.ledgers.push(newLedger);
    return res.status(201).json({ message: `Ledger created under ${company.company_name}.`, ledger: newLedger });
  } catch (err) {
    console.error('[Pledge360 Accounts] Create ledger error:', err);
    return res.status(500).json({ error: 'Failed to create ledger.' });
  }
});

// PUT /api/accounts/ledgers/:id
router.put('/ledgers/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const store = getStore();
    const ledger = (store.ledgers || []).find((l) => l.id === id);
    if (!ledger) return res.status(404).json({ error: 'Ledger not found.' });

    const { name, group, type, opening_balance } = req.body || {};
    if (name !== undefined && String(name).trim()) ledger.name = String(name).trim();
    if (group !== undefined) ledger.group = String(group);
    if (type !== undefined) ledger.type = String(type);
    if (opening_balance !== undefined) {
      const oldOpening = Number(ledger.opening_balance || 0);
      const newOpening = Number(opening_balance) || 0;
      ledger.opening_balance = newOpening;
      ledger.current_balance = Number(ledger.current_balance || 0) + (newOpening - oldOpening);
    }

    return res.json({ message: 'Ledger updated.', ledger });
  } catch (err) {
    console.error('[Pledge360 Accounts] Update ledger error:', err);
    return res.status(500).json({ error: 'Failed to update ledger.' });
  }
});

// DELETE /api/accounts/ledgers/:id
router.delete('/ledgers/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const store = getStore();
    const idx = (store.ledgers || []).findIndex((l) => l.id === id);
    if (idx === -1) return res.status(404).json({ error: 'Ledger not found.' });
    store.ledgers.splice(idx, 1);
    return res.json({ message: 'Ledger deleted.' });
  } catch (err) {
    console.error('[Pledge360 Accounts] Delete ledger error:', err);
    return res.status(500).json({ error: 'Failed to delete ledger.' });
  }
});

// POST /api/accounts/vouchers
router.post('/vouchers', (req, res) => {
  try {
    const {
      type = 'Payment',
      date = new Date().toISOString().split('T')[0],
      debit_ledger,
      credit_ledger,
      amount,
      mode = 'Cash',
      ref_no = '',
      party = '',
      narration = '',
      company_id
    } = req.body || {};

    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      return res.status(400).json({ error: 'Voucher amount must be greater than zero.' });
    }
    if (!debit_ledger || !credit_ledger) {
      return res.status(400).json({ error: 'Both Debit and Credit ledger accounts are required.' });
    }

    const store = getStore();
    const resolved = resolveEntryCompany(req, store, company_id);
    if (resolved.error) {
      return res.status(resolved.status || 403).json({ error: resolved.error });
    }
    const company = resolved.company;

    if (!Array.isArray(store.vouchers)) store.vouchers = [];
    if (!Array.isArray(store.ledgers)) store.ledgers = [];

    const nextId = store.vouchers.length > 0 ? Math.max(...store.vouchers.map((v) => v.id)) + 1 : 1;
    const vchPrefix = String(company.voucher_prefix || store.settings?.prefix_settings?.voucher_prefix || 'VCH').trim().toUpperCase();
    const year = new Date().getFullYear();

    const newVoucher = {
      id: nextId,
      company_id: company.id,
      company_name: company.company_name,
      voucher_no: `${vchPrefix}-${year}-${100 + nextId}`,
      date: String(date),
      type: String(type),
      debit_ledger: String(debit_ledger),
      credit_ledger: String(credit_ledger),
      amount: numAmount,
      mode: String(mode),
      ref_no: String(ref_no || ''),
      party: String(party || ''),
      narration: String(narration || '')
    };

    store.vouchers.unshift(newVoucher);

    // Sync affected company ledger current balances & branch cash/bank immediately
    applyLedgerDelta(store.ledgers, newVoucher.debit_ledger, numAmount, true, company.id);
    applyLedgerDelta(store.ledgers, newVoucher.credit_ledger, numAmount, false, company.id);
    syncBranchCashBankFromVoucher(store, newVoucher, 1, Number(req.auth?.user?.branch_location_id || 1));

    return res.status(201).json({
      message: `Voucher ${newVoucher.voucher_no} posted under ${company.company_name}.`,
      voucher: newVoucher
    });
  } catch (err) {
    console.error('[Pledge360 Accounts] Create voucher error:', err);
    return res.status(500).json({ error: 'Failed to post voucher.' });
  }
});

// PUT /api/accounts/vouchers/:id
router.put('/vouchers/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const store = getStore();
    const vch = (store.vouchers || []).find((v) => v.id === id);
    if (!vch) return res.status(404).json({ error: 'Voucher not found.' });

    const {
      type = vch.type,
      date = vch.date,
      debit_ledger = vch.debit_ledger,
      credit_ledger = vch.credit_ledger,
      amount = vch.amount,
      mode = vch.mode,
      ref_no = vch.ref_no,
      party = vch.party,
      narration = vch.narration
    } = req.body || {};

    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      return res.status(400).json({ error: 'Voucher amount must be greater than zero.' });
    }

    // Reverse previous ledger & branch cash/bank impact before applying updated entry
    applyLedgerDelta(store.ledgers, vch.debit_ledger, -Number(vch.amount || 0), true, vch.company_id);
    applyLedgerDelta(store.ledgers, vch.credit_ledger, -Number(vch.amount || 0), false, vch.company_id);
    syncBranchCashBankFromVoucher(store, vch, -1, Number(req.auth?.user?.branch_location_id || 1));

    vch.type = String(type);
    vch.date = String(date);
    vch.debit_ledger = String(debit_ledger);
    vch.credit_ledger = String(credit_ledger);
    vch.amount = numAmount;
    vch.mode = String(mode);
    vch.ref_no = String(ref_no || '');
    vch.party = String(party || '');
    vch.narration = String(narration || '');

    applyLedgerDelta(store.ledgers, vch.debit_ledger, numAmount, true, vch.company_id);
    applyLedgerDelta(store.ledgers, vch.credit_ledger, numAmount, false, vch.company_id);
    syncBranchCashBankFromVoucher(store, vch, 1, Number(req.auth?.user?.branch_location_id || 1));

    return res.json({ message: 'Voucher updated and ledgers synchronized.', voucher: vch });
  } catch (err) {
    console.error('[Pledge360 Accounts] Update voucher error:', err);
    return res.status(500).json({ error: 'Failed to update voucher.' });
  }
});

// DELETE /api/accounts/vouchers/:id
router.delete('/vouchers/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const store = getStore();
    const idx = (store.vouchers || []).findIndex((v) => v.id === id);
    if (idx === -1) return res.status(404).json({ error: 'Voucher not found.' });

    const [removed] = store.vouchers.splice(idx, 1);
    applyLedgerDelta(store.ledgers, removed.debit_ledger, -Number(removed.amount || 0), true, removed.company_id);
    applyLedgerDelta(store.ledgers, removed.credit_ledger, -Number(removed.amount || 0), false, removed.company_id);
    syncBranchCashBankFromVoucher(store, removed, -1, Number(req.auth?.user?.branch_location_id || 1));

    return res.json({ message: 'Voucher voided and ledger balances restored.' });
  } catch (err) {
    console.error('[Pledge360 Accounts] Delete voucher error:', err);
    return res.status(500).json({ error: 'Failed to delete voucher.' });
  }
});

export default router;
