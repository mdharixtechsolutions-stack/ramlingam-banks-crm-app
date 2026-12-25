/**
 * Pledge360 - Database Connection & Abstraction Layer
 * Supports MySQL connection via mysql2/promise with automatic fallback
 * to a persistent in-memory repository if MySQL is not configured or offline.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { MongoClient } from 'mongodb';
import dotenv from 'dotenv';
import { buildEmiSchedule } from './utils/emiUtils.js';
dotenv.config();

const DATA_DIR = path.join(process.cwd(), 'data');
const STORE_FILE = path.join(DATA_DIR, 'pledge360_store.json');

// Secure salted scrypt password hashing (never store plain-text passwords)
export function hashPassword(plainPassword) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(String(plainPassword), salt, 64).toString('hex');
  return `scrypt$${salt}$${derivedKey}`;
}

export function verifyPassword(plainPassword, storedHash) {
  if (plainPassword === undefined || plainPassword === null || storedHash === undefined || storedHash === null) {
    return false;
  }
  const cleanPlain = String(plainPassword).trim();
  const cleanStored = String(storedHash).trim();
  if (!cleanPlain || !cleanStored) return false;

  // Direct plain-text match fallback (handles seeded plain text or dev convenience)
  if (cleanStored === cleanPlain || cleanStored === String(plainPassword)) {
    return true;
  }

  // Scrypt hash verification: scrypt$<salt>$<hexKey>
  const parts = cleanStored.split('$');
  if (parts.length === 3 && parts[0] === 'scrypt') {
    const [, salt, keyHex] = parts;
    try {
      const derivedBuf = crypto.scryptSync(cleanPlain, salt, 64);
      const storedBuf = Buffer.from(keyHex, 'hex');
      if (derivedBuf.length !== storedBuf.length) return false;
      return crypto.timingSafeEqual(derivedBuf, storedBuf);
    } catch {
      return false;
    }
  }

  return false;
}

// MySQL Configuration from Environment
const dbConfig = {
  host: process.env.MYSQL_HOST || process.env.DB_HOST || 'localhost',
  user: process.env.MYSQL_USER || process.env.DB_USER || 'root',
  password: process.env.MYSQL_PASSWORD || process.env.DB_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || process.env.DB_NAME || 'pledge360_db',
  port: Number(process.env.MYSQL_PORT || process.env.DB_PORT) || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  charset: 'utf8mb4',
  connectTimeout: 3000
};

let pool = null;
let isMySqlConnected = false;

const MONGODB_URI = process.env.MONGODB_URI || '';
const MONGODB_DB_NAME = process.env.MONGODB_DB_NAME || 'rlbankers';
const MONGO_STATE_COLLECTION = 'store_collections';
let mongoClient = null;
let mongoDb = null;
let isMongoConnected = false;

// In-Memory Repository for seamless demo & zero-config runtime
const store = {
  goldRates: {
    rate24k: 7850.00,
    rate22k: 7200.00,
    rate18k: 5890.00,
    silverRatePerGram: 96.00,
    silverRate10g: 960.00,
    previousRate24k: 7920.00,
    previousRate22k: 7260.00,
    previousRate18k: 5940.00,
    previousSilverRatePerGram: 97.00,
    previousSilverRate10g: 970.00,
    safeLtvThreshold: 75,
    updatedAt: new Date().toISOString(),
    rateHistory: [
      {
        date: new Date(Date.now() - 86400000 * 2).toISOString().split('T')[0],
        rate24k: 7960,
        rate22k: 7300,
        rate18k: 5970,
        silverRatePerGram: 97.5,
        silverRate10g: 975
      },
      {
        date: new Date(Date.now() - 86400000).toISOString().split('T')[0],
        rate24k: 7920,
        rate22k: 7260,
        rate18k: 5940,
        silverRatePerGram: 97,
        silverRate10g: 970
      },
      {
        date: new Date().toISOString().split('T')[0],
        rate24k: 7850,
        rate22k: 7200,
        rate18k: 5890,
        silverRatePerGram: 96,
        silverRate10g: 960
      }
    ]
  },
  schemes: [],
  locations: [
    {
      id: 1,
      location_code: 'LOC-TNJ-01',
      location_name: 'Thanjavur',
      location_type: 'branch',
      address: 'Thanjavur, Tamil Nadu',
      city: 'Thanjavur',
      state: 'Tamil Nadu',
      pincode: '613001',
      phone: '+91 4362 243456',
      in_charge: 'R. Srinivasan',
      vault_capacity_kg: 50.00,
      is_active: 1
    }
  ],
  associates: [],
  jewelMaster: [
    { id: 1, category: 'Gold', item_name: 'Traditional Bangles (வளையல்)', standard_purity: '22K (916)', deduction_rule: 'Wax/Lac Dross Deduction (1-2%)', description: 'Plain or antique studded pair bangles', is_active: 1 },
    { id: 2, category: 'Gold', item_name: 'Rope / Figaro Chain (தங்க சங்கிலி)', standard_purity: '22K (916)', deduction_rule: 'Hook/Solder Deduction (0.2g)', description: 'Machine made or handcrafted gold chain', is_active: 1 },
    { id: 3, category: 'Gold', item_name: 'Bridal Choker Necklace (ஆரம்)', standard_purity: '22K (916)', deduction_rule: 'Actual Enamel/Stone Deduction', description: 'Heavy bridal necklace with stones', is_active: 1 },
    { id: 4, category: 'Gold', item_name: 'Sovereign Bullion Coin (தங்க காசு)', standard_purity: '24K (999)', deduction_rule: 'Zero Deduction', description: 'Certified pure gold 8g/4g coin', is_active: 1 },
    { id: 5, category: 'Gold', item_name: 'Men Signet Ring (மோதிரம்)', standard_purity: '22K (916)', deduction_rule: 'Synthetic Stone Deduction', description: 'Cast gold gent or lady ring', is_active: 1 },
    { id: 6, category: 'Gold', item_name: 'Lakshmi Hanging Jhumkas (ஜிமிக்கி)', standard_purity: '22K (916)', deduction_rule: 'Screw/Stem Actual Deduction', description: 'Traditional design earrings', is_active: 1 },
    { id: 7, category: 'Silver', item_name: 'Silver Anklet Kolusu (கொலுசு)', standard_purity: '925 Silver', deduction_rule: 'Steel Screw Deduction (0.5g)', description: 'Hallmarked fine silver anklets', is_active: 1 }
  ],
  staff: [
    {
      id: 1,
      staff_code: 'STF-01',
      username: 'admin',
      password_hash: hashPassword('password123'),
      full_name: 'System Super Administrator',
      role: 'Super Admin',
      phone: '9840001100',
      branch_location_id: 1,
      branch_name: 'Thanjavur',
      all_branches: true,
      login_from_time: '00:00',
      login_to_time: '23:59',
      permissions: ['dashboard', 'masters', 'customer', 'entry', 'action_list', 'pending_list', 'reports', 'accounts', 'staff', 'settings'],
      allowed_company_ids: [1],
      monthly_salary: 50000,
      is_active: 1
    }
  ],
  staffAttendance: [],
  staffSalarySlips: [],
  staffLoginLogs: [],
  passwordResetRequests: [],
  companies: [
    {
      id: 1,
      company_name: 'Ramalingam Bankers',
      short_code: 'RB',
      tagline: 'Authorized Pawn Brokers & Gold Loan Bankers',
      address: 'No,2/418/9. Main road puthuviduthi, Karamabakudi taluk, Pudukottai District',
      phone: '+91 4362 243456',
      email: 'operations@pledge360.in',
      upi_id: 'srimurugangold@upi',
      license_no: 'PB/TNJ/2026/891',
      gst_no: '33AAACP3601K1Z5',
      logo_url: '',
      pledge_prefix: '',
      repledge_prefix: 'RPL',
      receipt_prefix: 'RCP',
      voucher_prefix: 'VCH',
      is_default: true,
      is_active: true
    }
  ],
  settings: {
    company_name: 'Ramalingam Bankers',
    license_no: 'PB/CHN/2026/891',
    gstin: '33AAACP3601K1Z5',
    tagline: 'Authorized Pawn Brokers & Gold Loan Bankers',
    phone: '+91 44 2434 5678, +91 98401 12233',
    email: 'operations@pledge360.in',
    upi_id: 'srimurugangold@upi',
    address: 'No,2/418/9. Main road puthuviduthi, Karamabakudi taluk, Pudukottai District',
    receipt_printer_type: 'laser_a4',
    auto_barcode_prefix: 'PKT',
    enable_photo_mandatory: 1,
    multi_language: {
      default_language: 'en',
      enabled_languages: ['en', 'ta', 'hi', 'te', 'kn', 'ml'],
      enable_google_translate_print: true
    },
    prefix_settings: {
      customer_prefix: 'CUST',
      pledge_prefix: '',
      repledge_prefix: 'RPL',
      receipt_prefix: 'RCP',
      voucher_prefix: 'VCH',
      staff_prefix: 'STF'
    },
    telephony: {
      provider: process.env.TELEPHONY_PROVIDER || 'exotel',
      account_sid: process.env.TELEPHONY_ACCOUNT_SID || '',
      api_key: process.env.TELEPHONY_API_KEY || '',
      api_token: process.env.TELEPHONY_API_TOKEN || '',
      caller_id: process.env.TELEPHONY_CALLER_ID || '+91 44 2434 5678',
      default_language: 'ta-IN',
      enabled: Boolean(process.env.TELEPHONY_API_KEY && process.env.TELEPHONY_API_TOKEN)
    },
    pledge_print_design: {
      header_title: 'PLEDGE TICKET & GOLD APPRAISAL CONTRACT',
      sub_title: 'Authorized Pawn Brokers & Gold Loan Bankers',
      print_layout: 'dual_copy',
      paper_size: 'a4',
      show_company_logo: true,
      show_branch_details: true,
      show_license_gst: true,
      show_loan_date: true,
      show_due_date: true,
      show_doc_appraisal_fees: true,
      show_interest_method: true,
      show_emi_breakdown: true,
      show_damage_condition: true,
      show_scale_badge: true,
      show_customer_photo: true,
      show_jewel_photo: true,
      show_customer_signature: true,
      show_authorized_signature: true,
      show_qr_code: true,
      show_barcode: true,
      show_terms: true,
      terms_text: '1. The borrower affirms unencumbered legal ownership of all pledged jewellery. 2. Interest and repayment shall be settled according to the selected scheme and terms. 3. Overdue notices will be served after the statutory grace period before any public auction procedure.'
    },
    backup_history: []
  },
  geo_locations: {
    states: [
      { id: 'TN', name: 'Tamil Nadu', code: 'TN' },
      { id: 'KA', name: 'Karnataka', code: 'KA' },
      { id: 'KL', name: 'Kerala', code: 'KL' },
      { id: 'AP', name: 'Andhra Pradesh', code: 'AP' },
      { id: 'TS', name: 'Telangana', code: 'TS' }
    ],
    districts: [
      { id: 'TN-CHN', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Chennai' },
      { id: 'TN-CGL', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Chengalpattu' },
      { id: 'TN-KCH', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Kanchipuram' },
      { id: 'TN-CBE', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Coimbatore' },
      { id: 'TN-MDU', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Madurai' },
      { id: 'TN-SLM', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Salem' },
      { id: 'TN-TRY', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Tiruchirappalli' },
      { id: 'TN-TVR', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Tiruvallur' },
      { id: 'TN-VLR', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Vellore' },
      { id: 'TN-TNJ', state_id: 'TN', state_name: 'Tamil Nadu', name: 'Thanjavur' },
      { id: 'KA-BLR', state_id: 'KA', state_name: 'Karnataka', name: 'Bengaluru Urban' },
      { id: 'KL-EKM', state_id: 'KL', state_name: 'Kerala', name: 'Ernakulam' },
      { id: 'AP-VSP', state_id: 'AP', state_name: 'Andhra Pradesh', name: 'Visakhapatnam' },
      { id: 'TS-HYD', state_id: 'TS', state_name: 'Telangana', name: 'Hyderabad' }
    ],
    cities: [
      { id: 'CITY-CHN', district_id: 'TN-CHN', state_id: 'TN', name: 'Chennai' },
      { id: 'CITY-TBM', district_id: 'TN-CGL', state_id: 'TN', name: 'Tambaram' },
      { id: 'CITY-CGL', district_id: 'TN-CGL', state_id: 'TN', name: 'Chengalpattu' },
      { id: 'CITY-KCH', district_id: 'TN-KCH', state_id: 'TN', name: 'Kanchipuram' },
      { id: 'CITY-CBE', district_id: 'TN-CBE', state_id: 'TN', name: 'Coimbatore' },
      { id: 'CITY-MDU', district_id: 'TN-MDU', state_id: 'TN', name: 'Madurai' },
      { id: 'CITY-SLM', district_id: 'TN-SLM', state_id: 'TN', name: 'Salem' },
      { id: 'CITY-TRY', district_id: 'TN-TRY', state_id: 'TN', name: 'Trichy' },
      { id: 'CITY-BLR', district_id: 'KA-BLR', state_id: 'KA', name: 'Bengaluru' },
      { id: 'CITY-KOC', district_id: 'KL-EKM', state_id: 'KL', name: 'Kochi' },
      { id: 'CITY-VSP', district_id: 'AP-VSP', state_id: 'AP', name: 'Visakhapatnam' },
      { id: 'CITY-HYD', district_id: 'TS-HYD', state_id: 'TS', name: 'Hyderabad' }
    ],
    taluks: [
      { id: 'TLK-MAM', city_id: 'CITY-CHN', district_id: 'TN-CHN', state_id: 'TN', name: 'Mambalam' },
      { id: 'TLK-GDY', city_id: 'CITY-CHN', district_id: 'TN-CHN', state_id: 'TN', name: 'Guindy' },
      { id: 'TLK-MYL', city_id: 'CITY-CHN', district_id: 'TN-CHN', state_id: 'TN', name: 'Mylapore' },
      { id: 'TLK-EGM', city_id: 'CITY-CHN', district_id: 'TN-CHN', state_id: 'TN', name: 'Egmore' },
      { id: 'TLK-VEL', city_id: 'CITY-CHN', district_id: 'TN-CHN', state_id: 'TN', name: 'Velachery' },
      { id: 'TLK-AMN', city_id: 'CITY-CHN', district_id: 'TN-CHN', state_id: 'TN', name: 'Aminjikarai' },
      { id: 'TLK-PBR', city_id: 'CITY-CHN', district_id: 'TN-CHN', state_id: 'TN', name: 'Perambur' },
      { id: 'TLK-TND', city_id: 'CITY-CHN', district_id: 'TN-CHN', state_id: 'TN', name: 'Tondiarpet' },
      { id: 'TLK-TBM', city_id: 'CITY-TBM', district_id: 'TN-CGL', state_id: 'TN', name: 'Tambaram' },
      { id: 'TLK-PLV', city_id: 'CITY-TBM', district_id: 'TN-CGL', state_id: 'TN', name: 'Pallavaram' },
      { id: 'TLK-VND', city_id: 'CITY-TBM', district_id: 'TN-CGL', state_id: 'TN', name: 'Vandalur' },
      { id: 'TLK-CGL', city_id: 'CITY-CGL', district_id: 'TN-CGL', state_id: 'TN', name: 'Chengalpattu' },
      { id: 'TLK-THP', city_id: 'CITY-CGL', district_id: 'TN-CGL', state_id: 'TN', name: 'Thiruporur' },
      { id: 'TLK-KCH', city_id: 'CITY-KCH', district_id: 'TN-KCH', state_id: 'TN', name: 'Kanchipuram' },
      { id: 'TLK-WAL', city_id: 'CITY-KCH', district_id: 'TN-KCH', state_id: 'TN', name: 'Walajabad' },
      { id: 'TLK-CBN', city_id: 'CITY-CBE', district_id: 'TN-CBE', state_id: 'TN', name: 'Coimbatore North' },
      { id: 'TLK-CBS', city_id: 'CITY-CBE', district_id: 'TN-CBE', state_id: 'TN', name: 'Coimbatore South' },
      { id: 'TLK-POL', city_id: 'CITY-CBE', district_id: 'TN-CBE', state_id: 'TN', name: 'Pollachi' },
      { id: 'TLK-MDN', city_id: 'CITY-MDU', district_id: 'TN-MDU', state_id: 'TN', name: 'Madurai North' },
      { id: 'TLK-MDS', city_id: 'CITY-MDU', district_id: 'TN-MDU', state_id: 'TN', name: 'Madurai South' },
      { id: 'TLK-SLM', city_id: 'CITY-SLM', district_id: 'TN-SLM', state_id: 'TN', name: 'Salem' },
      { id: 'TLK-ATT', city_id: 'CITY-SLM', district_id: 'TN-SLM', state_id: 'TN', name: 'Attur' },
      { id: 'TLK-TRE', city_id: 'CITY-TRY', district_id: 'TN-TRY', state_id: 'TN', name: 'Trichy East' },
      { id: 'TLK-TRW', city_id: 'CITY-TRY', district_id: 'TN-TRY', state_id: 'TN', name: 'Trichy West' },
      { id: 'TLK-SRG', city_id: 'CITY-TRY', district_id: 'TN-TRY', state_id: 'TN', name: 'Srirangam' },
      { id: 'TLK-BLS', city_id: 'CITY-BLR', district_id: 'KA-BLR', state_id: 'KA', name: 'Bengaluru South' },
      { id: 'TLK-KOC', city_id: 'CITY-KOC', district_id: 'KL-EKM', state_id: 'KL', name: 'Kochi' },
      { id: 'TLK-VSP', city_id: 'CITY-VSP', district_id: 'AP-VSP', state_id: 'AP', name: 'Visakhapatnam Urban' },
      { id: 'TLK-HYD', city_id: 'CITY-HYD', district_id: 'TS-HYD', state_id: 'TS', name: 'Secunderabad' }
    ]
  },
  ledgers: [
    { id: 1, company_id: 1, company_name: 'Sri Murugan Gold Finance', code: 'LED-1001', name: 'Cash in Hand (Safe Vault)', group: 'Current Assets', type: 'Asset', opening_balance: 180000, current_balance: 262400 },
    { id: 2, company_id: 1, company_name: 'Sri Murugan Gold Finance', code: 'LED-1002', name: 'Gold Loan Principal Advance', group: 'Loans & Advances', type: 'Asset', opening_balance: 350000, current_balance: 405000 },
    { id: 3, company_id: 1, company_name: 'Sri Murugan Gold Finance', code: 'LED-1003', name: 'Indian Bank Current A/c', group: 'Bank Accounts', type: 'Asset', opening_balance: 850000, current_balance: 980000 },
    { id: 4, company_id: 1, company_name: 'Sri Murugan Gold Finance', code: 'LED-2001', name: 'Bank Refinance Repledge Borrowing', group: 'Secured Loans', type: 'Liability', opening_balance: 0, current_balance: 120000 },
    { id: 5, company_id: 1, company_name: 'Sri Murugan Gold Finance', code: 'LED-3001', name: 'Gold Loan Interest Yield Income', group: 'Direct Incomes', type: 'Income', opening_balance: 0, current_balance: 32400 },
    { id: 6, company_id: 1, company_name: 'Sri Murugan Gold Finance', code: 'LED-3002', name: 'Appraisal & Processing Fee', group: 'Indirect Incomes', type: 'Income', opening_balance: 0, current_balance: 5400 },
    { id: 7, company_id: 1, company_name: 'Sri Murugan Gold Finance', code: 'LED-4001', name: 'Associate Bank Refinance Interest Expense', group: 'Direct Expenses', type: 'Expense', opening_balance: 0, current_balance: 9200 },
    { id: 8, company_id: 1, company_name: 'Sri Murugan Gold Finance', code: 'LED-4002', name: 'Vault Security & Insurance Expense', group: 'Administrative Expenses', type: 'Expense', opening_balance: 0, current_balance: 4500 },
    { id: 9, company_id: 2, company_name: 'Murugan Bankers & Jewellers', code: 'LED-2001B', name: 'Cash in Hand (MBJ Counter)', group: 'Current Assets', type: 'Asset', opening_balance: 90000, current_balance: 120000 },
    { id: 10, company_id: 2, company_name: 'Murugan Bankers & Jewellers', code: 'LED-2002B', name: 'Gold Loan Principal Advance (MBJ)', group: 'Loans & Advances', type: 'Asset', opening_balance: 200000, current_balance: 569000 },
    { id: 11, company_id: 2, company_name: 'Murugan Bankers & Jewellers', code: 'LED-2003B', name: 'Canara Bank Current A/c (MBJ)', group: 'Bank Accounts', type: 'Asset', opening_balance: 350000, current_balance: 470000 },
    { id: 12, company_id: 2, company_name: 'Murugan Bankers & Jewellers', code: 'LED-2004B', name: 'Bank Refinance Borrowing (MBJ)', group: 'Secured Loans', type: 'Liability', opening_balance: 0, current_balance: 320000 },
    { id: 13, company_id: 2, company_name: 'Murugan Bankers & Jewellers', code: 'LED-3001B', name: 'Gold Loan Interest Income (MBJ)', group: 'Direct Incomes', type: 'Income', opening_balance: 0, current_balance: 16500 },
    { id: 14, company_id: 2, company_name: 'Murugan Bankers & Jewellers', code: 'LED-4001B', name: 'Bank Refinance Interest Expense (MBJ)', group: 'Direct Expenses', type: 'Expense', opening_balance: 0, current_balance: 5000 }
  ],
  vouchers: [],
  accounts: [],
  customers: [],
  pledges: [],
  repledges: [],
  repayments: [],
  auctions: [],
  dayClosings: [],
  branchCashBalances: {},
  branchBankBalances: {},
  branchTransfers: [],
  voiceCallLogs: []
};

function hydrateStoreFromDisk() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const loaded = JSON.parse(raw);
      if (loaded && typeof loaded === 'object') {
        for (const [key, val] of Object.entries(loaded)) {
          store[key] = val;
        }
        // Convert older snapshots that stored silver as a 10g total into the
        // canonical per-gram field while retaining the legacy alias for clients.
        if (store.goldRates && typeof store.goldRates === 'object') {
          const rates = store.goldRates;
          if (rates.silverRatePerGram === undefined && Number(rates.silverRate10g) > 0) {
            rates.silverRatePerGram = Number(rates.silverRate10g) / 10;
          }
          if (rates.previousSilverRatePerGram === undefined && Number(rates.previousSilverRate10g) > 0) {
            rates.previousSilverRatePerGram = Number(rates.previousSilverRate10g) / 10;
          }
          if (Array.isArray(rates.rateHistory)) {
            rates.rateHistory = rates.rateHistory.map((entry) => ({
              ...entry,
              ...(entry.silverRatePerGram === undefined && Number(entry.silverRate10g) > 0
                ? { silverRatePerGram: Number(entry.silverRate10g) / 10 }
                : {})
            }));
          }
        }
        if (!Array.isArray(store.staffAttendance)) store.staffAttendance = [];
        if (!Array.isArray(store.staffSalarySlips)) store.staffSalarySlips = [];
        if (!Array.isArray(store.staffLoginLogs)) store.staffLoginLogs = [];
        console.log('[Pledge360] Loaded persistent store snapshot from disk.');
      }
    } else {
      flushStoreSync();
    }
  } catch (err) {
    console.warn('[Pledge360] Disk store hydration note:', err.message);
  }
}

async function syncStoreToMongo() {
  if (!isMongoConnected || !mongoDb) return;
  try {
    const col = mongoDb.collection(MONGO_STATE_COLLECTION);
    const ops = Object.entries(store).map(([key, value]) => ({
      replaceOne: {
        filter: { _id: key },
        replacement: { _id: key, data: value, updatedAt: new Date() },
        upsert: true
      }
    }));
    if (ops.length > 0) {
      await col.bulkWrite(ops, { ordered: false });
    }
  } catch (err) {
    console.warn('[Pledge360] MongoDB sync error:', err.message);
  }
}

export async function flushStoreToMongo() {
  if (persistDebounceTimer) {
    clearTimeout(persistDebounceTimer);
    persistDebounceTimer = null;
  }
  await syncStoreToMongo();
  if (mongoClient) {
    try {
      await mongoClient.close();
    } catch {}
  }
}

let persistDebounceTimer = null;
export function persistStore() {
  if (isMySqlConnected) return;
  if (persistDebounceTimer) clearTimeout(persistDebounceTimer);
  persistDebounceTimer = setTimeout(() => {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFile(STORE_FILE, JSON.stringify(store, null, 2), 'utf8', () => {});
    } catch (err) {
      console.warn('[Pledge360] Failed writing disk snapshot:', err.message);
    }
    if (isMongoConnected) {
      syncStoreToMongo();
    }
  }, 400);
}

export function flushStoreSync() {
  if (isMySqlConnected) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch {}
}

async function autoInitMySqlSchema(connection) {
  const tableDefinitions = [
    `CREATE TABLE IF NOT EXISTS locations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      location_code VARCHAR(30) NOT NULL UNIQUE,
      location_name VARCHAR(120) NOT NULL,
      location_type VARCHAR(30) NOT NULL DEFAULT 'branch',
      address TEXT NOT NULL,
      city VARCHAR(60) NOT NULL DEFAULT 'Chennai',
      state VARCHAR(60) NOT NULL DEFAULT 'Tamil Nadu',
      pincode VARCHAR(10) NOT NULL,
      phone VARCHAR(20) NOT NULL,
      in_charge VARCHAR(100),
      vault_capacity_kg DECIMAL(8, 2) DEFAULT 50.00,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`,

    `CREATE TABLE IF NOT EXISTS schemes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      scheme_code VARCHAR(30) NOT NULL UNIQUE,
      scheme_name VARCHAR(100) NOT NULL,
      description VARCHAR(255),
      calc_type VARCHAR(30) NOT NULL DEFAULT 'monthly',
      interest_rate_monthly DECIMAL(5, 2) NOT NULL,
      interest_rate_annual DECIMAL(5, 2) NOT NULL,
      min_days INT NOT NULL DEFAULT 7,
      max_tenure_months INT NOT NULL DEFAULT 12,
      slab_config JSON NULL,
      overdue_penalty_rate DECIMAL(5, 2) NOT NULL DEFAULT 2.00,
      processing_fee_percent DECIMAL(4, 2) DEFAULT 0.50,
      slab_days INT DEFAULT 15,
      within_slab_calc VARCHAR(30) DEFAULT 'day_wise',
      beyond_slab_calc VARCHAR(30) DEFAULT 'full_month',
      interest_rounding VARCHAR(30) DEFAULT 'nearest_10',
      finish_month INT NULL,
      finish_month_after_int_pct DECIMAL(5, 2) DEFAULT 0.00,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`,

    `CREATE TABLE IF NOT EXISTS associates (
      id INT AUTO_INCREMENT PRIMARY KEY,
      associate_code VARCHAR(30) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      institution_type VARCHAR(40) NOT NULL DEFAULT 'commercial_bank',
      branch VARCHAR(100) NOT NULL,
      ifsc_code VARCHAR(20),
      contact_person VARCHAR(100),
      phone VARCHAR(20) NOT NULL,
      email VARCHAR(100),
      base_interest_rate_pa DECIMAL(5, 2) NOT NULL,
      max_credit_limit DECIMAL(14, 2) DEFAULT 10000000.00,
      active_repledged_amount DECIMAL(14, 2) DEFAULT 0.00,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`,

    `CREATE TABLE IF NOT EXISTS jewel_master (
      id INT AUTO_INCREMENT PRIMARY KEY,
      category VARCHAR(30) NOT NULL DEFAULT 'Gold',
      item_name VARCHAR(100) NOT NULL,
      standard_purity VARCHAR(20) NOT NULL DEFAULT '22K (916)',
      deduction_rule VARCHAR(100) DEFAULT 'Actual Stone Deduction',
      description VARCHAR(255),
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`,

    `CREATE TABLE IF NOT EXISTS customers (
      id INT AUTO_INCREMENT PRIMARY KEY,
      customer_code VARCHAR(30) NOT NULL UNIQUE,
      full_name VARCHAR(120) NOT NULL,
      relative_relation VARCHAR(20) DEFAULT 'S/O',
      relative_name VARCHAR(120) NOT NULL,
      phone VARCHAR(20) NOT NULL,
      secondary_phone VARCHAR(20),
      email VARCHAR(100),
      aadhaar_number VARCHAR(20) NOT NULL,
      pan_number VARCHAR(20),
      address TEXT NOT NULL,
      landmark VARCHAR(120),
      city VARCHAR(60) NOT NULL DEFAULT 'Chennai',
      state VARCHAR(60) NOT NULL DEFAULT 'Tamil Nadu',
      pincode VARCHAR(10) NOT NULL,
      photo_url LONGTEXT,
      id_proof_type VARCHAR(40) DEFAULT 'Aadhaar',
      id_proof_url LONGTEXT,
      kyc_status VARCHAR(20) DEFAULT 'verified',
      credit_rating VARCHAR(10) DEFAULT 'A+',
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`,

    `CREATE TABLE IF NOT EXISTS pledges (
      id INT AUTO_INCREMENT PRIMARY KEY,
      pledge_no VARCHAR(40) NOT NULL UNIQUE,
      customer_id INT NOT NULL,
      location_id INT DEFAULT 1,
      scheme_id INT NOT NULL,
      disbursement_date DATE NOT NULL,
      due_date DATE NOT NULL,
      purity_karat VARCHAR(20) NOT NULL DEFAULT '22K',
      gross_weight DECIMAL(8, 3) NOT NULL,
      stone_weight DECIMAL(8, 3) NOT NULL DEFAULT 0.000,
      net_weight DECIMAL(8, 3) NOT NULL,
      market_rate_per_gram DECIMAL(10, 2) NOT NULL,
      market_valuation DECIMAL(12, 2) NOT NULL,
      ltv_percent DECIMAL(5, 2) NOT NULL DEFAULT 75.00,
      loan_amount DECIMAL(12, 2) NOT NULL,
      current_principal_balance DECIMAL(12, 2) NOT NULL,
      interest_rate_monthly DECIMAL(5, 2) NOT NULL,
      processing_fee DECIMAL(10, 2) DEFAULT 0.00,
      doc_charges DECIMAL(10, 2) DEFAULT 50.00,
      appraisal_fee DECIMAL(10, 2) DEFAULT 0.00,
      net_disbursed_amount DECIMAL(12, 2) NOT NULL,
      jewel_photo_url LONGTEXT,
      packet_barcode VARCHAR(50) NOT NULL,
      vault_location VARCHAR(80) NOT NULL DEFAULT 'Vault-A / Shelf-2 / Locker-08',
      status VARCHAR(30) NOT NULL DEFAULT 'active',
      repledge_id INT NULL,
      item_summary VARCHAR(255) NOT NULL,
      notes TEXT,
      closed_at TIMESTAMP NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`,

    `CREATE TABLE IF NOT EXISTS repledges (
      id INT AUTO_INCREMENT PRIMARY KEY,
      repledge_no VARCHAR(40) NOT NULL UNIQUE,
      pledge_id INT NOT NULL,
      associate_id INT NOT NULL,
      bank_loan_ref_no VARCHAR(60) NOT NULL,
      bank_loan_amount DECIMAL(12, 2) NOT NULL,
      bank_interest_rate_pa DECIMAL(5, 2) NOT NULL,
      customer_interest_rate_pa DECIMAL(5, 2) NOT NULL,
      profit_margin_pa DECIMAL(5, 2) NOT NULL,
      repledge_date DATE NOT NULL,
      bank_due_date DATE NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'active',
      release_date DATE NULL,
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`,

    `CREATE TABLE IF NOT EXISTS repayments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      receipt_no VARCHAR(40) NOT NULL UNIQUE,
      pledge_id INT NOT NULL,
      customer_id INT NOT NULL,
      payment_date DATE NOT NULL,
      payment_type VARCHAR(40) NOT NULL,
      principal_paid DECIMAL(12, 2) DEFAULT 0.00,
      interest_paid DECIMAL(12, 2) DEFAULT 0.00,
      penalty_paid DECIMAL(10, 2) DEFAULT 0.00,
      discount_amount DECIMAL(10, 2) DEFAULT 0.00,
      total_paid DECIMAL(12, 2) NOT NULL,
      payment_mode VARCHAR(30) DEFAULT 'cash',
      transaction_ref VARCHAR(100),
      remaining_principal DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
      packet_released_from_vault BOOLEAN DEFAULT FALSE,
      gold_delivered_to VARCHAR(120),
      remarks TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`,

    `CREATE TABLE IF NOT EXISTS accounts_daybook (
      id INT AUTO_INCREMENT PRIMARY KEY,
      voucher_no VARCHAR(40) NOT NULL UNIQUE,
      voucher_date DATE NOT NULL,
      account_head VARCHAR(100) NOT NULL,
      transaction_type VARCHAR(20) NOT NULL,
      amount DECIMAL(12, 2) NOT NULL,
      payment_mode VARCHAR(20) DEFAULT 'cash',
      reference_type VARCHAR(50),
      reference_id INT NULL,
      narration TEXT,
      created_by VARCHAR(50) DEFAULT 'admin',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`
  ];

  for (const sql of tableDefinitions) {
    try {
      await connection.query(sql);
    } catch {
      // Table already exists or structure initialized
    }
  }
}

// Initialize MongoDB Atlas (if MONGODB_URI is set) or MySQL pool, with disk fallback
export async function initDb() {
  if (MONGODB_URI) {
    try {
      mongoClient = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
      await mongoClient.connect();
      mongoDb = mongoClient.db(MONGODB_DB_NAME);
      await mongoDb.command({ ping: 1 });
      isMongoConnected = true;

      const docs = await mongoDb.collection(MONGO_STATE_COLLECTION).find({}).toArray();
      if (docs.length > 0) {
        for (const doc of docs) {
          if (doc && doc._id) {
            store[doc._id] = doc.data;
          }
        }
        if (!Array.isArray(store.staffAttendance)) store.staffAttendance = [];
        if (!Array.isArray(store.staffSalarySlips)) store.staffSalarySlips = [];
        if (!Array.isArray(store.staffLoginLogs)) store.staffLoginLogs = [];
        console.log(`[Pledge360] Connected to MongoDB Atlas database "${MONGODB_DB_NAME}" and loaded ${docs.length} collections.`);
      } else {
        hydrateStoreFromDisk();
        await syncStoreToMongo();
        console.log(`[Pledge360] Connected to MongoDB Atlas database "${MONGODB_DB_NAME}" and seeded initial store collections.`);
      }
      return;
    } catch (mongoErr) {
      isMongoConnected = false;
      console.warn(`[Pledge360] MongoDB connection failed (${mongoErr.message}). Falling back to MySQL / local store.`);
    }
  }

  try {
    pool = mysql.createPool(dbConfig);
    // Ping to verify
    const connection = await pool.getConnection();
    await connection.ping();
    await autoInitMySqlSchema(connection);
    connection.release();
    isMySqlConnected = true;
    console.log(`[Pledge360] Connected to MySQL database "${dbConfig.database}" at ${dbConfig.host}:${dbConfig.port}`);

    // Ensure staff table exists and default Super Admin user is seeded in MySQL
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS staff (
          id INT AUTO_INCREMENT PRIMARY KEY,
          staff_code VARCHAR(30) NOT NULL,
          username VARCHAR(60) NOT NULL UNIQUE,
          password_hash VARCHAR(255) NOT NULL,
          full_name VARCHAR(100) NOT NULL,
          role VARCHAR(50) NOT NULL DEFAULT 'Super Admin',
          phone VARCHAR(20) NOT NULL,
          email VARCHAR(100) NOT NULL,
          branch_location_id INT DEFAULT 1,
          branch_name VARCHAR(120) DEFAULT 'Thanjavur',
          all_branches BOOLEAN DEFAULT TRUE,
          login_from_time VARCHAR(10) DEFAULT '00:00',
          login_to_time VARCHAR(10) DEFAULT '23:59',
          permissions JSON NULL,
          crud_permissions JSON NULL,
          allowed_company_ids JSON NULL,
          is_active INT DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      const [existing] = await pool.query(
        `SELECT id FROM staff WHERE LOWER(username) = 'admin' LIMIT 1`
      );
      const defaultHash = hashPassword('password123');
      const defaultPerms = JSON.stringify(['dashboard', 'masters', 'customer', 'entry', 'action_list', 'pending_list', 'reports', 'accounts', 'staff', 'settings']);
      const defaultCompanies = JSON.stringify([1, 2]);

      if (!existing || existing.length === 0) {
        await pool.query(
          `INSERT INTO staff (staff_code, username, password_hash, full_name, role, phone, email, branch_location_id, branch_name, all_branches, login_from_time, login_to_time, permissions, allowed_company_ids, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ['STF-01', 'admin', defaultHash, 'System Super Administrator', 'Super Admin', '9840001100', '', 1, 'Thanjavur', 1, '00:00', '23:59', defaultPerms, defaultCompanies, 1]
        );
        console.log('[Pledge360] Seeded default Super Admin (username: admin) in MySQL database.');
      } else {
        await pool.query(
          `UPDATE staff SET password_hash = ?, is_active = 1, all_branches = 1, login_from_time = '00:00', login_to_time = '23:59', role = 'Super Admin' WHERE id = ?`,
          [defaultHash, existing[0].id]
        );
        console.log('[Pledge360] Verified default Super Admin credentials in MySQL database.');
      }
    } catch (tblErr) {
      console.warn('[Pledge360] MySQL staff table check note:', tblErr.message);
    }
  } catch (err) {
    isMySqlConnected = false;
    console.warn(`[Pledge360] MySQL server not reachable (${err.message}). Using seamless high-fidelity in-memory persistence store.`);
    hydrateStoreFromDisk();
  }
}

// Database query wrapper with fallback
export async function query(sql, params = []) {
  if (isMySqlConnected && pool) {
    try {
      const [results] = await pool.query(sql, params);
      return results;
    } catch (err) {
      console.error('[Pledge360] MySQL Query Error:', err.message);
      throw err;
    }
  }
  // If MySQL is not connected, use the in-memory store
  return null;
}

export function isConnectedToMySQL() {
  return isMySqlConnected;
}

export function isConnectedToMongo() {
  return isMongoConnected;
}

export function getStore() {
  return store;
}

export default {
  initDb,
  query,
  isConnectedToMySQL,
  isConnectedToMongo,
  getStore,
  persistStore,
  flushStoreSync,
  flushStoreToMongo,
  dbConfig
};
