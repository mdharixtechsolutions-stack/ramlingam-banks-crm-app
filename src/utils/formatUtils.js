/**
 * Pledge360 - Formatting Utilities
 * Defensive helpers for currency, dates, grams, and phone numbers.
 */

/**
 * Formats a number to Indian Rupee notation (₹X,XX,XXX).
 * Returns '₹0' if input is null or undefined.
 */
export function formatINR(val) {
  const num = Math.round(Number(val) || 0);
  return `₹${num.toLocaleString('en-IN')}`;
}

/**
 * Formats gold weight with 3 decimal precision (e.g. '12.450g').
 */
export function formatGrams(val) {
  const num = Number(val) || 0;
  return `${num.toFixed(3)}g`;
}

/**
 * Formats an ISO date string (or DD/MM/YYYY) to Indian standard DD/MM/YYYY.
 */
export function formatDate(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return '-';
  const trimmed = isoStr.trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) return trimmed;
  const clean = trimmed.split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean;
}

/**
 * Parses a DD/MM/YYYY or YYYY-MM-DD date string into ISO YYYY-MM-DD, or returns '' if invalid.
 */
export function parseDateToISO(input) {
  if (!input || typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const iso = trimmed.slice(0, 10);
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return iso;
    }
    return '';
  }
  const ddmmyyyy = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (ddmmyyyy) {
    const d = Number(ddmmyyyy[1]);
    const m = Number(ddmmyyyy[2]);
    const y = Number(ddmmyyyy[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

/**
 * Auto-formats numeric input as DD/MM/YYYY while typing.
 */
export function maskDDMMYYYY(raw) {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/**
 * Formats 10-digit mobile number with +91 prefix.
 */
export function formatPhone(phone) {
  const clean = String(phone || '').replace(/\D/g, '');
  if (clean.length === 10) {
    return `+91 ${clean.slice(0, 5)} ${clean.slice(5)}`;
  }
  return phone || '-';
}

/**
 * Formats signed variance currency (+₹1,200 or -₹800).
 */
export function formatSignedCurrency(val) {
  const num = Math.round(Number(val) || 0);
  if (num > 0) return `+₹${num.toLocaleString('en-IN')}`;
  if (num < 0) return `-₹${Math.abs(num).toLocaleString('en-IN')}`;
  return '₹0';
}
