import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  Search,
  CreditCard,
  Building2,
  Users,
  FileSpreadsheet,
  Filter,
  Phone,
  Mail,
  MapPin,
  Calendar,
  ExternalLink,
  CheckCircle2,
  Download,
  X,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  Briefcase,
  ShieldCheck,
  ArrowUpDown,
  Image as ImageIcon,
  Pencil,
  Trash2
} from 'lucide-react';
import { apiFetch } from '../utils/api';
import toast from 'react-hot-toast';
import AddTransactionModal from '../components/AddTransactionModal';

// Settlement channels configured in treasury - strictly the 6 Accounts + Cash & Other
const SETTLEMENT_CHANNELS = [
  'All Channels',
  'Kalpana BOI',
  'Kalpana PNB',
  'Babita AU',
  'Hari Mohan BOB',
  'FT HDFC',
  'Pratyush SBI',
  'Cash',
  'Other'
];

const OUTFLOW_CHANNELS = SETTLEMENT_CHANNELS;

const KNOWN_ACCOUNTS = [
  'Kalpana BOI',
  'Kalpana PNB',
  'Babita AU',
  'Hari Mohan BOB',
  'FT HDFC',
  'Pratyush SBI',
  'Cash'
];

function formatDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function normalizeMode(mode) {
  if (!mode) return 'Other';
  const m = mode.trim();
  const lower = m.toLowerCase();
  if (lower.includes('kalpana') && lower.includes('boi')) return 'Kalpana BOI';
  if (lower.includes('kalpana') && lower.includes('pnb')) return 'Kalpana PNB';
  if (lower.includes('babita')) return 'Babita AU';
  if (lower.includes('hari') || lower.includes('mohan')) return 'Hari Mohan BOB';
  if (lower.includes('hdfc')) return 'FT HDFC';
  if (lower.includes('pratyush') || lower.includes('sbi')) return 'Pratyush SBI';
  if (lower.includes('cash')) return 'Cash';
  if (lower === 'account') return 'Other';
  return m;
}

function resolveAccount(mode) {
  const norm = normalizeMode(mode);
  if (KNOWN_ACCOUNTS.includes(norm)) return norm;
  return 'Other';
}

function formatNetINR(amount) {
  const n = Math.round(Number(amount) || 0);
  const formatted = Math.abs(n).toLocaleString('en-IN');
  if (n > 0) return `+₹${formatted}`;
  if (n < 0) return `-₹${formatted}`;
  return `₹0`;
}

function formatKiloINR(amount) {
  const n = Math.round(Number(amount) || 0);
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  const k = Math.round(Math.abs(n) / 1000);
  return `${sign}₹${k}k`;
}

function getLiveOutflowDirection(paymentTo) {
  return ['Traveller', 'Traveler'].includes(paymentTo)
    ? 'COMPANY_TO_TRAVELLER'
    : 'COMPANY_TO_SUPPLIER';
}

function escapeCsvCell(value, formulaSafe = false) {
  let text = value == null ? '' : String(value);
  if (formulaSafe && /^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

export default function FullTransactionsPage({ selectedMonth: propMonth, selectedYear: propYear }) {
  const navigate = useNavigate();
  const outletCtx = useOutletContext() || {};
  const now = new Date();
  const selectedMonth = propMonth || outletCtx.selectedMonth || now.getMonth() + 1;
  const selectedYear = propYear || outletCtx.selectedYear || now.getFullYear();

  // Tab: 'INFLOW' (Cash Inflow) | 'OUTFLOW' (Cash Outflow)
  const [activeTab, setActiveTab] = useState('INFLOW');
  // Time scope: 'MONTH' | 'ALL_TIME' (defaults to active selected month so month selector works as expected)
  const [timeScope, setTimeScope] = useState('MONTH');
  // Selected payment mode channel
  const [selectedChannel, setSelectedChannel] = useState('All Channels');
  // Inflow flow classification filter: 'ALL' | 'TRAVELLER_TO_COMPANY' | 'SUPPLIER_TO_COMPANY' | 'MANUAL'
  const [inflowFlowFilter, setInflowFlowFilter] = useState('ALL');
  // Outflow flow classification filter: 'ALL' | 'COMPANY_TO_SUPPLIER' | 'COMPANY_TO_TRAVELLER' | 'MANUAL'
  const [outflowFlowFilter, setOutflowFlowFilter] = useState('ALL');
  // Search query
  const [searchQuery, setSearchQuery] = useState('');
  // Sort field: 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc' | 'name_asc'
  const [sortBy, setSortBy] = useState('date_desc');
  // Expanded row IDs
  const [expandedIds, setExpandedIds] = useState(new Set());
  // Copied item ID
  const [copiedId, setCopiedId] = useState(null);
  // Screenshot preview modal
  const [activeScreenshot, setActiveScreenshot] = useState(null); // { url, title }
  // Description detail modal for manual entries
  const [activeDescription, setActiveDescription] = useState(null);
  // Edit & delete state for manual transactions
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  // Data states
  const [inflows, setInflows] = useState([]);
  const [manualTx, setManualTx] = useState([]);
  const [outflows, setOutflows] = useState([]);
  const [loading, setLoading] = useState(true);

  const openManualScreenshot = async (transactionId, title) => {
    try {
      const { screenshot } = await apiFetch(`/transactions/${transactionId}/screenshot`);
      setActiveScreenshot({ url: screenshot, title });
    } catch (err) {
      toast.error(err.message || 'Failed to load screenshot');
    }
  };

  // Auto-switch to MONTH scope whenever user changes month/year in header
  useEffect(() => {
    setTimeScope('MONTH');
  }, [selectedMonth, selectedYear]);

  // Request sequence ref & abort controller ref to prevent obsolete requests from overwriting state
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);

  // Load data
  const loadTransactions = useCallback(async () => {
    // Cancel prior in-flight request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++requestSeqRef.current;

    setLoading(true);
    try {
      const isMonth = timeScope === 'MONTH';
      const monthQuery = isMonth ? `?month=${selectedMonth}&year=${selectedYear}` : '';
      const manualLimit = isMonth ? 500 : 1000;
      const manualParams = new URLSearchParams({ limit: String(manualLimit) });
      if (isMonth) {
        manualParams.set('month', String(selectedMonth));
        manualParams.set('year', String(selectedYear));
      }

      const [inflowsRes, firstManualRes, outflowsRes] = await Promise.all([
        apiFetch(`/transactions/live-inflows${monthQuery}`, { signal: controller.signal }),
        apiFetch(`/transactions?${manualParams.toString()}`, { signal: controller.signal }),
        apiFetch(`/transactions/live-outflows${monthQuery}`, { signal: controller.signal })
      ]);

      const manualTransactions = [...(firstManualRes.transactions || [])];
      const totalPages = Number(firstManualRes.totalPages) || 1;
      for (let startPage = 2; startPage <= totalPages; startPage += 10) {
        const pageNumbers = Array.from(
          { length: Math.min(10, totalPages - startPage + 1) },
          (_, index) => startPage + index
        );
        const pageResponses = await Promise.all(pageNumbers.map((page) => {
          const params = new URLSearchParams(manualParams);
          params.set('page', String(page));
          return apiFetch(`/transactions?${params.toString()}`, { signal: controller.signal });
        }));
        pageResponses.forEach((response) => manualTransactions.push(...(response.transactions || [])));
      }

      // Commit results only if this request is still the latest one
      if (seq === requestSeqRef.current) {
        setInflows(inflowsRes.inflows || []);
        setManualTx(manualTransactions);
        setOutflows(outflowsRes.outflows || []);
      }
    } catch (err) {
      if (err.name === 'AbortError' || controller.signal.aborted) {
        return; // Obsolete request aborted; ignore silently
      }
      if (seq === requestSeqRef.current) {
        console.error('Failed to load full transactions:', err);
        toast.error('Failed to load transaction ledger');
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [timeScope, selectedMonth, selectedYear]);

  useEffect(() => {
    loadTransactions();
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [loadTransactions]);

  // Toggle row expansion
  const toggleExpand = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Copy to clipboard helper
  const copyText = (text, id) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success(`Copied: ${text}`, { id: 'copy-toast', duration: 1500 });
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Helper to check if a date string falls inside the active selected month & year (UTC calendar)
  const matchesSelectedMonth = (dateStr) => {
    if (!dateStr) return false;
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return false;
    return d.getUTCMonth() + 1 === Number(selectedMonth) && d.getUTCFullYear() === Number(selectedYear);
  };

  // Scoped count helpers for tab badges
  const displayedInflowsCount = useMemo(() => {
    const manualInflows = manualTx.filter((t) => t.type === 'INFLOW');
    if (timeScope !== 'MONTH') return inflows.length + manualInflows.length;
    return inflows.filter((b) => matchesSelectedMonth(b.paymentDate)).length
      + manualInflows.filter((t) => matchesSelectedMonth(t.date)).length;
  }, [inflows, manualTx, timeScope, selectedMonth, selectedYear]);

  const displayedOutflowsCount = useMemo(() => {
    const manualOutflows = manualTx.filter((t) => t.type === 'OUTFLOW');
    if (timeScope !== 'MONTH') return outflows.length + manualOutflows.length;
    return outflows.filter((s) => matchesSelectedMonth(s.date)).length
      + manualOutflows.filter((t) => matchesSelectedMonth(t.date)).length;
  }, [outflows, manualTx, timeScope, selectedMonth, selectedYear]);

  // 1. Unified Account Metrics (Inflow, Outflow, Net Volume = Inflow - Outflow)
  const accountMetrics = useMemo(() => {
    const map = {};
    SETTLEMENT_CHANNELS.forEach((ch) => {
      map[ch] = {
        inflowCount: 0,
        inflowAmount: 0,
        outflowCount: 0,
        outflowAmount: 0,
        netVolume: 0,
        toSupplierAmount: 0,
        toSupplierCount: 0,
        toTravellerAmount: 0,
        toTravellerCount: 0
      };
    });

    // Scoped Inflows (Live BMS Inflows + Manual Inflow Transactions)
    const scopedInflows = timeScope === 'MONTH'
      ? inflows.filter((item) => matchesSelectedMonth(item.paymentDate))
      : inflows;
    const scopedManualInflows = timeScope === 'MONTH'
      ? manualTx.filter((t) => t.type === 'INFLOW' && matchesSelectedMonth(t.date))
      : manualTx.filter((t) => t.type === 'INFLOW');

    const allInflowList = [
      ...scopedInflows.map((b) => ({ paymentMode: b.paymentMode, amount: Number(b.amountPaid || 0) })),
      ...scopedManualInflows.map((m) => ({ paymentMode: m.paymentMode, amount: Number(m.amount || 0) }))
    ];

    allInflowList.forEach((item) => {
      const acct = resolveAccount(item.paymentMode);
      const amt = item.amount;

      map['All Channels'].inflowCount += 1;
      map['All Channels'].inflowAmount += amt;

      const targetKey = map[acct] ? acct : 'Other';
      map[targetKey].inflowCount += 1;
      map[targetKey].inflowAmount += amt;
    });

    // Scoped Outflows (Live BMS Supplier Outflows + Manual Outflow Transactions)
    const scopedOutflows = timeScope === 'MONTH'
      ? outflows.filter((item) => matchesSelectedMonth(item.date))
      : outflows;
    const scopedManualOutflows = timeScope === 'MONTH'
      ? manualTx.filter((t) => t.type === 'OUTFLOW' && matchesSelectedMonth(t.date))
      : manualTx.filter((t) => t.type === 'OUTFLOW');

    const allOutflowList = [
      ...scopedOutflows.map((s) => ({
        paymentMode: s.paymentMode,
        amount: Number(s.amount || 0),
        flowDirection: getLiveOutflowDirection(s.paymentTo)
      })),
      ...scopedManualOutflows.map((m) => ({
        paymentMode: m.paymentMode,
        amount: Number(m.amount || 0),
        flowDirection: m.flowDirection || (m.category === 'COMPANY_TO_TRAVELLER' ? 'COMPANY_TO_TRAVELLER' : 'COMPANY_TO_SUPPLIER')
      }))
    ];

    allOutflowList.forEach((item) => {
      const acct = resolveAccount(item.paymentMode);
      const amt = item.amount;

      map['All Channels'].outflowCount += 1;
      map['All Channels'].outflowAmount += amt;

      if (item.flowDirection === 'COMPANY_TO_TRAVELLER') {
        map['All Channels'].toTravellerCount += 1;
        map['All Channels'].toTravellerAmount += amt;
      } else {
        map['All Channels'].toSupplierCount += 1;
        map['All Channels'].toSupplierAmount += amt;
      }

      const targetKey = map[acct] ? acct : 'Other';
      map[targetKey].outflowCount += 1;
      map[targetKey].outflowAmount += amt;

      if (item.flowDirection === 'COMPANY_TO_TRAVELLER') {
        map[targetKey].toTravellerCount += 1;
        map[targetKey].toTravellerAmount += amt;
      } else {
        map[targetKey].toSupplierCount += 1;
        map[targetKey].toSupplierAmount += amt;
      }
    });

    // Net Volume = Inflow - Outflow for each account & overall
    SETTLEMENT_CHANNELS.forEach((ch) => {
      map[ch].netVolume = map[ch].inflowAmount - map[ch].outflowAmount;
    });

    return map;
  }, [inflows, outflows, manualTx, timeScope, selectedMonth, selectedYear]);

  // Backward compatibility aliases
  const channelStats = useMemo(() => {
    const stats = {};
    SETTLEMENT_CHANNELS.forEach((ch) => {
      stats[ch] = {
        count: accountMetrics[ch]?.inflowCount || 0,
        totalAmount: accountMetrics[ch]?.inflowAmount || 0,
        netVolume: accountMetrics[ch]?.netVolume || 0
      };
    });
    return stats;
  }, [accountMetrics]);

  const outflowChannelStats = useMemo(() => {
    const stats = {};
    OUTFLOW_CHANNELS.forEach((ch) => {
      stats[ch] = {
        count: accountMetrics[ch]?.outflowCount || 0,
        totalAmount: accountMetrics[ch]?.outflowAmount || 0,
        netVolume: accountMetrics[ch]?.netVolume || 0
      };
    });
    return stats;
  }, [accountMetrics]);

  const activeAccountMetrics = accountMetrics[selectedChannel] || accountMetrics['All Channels'];

  // 2. Filtered & Sorted Bookings
  const filteredBookings = useMemo(() => {
    let list = inflows.filter((b) => {
      // Month scope check
      if (timeScope === 'MONTH' && !matchesSelectedMonth(b.paymentDate)) {
        return false;
      }

      // Channel filter
      if (selectedChannel !== 'All Channels') {
        const norm = resolveAccount(b.paymentMode);
        if (norm !== selectedChannel) {
          return false;
        }
      }

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const name = (b.travellerName || '').toLowerCase();
        const phone = (b.travellerPhone || '').toLowerCase();
        const email = (b.travellerEmail || '').toLowerCase();
        const bookingId = (b.bookingId || '').toLowerCase();
        const payId = (b.paymentId || '').toString().toLowerCase();
        const txnId = (b.bookingTransactionId || '').toString().toLowerCase();
        const loc = (b.location || '').toLowerCase();
        const pkg = (b.packageName || '').toLowerCase();
        const agent = (b.addedBy || b.assignedTo || '').toLowerCase();
        const mode = (b.paymentMode || '').toLowerCase();

        return (
          name.includes(q) ||
          phone.includes(q) ||
          email.includes(q) ||
          bookingId.includes(q) ||
          payId.includes(q) ||
          txnId.includes(q) ||
          loc.includes(q) ||
          pkg.includes(q) ||
          agent.includes(q) ||
          mode.includes(q)
        );
      }

      return true;
    });

    // Sorting
    list.sort((a, b) => {
      if (sortBy === 'date_desc') return new Date(b.paymentDate) - new Date(a.paymentDate);
      if (sortBy === 'date_asc') return new Date(a.paymentDate) - new Date(b.paymentDate);
      if (sortBy === 'amount_desc') return Number(b.amountPaid || 0) - Number(a.amountPaid || 0);
      if (sortBy === 'amount_asc') return Number(a.amountPaid || 0) - Number(b.amountPaid || 0);
      if (sortBy === 'name_asc') return (a.travellerName || '').localeCompare(b.travellerName || '');
      return 0;
    });

    return list;
  }, [inflows, timeScope, selectedMonth, selectedYear, selectedChannel, searchQuery, sortBy]);

  // 3. Filtered Manual entries
  const filteredManual = useMemo(() => {
    return manualTx.filter((t) => {
      if (timeScope === 'MONTH' && !matchesSelectedMonth(t.date)) {
        return false;
      }
      if (selectedChannel !== 'All Channels') {
        const norm = resolveAccount(t.paymentMode);
        if (norm !== selectedChannel) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const desc = (t.description || '').toLowerCase();
        const ref = (t.referenceNumber || '').toLowerCase();
        const cat = (t.category || '').toLowerCase();
        const mode = (t.paymentMode || '').toLowerCase();
        return desc.includes(q) || ref.includes(q) || cat.includes(q) || mode.includes(q);
      }
      return true;
    });
  }, [manualTx, timeScope, selectedMonth, selectedYear, selectedChannel, searchQuery]);

  const mergedInflows = useMemo(() => {
    // BMS booking payments = Traveller to Company (status VERIFIED/PAID, already filtered by backend)
    const bmsRows = filteredBookings.map((b) => ({
      ...b,
      _rowKey: `bms-${b._id || b.paymentId}`,
      transactionId: b.bookingTransactionId || '—',
      flowDirection: 'TRAVELLER_TO_COMPANY',
      _isManual: false,
    }));

    // Manual inflows: Supplier to Company OR general Manual
    const manualInflowRows = filteredManual
      .filter((t) => t.type === 'INFLOW')
      .map((t) => {
        const flow = t.flowDirection === 'SUPPLIER_TO_COMPANY' || t.category === 'SUPPLIER_TO_COMPANY'
          ? 'SUPPLIER_TO_COMPANY'
          : t.flowDirection === 'TRAVELLER_TO_COMPANY' || t.category === 'TRAVELLER_TO_COMPANY'
            ? 'TRAVELLER_TO_COMPANY'
            : 'MANUAL';
        return {
          ...t,
          _rowKey: `manual-${t._id}`,
          _id: `manual-${t._id}`,
          transactionId: t.referenceNumber || '—',
          paymentId: t._id ? String(t._id).slice(-8).toUpperCase() : '—',
          paymentDate: t.date,
          amountPaid: t.amount,
          attachment: '',
          screenshotTransactionId: t.hasScreenshot ? t._id : null,
          flowDirection: flow,
          _isManual: true,
          _manualTx: t,
        };
      });

    const rows = [...bmsRows, ...manualInflowRows];
    rows.sort((a, b) => {
      if (sortBy === 'date_desc') return new Date(b.paymentDate) - new Date(a.paymentDate);
      if (sortBy === 'date_asc') return new Date(a.paymentDate) - new Date(b.paymentDate);
      if (sortBy === 'amount_desc') return Number(b.amountPaid || 0) - Number(a.amountPaid || 0);
      if (sortBy === 'amount_asc') return Number(a.amountPaid || 0) - Number(b.amountPaid || 0);
      if (sortBy === 'name_asc') return (a.travellerName || a.description || '').localeCompare(b.travellerName || b.description || '');
      return 0;
    });
    return rows;
  }, [filteredBookings, filteredManual, sortBy]);

  // Inflow metrics by flow type
  const inflowMetrics = useMemo(() => {
    let travellerToCompanyTotal = 0, travellerToCompanyCount = 0;
    let supplierToCompanyTotal = 0, supplierToCompanyCount = 0;
    let manualTotal = 0, manualCount = 0;

    mergedInflows.forEach((row) => {
      const amt = Number(row.amountPaid || 0);
      if (row.flowDirection === 'TRAVELLER_TO_COMPANY') {
        travellerToCompanyTotal += amt;
        travellerToCompanyCount += 1;
      } else if (row.flowDirection === 'SUPPLIER_TO_COMPANY') {
        supplierToCompanyTotal += amt;
        supplierToCompanyCount += 1;
      } else {
        manualTotal += amt;
        manualCount += 1;
      }
    });

    return {
      totalAmount: travellerToCompanyTotal + supplierToCompanyTotal + manualTotal,
      totalCount: mergedInflows.length,
      travellerToCompanyTotal, travellerToCompanyCount,
      supplierToCompanyTotal, supplierToCompanyCount,
      manualTotal, manualCount,
    };
  }, [mergedInflows]);

  // Rows visible after the inflow flow filter
  const displayedInflowRows = useMemo(() => {
    if (inflowFlowFilter === 'ALL') return mergedInflows;
    return mergedInflows.filter((r) => r.flowDirection === inflowFlowFilter);
  }, [mergedInflows, inflowFlowFilter]);

  // 4. Filtered Suppliers
  const filteredSuppliers = useMemo(() => {
    return outflows.filter((s) => {
      if (timeScope === 'MONTH' && !matchesSelectedMonth(s.date)) {
        return false;
      }
      if (selectedChannel !== 'All Channels') {
        const norm = resolveAccount(s.paymentMode);
        if (norm !== selectedChannel) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const name = (s.supplierName || '').toLowerCase();
        const id = (s.supplierId || '').toLowerCase();
        const bId = (s.bookingId || '').toLowerCase();
        const city = (s.city || '').toLowerCase();
        const paymentId = (s.paymentId || '').toString().toLowerCase();
        const txnId = (s.bookingTransactionId || '').toString().toLowerCase();
        const category = (s.category || '').toLowerCase();
        const mode = (s.paymentMode || '').toLowerCase();
        return name.includes(q) || id.includes(q) || bId.includes(q) || city.includes(q) || paymentId.includes(q) || txnId.includes(q) || category.includes(q) || mode.includes(q);
      }
      return true;
    });
  }, [outflows, timeScope, selectedMonth, selectedYear, selectedChannel, searchQuery]);

  // 5. Merged supplier payments and manual outflows
  const allOutflowRows = useMemo(() => {
    const supplierRows = filteredSuppliers.map((s) => ({
      _key: `sup-${s._id || s.supplierId}`,
      bookingId: s.bookingId || '—',
      transactionId: s.bookingTransactionId || '—',
      paymentId: s.paymentId || '—',
      category: s.category || 'OTHERS',
      date: s.date,
      amount: s.amount || 0,
      account: resolveAccount(s.paymentMode),
      attachment: s.attachment || '',
      entryType: getLiveOutflowDirection(s.paymentTo),
      _isManual: false,
    }));

    const manualOutRows = filteredManual
      .filter((t) => t.type === 'OUTFLOW')
      .map((t) => {
        return {
          _key: `man-${t._id}`,
          bookingId: '—',
          description: t.description || '',
          transactionId: t.referenceNumber || '—',
          paymentId: t._id ? String(t._id).slice(-8).toUpperCase() : '—',
          category: t.category || 'OTHERS',
          date: t.date,
          amount: t.amount || 0,
          account: resolveAccount(t.paymentMode),
          attachment: '',
          screenshotTransactionId: t.hasScreenshot ? t._id : null,
          entryType: t.flowDirection || (t.category === 'COMPANY_TO_TRAVELLER'
            ? 'COMPANY_TO_TRAVELLER'
            : t.flowDirection === 'COMPANY_TO_SUPPLIER'
              ? 'COMPANY_TO_SUPPLIER'
              : 'MANUAL'),
          _isManual: true,
          _manualTx: t,
        };
      });

    const rows = [...supplierRows, ...manualOutRows];
    rows.sort((a, b) => {
      if (sortBy === 'date_desc') return new Date(b.date) - new Date(a.date);
      if (sortBy === 'date_asc') return new Date(a.date) - new Date(b.date);
      if (sortBy === 'amount_desc') return Number(b.amount || 0) - Number(a.amount || 0);
      if (sortBy === 'amount_asc') return Number(a.amount || 0) - Number(b.amount || 0);
      return new Date(b.date) - new Date(a.date);
    });
    return rows;
  }, [filteredSuppliers, filteredManual, sortBy]);

  const outflowMetrics = useMemo(() => {
    let companyToSupplierCount = 0;
    let companyToTravellerCount = 0;
    let manualCount = 0;

    allOutflowRows.forEach((row) => {
      if (row.entryType === 'COMPANY_TO_SUPPLIER') {
        companyToSupplierCount += 1;
      } else if (row.entryType === 'COMPANY_TO_TRAVELLER') {
        companyToTravellerCount += 1;
      } else {
        manualCount += 1;
      }
    });

    return {
      totalCount: allOutflowRows.length,
      companyToSupplierCount,
      companyToTravellerCount,
      manualCount,
    };
  }, [allOutflowRows]);

  const displayedOutflowRows = useMemo(() => {
    if (outflowFlowFilter === 'ALL') return allOutflowRows;
    return allOutflowRows.filter((r) => r.entryType === outflowFlowFilter);
  }, [allOutflowRows, outflowFlowFilter]);

  // Active counts & totals
  const totalVolume = displayedInflowRows.reduce((sum, b) => sum + Number(b.amountPaid || 0), 0);

  const handleDeleteManual = async (tx) => {
    if (!tx?._id || deletingId) return;
    const label = tx.description || tx.referenceNumber || `₹${Number(tx.amount || 0).toLocaleString('en-IN')}`;
    if (!window.confirm(`Delete this manual ${tx.type === 'INFLOW' ? 'inflow' : 'outflow'} (${label})?`)) {
      return;
    }
    setDeletingId(tx._id);
    try {
      await apiFetch(`/transactions/${tx._id}`, { method: 'DELETE' });
      toast.success('Transaction deleted');
      loadTransactions();
    } catch (err) {
      toast.error(err.message || 'Could not delete transaction');
    } finally {
      setDeletingId(null);
    }
  };

  // Export to CSV helper
  const exportCSV = () => {
    if (activeTab === 'INFLOW') {
      const headers = ['Booking ID', 'Traveller Name', 'Phone', 'Email', 'Location', 'Package', 'Payment Mode', 'Payment ID', 'Amount Paid', 'Disbursed Date', 'Status', 'Agent'];
      const rows = displayedInflowRows.map((b) => [
        b.bookingId,
        b.travellerName,
        b.travellerPhone,
        b.travellerEmail,
        b.location,
        b.packageName,
        b.paymentMode,
        b.paymentId,
        b.amountPaid,
        b.paymentDate ? new Date(b.paymentDate).toISOString().split('T')[0] : '',
        b.status,
        b.addedBy
      ].map((value, index) => escapeCsvCell(value, index === 7)));
      const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent([headers.join(','), ...rows.map(r => r.join(','))].join('\n'));
      const encodedUri = csvContent;
      const link = document.createElement('a');
      link.setAttribute('href', encodedUri);
      link.setAttribute('download', `leads_ledger_${timeScope.toLowerCase()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast.success('Leads ledger exported as CSV');
    } else {
      const headers = ['Booking ID', 'Payment ID', 'Flow Type', 'Category', 'Account', 'Date', 'Amount'];
      const rows = displayedOutflowRows.map((r) => [
        r.bookingId,
        r.paymentId,
        r.entryType === 'COMPANY_TO_SUPPLIER' ? 'Company to Supplier'
          : r.entryType === 'COMPANY_TO_TRAVELLER' ? 'Company to Traveller'
            : 'Manual',
        r.category,
        r.account,
        r.date ? new Date(r.date).toISOString().split('T')[0] : '',
        r.amount
      ].map((value, index) => escapeCsvCell(value, index === 1)));
      const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent([headers.join(','), ...rows.map(r => r.join(','))].join('\n'));
      const encodedUri = csvContent;
      const link = document.createElement('a');
      link.setAttribute('href', encodedUri);
      link.setAttribute('download', `cash_outflows_${timeScope.toLowerCase()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast.success('Cash outflows ledger exported as CSV');
    }
  };

  return (
    <div className="w-full max-w-[1680px] mx-auto space-y-6 pb-20 px-2 sm:px-4">
      {/* ── TOP EXECUTIVE BANNER ── */}
      <div className="rounded-2xl border border-border/80 bg-card/90 backdrop-blur-xl p-5 md:p-6 shadow-xl relative overflow-hidden">
        {/* Subtle background glow */}
        <div className="absolute top-0 right-0 w-96 h-96 bg-primary/5 rounded-full blur-3xl pointer-events-none -mr-20 -mt-20" />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
          {/* Left: Navigation & Title */}
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="inline-flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground bg-muted/40 hover:bg-muted border border-border/60 transition-all cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-primary" />
                <span>Dashboard</span>
              </button>
            </div>

            <div>
              <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-foreground">
                Audit Ledger & Lead Transactions
              </h1>
            </div>
          </div>

          {/* Right: Quick Ledger Metrics & Time Scope Switch */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 lg:self-center">
            {/* KPI stats: Total Inflow, Total Outflow, and Net Volume (Inflow - Outflow) */}
            <div className="flex items-center gap-2 sm:gap-3 bg-muted/30 p-2.5 rounded-xl border border-border/60 flex-wrap">
              {/* Account Context badge if filtered */}
              {selectedChannel !== 'All Channels' && (
                <div className="px-3 py-1 border-r border-border/60">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-primary block">
                    Account
                  </span>
                  <span className="text-sm font-extrabold text-foreground block max-w-[130px] truncate" title={selectedChannel}>
                    {selectedChannel}
                  </span>
                </div>
              )}

              {/* Total Inflow */}
              <div className="px-3 py-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/80 block">
                  Total Inflow
                </span>
                <span className="text-base sm:text-lg font-bold text-emerald-400 tabular-nums block">
                  ₹{activeAccountMetrics.inflowAmount.toLocaleString('en-IN')}
                </span>
                <span className="text-[10px] text-muted-foreground/80 block">
                  {activeAccountMetrics.inflowCount} {activeAccountMetrics.inflowCount === 1 ? 'txn' : 'txns'}
                </span>
              </div>

              {/* Total Outflow */}
              <div className="px-3 py-1 border-l border-border/60">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/80 block">
                  Total Outflow
                </span>
                <span className="text-base sm:text-lg font-bold text-rose-400 tabular-nums block">
                  ₹{activeAccountMetrics.outflowAmount.toLocaleString('en-IN')}
                </span>
                <span className="text-[10px] text-muted-foreground/80 block">
                  {activeAccountMetrics.outflowCount} {activeAccountMetrics.outflowCount === 1 ? 'txn' : 'txns'}
                </span>
              </div>

              {/* Net Volume = Inflow - Outflow */}
              <div className={`px-3 py-1 border-l border-border/60 rounded-lg ${
                activeAccountMetrics.netVolume >= 0 ? 'bg-emerald-500/10' : 'bg-rose-500/10'
              }`}>
                <div className="flex items-center gap-1">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-foreground block">
                    Net Volume
                  </span>
                  <span className="text-[9px] text-muted-foreground/80 hidden md:inline">
                    (Inflow - Outflow)
                  </span>
                </div>
                <span className={`text-base sm:text-lg font-black tabular-nums block ${
                  activeAccountMetrics.netVolume >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}>
                  {formatNetINR(activeAccountMetrics.netVolume)}
                </span>
                <span className="text-[10px] text-muted-foreground block">
                  {selectedChannel === 'All Channels' ? 'Total Transactions' : `${selectedChannel} Net`}
                </span>
              </div>
            </div>

            {/* Time Scope Toggle */}
            <div className="inline-flex p-1 bg-muted/60 border border-border/70 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setTimeScope('MONTH')}
                className={`py-1.5 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer ${timeScope === 'MONTH'
                  ? 'bg-card text-emerald-400 font-bold shadow-sm border border-emerald-500/40'
                  : 'text-muted-foreground hover:text-foreground'
                  }`}
              >
                Month ({MONTH_NAMES[selectedMonth - 1] || selectedMonth} {selectedYear})
              </button>
              <button
                type="button"
                onClick={() => setTimeScope('ALL_TIME')}
                className={`py-1.5 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer ${timeScope === 'ALL_TIME'
                  ? 'bg-card text-foreground font-bold shadow-sm border border-border/80'
                  : 'text-muted-foreground hover:text-foreground'
                  }`}
              >
                All Time
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── TOP SECTION TABS: CASH INFLOW | CASH OUTFLOW ── */}
      <div className="flex items-center justify-between flex-wrap gap-3 border-b border-border/70 pb-3">
        <div className="inline-flex p-1 bg-muted/50 border border-border/60 rounded-xl gap-1">
          <button
            type="button"
            onClick={() => { setActiveTab('INFLOW'); setSelectedChannel('All Channels'); setInflowFlowFilter('ALL'); }}
            className={`flex items-center gap-2 py-2 px-4 rounded-lg text-sm font-semibold transition-all cursor-pointer ${activeTab === 'INFLOW'
              ? 'bg-card text-foreground shadow-sm border border-border/80 text-emerald-400'
              : 'text-muted-foreground hover:text-foreground'
              }`}
          >
            <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
            <span>Cash Inflow</span>
            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 tabular-nums">
              {displayedInflowsCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setActiveTab('OUTFLOW'); setSelectedChannel('All Channels'); }}
            className={`flex items-center gap-2 py-2 px-4 rounded-lg text-sm font-semibold transition-all cursor-pointer ${activeTab === 'OUTFLOW'
              ? 'bg-card text-foreground shadow-sm border border-border/80 text-rose-400'
              : 'text-muted-foreground hover:text-foreground'
              }`}
          >
            <ArrowUpRight className="w-4 h-4 text-rose-400" />
            <span>Cash Outflow</span>
            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-400 tabular-nums">
              {displayedOutflowsCount}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={exportCSV}
          className="inline-flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-medium border border-border/70 hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-all cursor-pointer shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-primary" />
          <span>Export CSV</span>
        </button>
      </div>

      {/* ── FEATURE 3: SLEEK HORIZONTAL ACCOUNT FILTER STRIP (INFLOW & OUTFLOW) ── */}
      {activeTab === 'INFLOW' ? (
        <div className="rounded-xl border border-border/70 bg-card/75 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2 px-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <CreditCard className="w-4 h-4 text-primary" />
              <span>Filter by Account (Inflow)</span>
            </div>

            {selectedChannel !== 'All Channels' && (
              <button
                type="button"
                onClick={() => setSelectedChannel('All Channels')}
                className="text-xs text-primary hover:underline font-semibold flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Show All Channels</span>
              </button>
            )}
          </div>

          {/* Clean Modern Pill Rails */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none flex-wrap">
            {SETTLEMENT_CHANNELS.map((ch) => {
              const stats = accountMetrics[ch] || { inflowCount: 0, inflowAmount: 0, outflowCount: 0, outflowAmount: 0, netVolume: 0 };
              const isSelected = selectedChannel === ch;

              return (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setSelectedChannel(ch)}
                  className={`inline-flex items-center gap-2 py-1.5 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap border ${isSelected
                    ? 'bg-primary/15 text-primary border-primary shadow-sm shadow-primary/20 ring-1 ring-primary/40 font-bold'
                    : 'bg-muted/30 hover:bg-muted/70 text-muted-foreground hover:text-foreground border-border/60'
                    }`}
                >
                  <span>{ch}</span>
                  {/* Count badge */}
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full font-bold tabular-nums ${isSelected
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted-foreground/15 text-muted-foreground'
                      }`}
                  >
                    {stats.inflowCount}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active summary sub-strip */}
          {selectedChannel !== 'All Channels' ? (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg bg-muted/40 border border-border/40 text-muted-foreground">
              <div className="flex items-center gap-2 flex-wrap">
                <CreditCard className="w-3.5 h-3.5 text-primary" />
                <span>
                  Account: <strong className="text-foreground font-bold">{selectedChannel}</strong>
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-muted font-medium">
                  {activeAccountMetrics.inflowCount} Inflow{activeAccountMetrics.inflowCount === 1 ? '' : 's'} · {activeAccountMetrics.outflowCount} Outflow{activeAccountMetrics.outflowCount === 1 ? '' : 's'}
                </span>
              </div>
              <div className="flex items-center gap-3 sm:gap-5 flex-wrap font-medium">
                <span>
                  Inflow: <strong className="text-emerald-400 tabular-nums">₹{activeAccountMetrics.inflowAmount.toLocaleString('en-IN')}</strong>
                </span>
                <span>
                  Outflow: <strong className="text-rose-400 tabular-nums">₹{activeAccountMetrics.outflowAmount.toLocaleString('en-IN')}</strong>
                </span>
                <span className="px-2 py-0.5 rounded-md border border-border/60 bg-background/80">
                  Net Volume (Inflow - Outflow):{' '}
                  <strong className={`font-bold tabular-nums ${activeAccountMetrics.netVolume >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatNetINR(activeAccountMetrics.netVolume)}
                  </strong>
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs px-3 py-1.5 rounded-lg bg-muted/20 border border-border/30 text-muted-foreground">
              <span>
                Total across all treasury accounts: <strong className="text-foreground">{accountMetrics['All Channels'].inflowCount} Inflows</strong> · <strong className="text-foreground">{accountMetrics['All Channels'].outflowCount} Outflows</strong>
              </span>
              <div className="flex items-center gap-3 sm:gap-4 flex-wrap font-medium text-[11px]">
                <span>Inflow: <strong className="text-emerald-400 tabular-nums">₹{accountMetrics['All Channels'].inflowAmount.toLocaleString('en-IN')}</strong></span>
                <span>Outflow: <strong className="text-rose-400 tabular-nums">₹{accountMetrics['All Channels'].outflowAmount.toLocaleString('en-IN')}</strong></span>
                <span>
                  Total Net Volume (Inflow - Outflow):{' '}
                  <strong className={`font-bold tabular-nums ${accountMetrics['All Channels'].netVolume >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatNetINR(accountMetrics['All Channels'].netVolume)}
                  </strong>
                </span>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Outflow Account Showcase & Filter Strip */
        <div className="rounded-xl border border-border/70 bg-card/75 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2 px-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <CreditCard className="w-4 h-4 text-rose-400" />
              <span>Showcase & Filter by Account (Outflow)</span>
            </div>

            {selectedChannel !== 'All Channels' && (
              <button
                type="button"
                onClick={() => setSelectedChannel('All Channels')}
                className="text-xs text-rose-400 hover:underline font-semibold flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Show All Channels</span>
              </button>
            )}
          </div>

          {/* Clean Modern Pill Rails for Outflow Accounts */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none flex-wrap">
            {OUTFLOW_CHANNELS.map((ch) => {
              const stats = accountMetrics[ch] || { inflowCount: 0, inflowAmount: 0, outflowCount: 0, outflowAmount: 0, netVolume: 0 };
              const isSelected = selectedChannel === ch;

              return (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setSelectedChannel(ch)}
                  className={`inline-flex items-center gap-2 py-1.5 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap border ${isSelected
                    ? 'bg-rose-500/15 text-rose-400 border-rose-500 shadow-sm shadow-rose-500/20 ring-1 ring-rose-500/40 font-bold'
                    : 'bg-muted/30 hover:bg-muted/70 text-muted-foreground hover:text-foreground border-border/60'
                    }`}
                >
                  <span>{ch}</span>
                  {/* Count badge */}
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full font-bold tabular-nums ${isSelected
                      ? 'bg-rose-500 text-white'
                      : 'bg-muted-foreground/15 text-muted-foreground'
                      }`}
                  >
                    {stats.outflowCount}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Active summary sub-strip */}
          {selectedChannel !== 'All Channels' ? (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs px-3 py-2 rounded-lg bg-muted/40 border border-border/40 text-muted-foreground">
              <div className="flex items-center gap-2 flex-wrap">
                <CreditCard className="w-3.5 h-3.5 text-rose-400" />
                <span>
                  Account: <strong className="text-foreground font-bold">{selectedChannel}</strong>
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-muted font-medium">
                  {activeAccountMetrics.inflowCount} Inflow{activeAccountMetrics.inflowCount === 1 ? '' : 's'} · {activeAccountMetrics.outflowCount} Outflow{activeAccountMetrics.outflowCount === 1 ? '' : 's'}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs px-3 py-1.5 rounded-lg bg-muted/20 border border-border/30 text-muted-foreground">
              <span>
                Total across all treasury accounts: <strong className="text-foreground">{accountMetrics['All Channels'].inflowCount} Inflows</strong> · <strong className="text-foreground">{accountMetrics['All Channels'].outflowCount} Outflows</strong>
              </span>
            </div>
          )}
        </div>
      )}

      {/* ── SEARCH, SORT, & RESULTS TOOLBAR ── */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* Search Input */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={
              activeTab === 'INFLOW'
                ? 'Search traveller, phone, booking ID, txn ID...'
                : 'Search booking ID, payment ID, supplier, category...'
            }
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-muted/40 border border-border/70 rounded-xl h-10 pl-10 pr-9 text-sm text-foreground placeholder:text-xs placeholder:text-muted-foreground/60 focus:outline-none focus:border-primary transition-all"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Sort Controls & Counter */}
        <div className="flex items-center gap-3 justify-between sm:justify-end">
          {activeTab === 'INFLOW' && (
            <div className="flex items-center gap-2">
              <ArrowUpDown className="w-3.5 h-3.5 text-muted-foreground" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="bg-muted/40 border border-border/70 rounded-lg text-xs font-medium text-foreground py-1.5 px-2.5 focus:outline-none focus:border-primary cursor-pointer"
              >
                <option value="date_desc">Date: Newest First</option>
                <option value="date_asc">Date: Oldest First</option>
                <option value="amount_desc">Amount: High to Low</option>
                <option value="amount_asc">Amount: Low to High</option>
                <option value="name_asc">Traveller: A to Z</option>
              </select>
            </div>
          )}

          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {activeTab === 'INFLOW'
              ? `${displayedInflowRows.length} entries`
              : `${filteredSuppliers.length + filteredManual.filter(t => t.type === 'OUTFLOW').length} entries`}
          </span>
        </div>
      </div>

      {/* ── MAIN LEDGER TABLE ── */}
      {loading ? (
        <div className="p-16 rounded-2xl border border-border/60 bg-card/80 flex flex-col items-center justify-center space-y-3">
          <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-muted-foreground/70 animate-pulse font-medium">
            Synchronizing live records from database...
          </p>
        </div>
      ) : activeTab === 'INFLOW' ? (
        /* ═══════════════════════════════════════════════════════
           CASH INFLOW TABLE — Booking ID | Flow Type | Payment ID | Account | Date | SS | Amount
           ═══════════════════════════════════════════════════════ */
        <div className="rounded-2xl border border-border/60 bg-card/80 backdrop-blur-xl shadow-xl overflow-hidden">
          {/* Table sub-header with flow filter buttons */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 px-5 py-4 border-b border-border/50">
            <div className="flex items-center gap-2.5">
              <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
              <span className="text-sm font-bold text-foreground">Cash Inflows</span>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 tabular-nums">
                {displayedInflowRows.length} records
              </span>
            </div>

            {/* Inflow Flow Classification Filter */}
            <div className="flex items-center gap-1.5 p-1 bg-muted/40 border border-border/60 rounded-xl overflow-x-auto">
              <button
                type="button"
                onClick={() => setInflowFlowFilter('ALL')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  inflowFlowFilter === 'ALL'
                    ? 'bg-card text-foreground shadow-sm border border-border/80 font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>All Inflows</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-muted text-muted-foreground font-mono">
                  {inflowMetrics.totalCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setInflowFlowFilter('TRAVELLER_TO_COMPANY')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  inflowFlowFilter === 'TRAVELLER_TO_COMPANY'
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/40 shadow-sm font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Users className="w-3.5 h-3.5 text-emerald-400" />
                <span>Traveller to Company</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-emerald-500/20 text-emerald-400 font-mono">
                  {inflowMetrics.travellerToCompanyCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setInflowFlowFilter('SUPPLIER_TO_COMPANY')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  inflowFlowFilter === 'SUPPLIER_TO_COMPANY'
                    ? 'bg-blue-500/15 text-blue-400 border border-blue-500/40 shadow-sm font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Building2 className="w-3.5 h-3.5 text-blue-400" />
                <span>Supplier to Company</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-blue-500/20 text-blue-400 font-mono">
                  {inflowMetrics.supplierToCompanyCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setInflowFlowFilter('MANUAL')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  inflowFlowFilter === 'MANUAL'
                    ? 'bg-violet-500/15 text-violet-400 border border-violet-500/40 shadow-sm font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-violet-400" />
                <span>Manual Inflow</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-violet-500/20 text-violet-400 font-mono">
                  {inflowMetrics.manualCount}
                </span>
              </button>
            </div>
          </div>

          {displayedInflowRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 gap-3 text-center">
              <div className="w-14 h-14 rounded-full bg-muted/50 flex items-center justify-center">
                <ArrowDownLeft className="w-7 h-7 text-muted-foreground/40" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">No inflows found</p>
                <p className="text-xs text-muted-foreground">
                  {searchQuery ? `No results for "${searchQuery}"` : 'No inflows recorded for this selection'}
                </p>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left min-w-[780px]">
                <thead>
                  <tr className="border-b border-border/50 bg-muted/20">
                    {[
                      { label: 'Booking / Description' },
                      { label: 'Flow Type' },
                      { label: 'Transaction ID' },
                      { label: 'Payment ID' },
                      { label: 'Account' },
                      { label: 'Date' },
                      { label: 'Screenshot', align: 'center' },
                      { label: 'Amount', align: 'right' },
                      { label: 'Actions', align: 'center' },
                    ].map(col => (
                      <th
                        key={col.label}
                        className={`px-4 py-3.5 text-xs font-bold uppercase tracking-wider text-muted-foreground/80 whitespace-nowrap ${col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''}`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {displayedInflowRows.map((b) => {
                    const id = b._rowKey || b._id || b.paymentId;
                    const isExpanded = expandedIds.has(id);
                    const channel = normalizeMode(b.paymentMode);
                    const bmsUrl = b.bookingId && !String(b.bookingId).startsWith('manual-') ? `https://friskytrails-bms.vercel.app/booking/${b.bookingId}` : null;

                    const flowLabel = b.flowDirection === 'TRAVELLER_TO_COMPANY'
                      ? { text: 'Traveller → Company', color: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' }
                      : b.flowDirection === 'SUPPLIER_TO_COMPANY'
                        ? { text: 'Supplier → Company', color: 'bg-blue-500/15 text-blue-400 border-blue-500/30' }
                        : { text: 'Manual Inflow', color: 'bg-violet-500/15 text-violet-400 border-violet-500/30' };

                    return (
                      <tr
                        key={id}
                        onClick={() => toggleExpand(id)}
                        className={`group border-b border-border/40 transition-colors duration-150 text-xs cursor-pointer ${isExpanded ? 'bg-emerald-500/5 border-emerald-500/20' : 'hover:bg-muted/30'}`}
                      >
                        {/* 1. Booking ID */}
                        <td className="px-4 py-3.5 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                          <div className="flex items-center gap-1.5">
                            {bmsUrl ? (
                              <a
                                href={bmsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-primary/15 text-primary hover:bg-primary/25 border border-primary/30 text-xs font-semibold transition-all shadow-sm group/bms"
                                title={`Open ${b.bookingId} in BMS`}
                              >
                                <span>{b.bookingId}</span>
                                <ExternalLink className="w-3.5 h-3.5 transition-transform group-hover/bms:translate-x-0.5 group-hover/bms:-translate-y-0.5" />
                              </a>
                            ) : b._isManual ? (
                              b.description ? (
                                <div className="flex items-center gap-1.5 max-w-[230px]">
                                  <span
                                    className="text-xs font-medium text-foreground/90 truncate"
                                    title={b.description}
                                  >
                                    {b.description}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setActiveDescription({
                                      title: 'Manual Inflow Description',
                                      description: b.description,
                                      amount: b.amountPaid,
                                      date: b.paymentDate,
                                      paymentMode: channel,
                                      referenceNumber: b.paymentId,
                                      type: 'INFLOW'
                                    })}
                                    className="shrink-0 text-[11px] font-semibold text-primary hover:text-primary/80 hover:underline cursor-pointer"
                                  >
                                    View more
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs font-semibold text-muted-foreground/50">—</span>
                              )
                            ) : (
                              <span className="text-xs font-semibold text-muted-foreground/50">—</span>
                            )}
                            {b.bookingId && bmsUrl && (
                              <button
                                type="button"
                                onClick={() => copyText(b.bookingId, `bk-${id}`)}
                                className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground/50 hover:text-muted-foreground cursor-pointer p-0.5"
                                title="Copy Booking ID"
                              >
                                {copiedId === `bk-${id}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                              </button>
                            )}
                          </div>
                        </td>

                        {/* 2. Flow Type */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-semibold border ${flowLabel.color}`}>
                            {flowLabel.text}
                          </span>
                        </td>

                        {/* 3. Transaction ID */}
                        <td className="px-4 py-3.5 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-foreground font-mono font-medium tabular-nums">
                              {b.transactionId || '—'}
                            </span>
                            {b.transactionId && b.transactionId !== '—' && (
                              <button
                                type="button"
                                onClick={() => copyText(b.transactionId, `txn-${id}`)}
                                className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground/50 hover:text-muted-foreground cursor-pointer p-0.5"
                                title="Copy Transaction ID"
                              >
                                {copiedId === `txn-${id}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                              </button>
                            )}
                          </div>
                        </td>

                        {/* 4. Payment ID */}
                        <td className="px-4 py-3.5 whitespace-nowrap" onClick={e => e.stopPropagation()}>
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-foreground font-medium tabular-nums">
                              {b.paymentId || '—'}
                            </span>
                            {b.paymentId && (
                              <button
                                type="button"
                                onClick={() => copyText(b.paymentId, `pay-${id}`)}
                                className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground/50 hover:text-muted-foreground cursor-pointer p-0.5"
                                title="Copy Payment ID"
                              >
                                {copiedId === `pay-${id}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                              </button>
                            )}
                          </div>
                        </td>

                        {/* 4. Account (Settlement Channel) */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-medium bg-muted/80 border border-border/80 text-foreground">
                            {channel}
                          </span>
                        </td>

                        {/* 5. Date */}
                        <td className="px-4 py-3.5 whitespace-nowrap text-xs text-muted-foreground">
                          {formatDate(b.paymentDate)}
                        </td>

                        {/* 6. Screenshot */}
                        <td className="px-4 py-3.5 whitespace-nowrap text-center" onClick={e => e.stopPropagation()}>
                          {b.attachment || b.screenshotTransactionId ? (
                            <button
                              type="button"
                              onClick={() => b.screenshotTransactionId
                                ? openManualScreenshot(b.screenshotTransactionId, 'Inflow — Payment Proof')
                                : setActiveScreenshot({ url: b.attachment, title: `Booking ${b.bookingId || '—'} — Payment Proof` })}
                              className="inline-flex items-center gap-1 py-1 px-2.5 rounded-md bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-semibold transition-all shadow-sm cursor-pointer"
                              title="Click to preview screenshot"
                            >
                              <ImageIcon className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="text-xs text-muted-foreground/40">—</span>
                          )}
                        </td>

                        {/* 7. Amount */}
                        <td className="px-4 py-3.5 whitespace-nowrap text-right">
                          <span className="text-sm font-bold text-emerald-400 tabular-nums">
                            +₹{Number(b.amountPaid || 0).toLocaleString('en-IN')}
                          </span>
                        </td>

                        {/* 8. Actions (Manual Inflow only) */}
                        <td className="px-4 py-3.5 whitespace-nowrap text-center" onClick={e => e.stopPropagation()}>
                          {b._isManual && b._manualTx ? (
                            <div className="inline-flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingTransaction(b._manualTx)}
                                className="p-1.5 rounded-md bg-muted/60 hover:bg-primary/15 text-muted-foreground hover:text-primary border border-border/60 hover:border-primary/30 transition-all cursor-pointer"
                                title="Edit manual inflow"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={deletingId === b._manualTx._id}
                                onClick={() => handleDeleteManual(b._manualTx)}
                                className="p-1.5 rounded-md bg-muted/60 hover:bg-rose-500/15 text-muted-foreground hover:text-rose-400 border border-border/60 hover:border-rose-500/30 transition-all cursor-pointer disabled:opacity-40"
                                title="Delete manual inflow"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground/40">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* ═══════════════════════════════════════════════════════
           TAB 2: CASH OUTFLOW — SUPPLIER + MANUAL EXPENSES
           Columns: Booking / Description | Transaction ID | Payment ID | Flow Type | Category | Account | Date | SS | Amount | Actions
           ═══════════════════════════════════════════════════════ */
        <div className="rounded-2xl border border-border/60 bg-card/80 backdrop-blur-xl shadow-xl overflow-hidden">
          {/* Table sub-header with Flow Filter Segmented Control */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between px-5 py-4 border-b border-border/50 gap-3">
            <div className="flex items-center gap-2.5">
              <ArrowUpRight className="w-4 h-4 text-rose-400" />
              <span className="text-sm font-bold text-foreground">Cash Outflow Ledger</span>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-400 border border-rose-500/20 tabular-nums">
                {displayedOutflowRows.length} records
              </span>
              <span className="text-xs font-bold text-rose-400 tabular-nums">
                (-₹{displayedOutflowRows.reduce((s, r) => s + Number(r.amount || 0), 0).toLocaleString('en-IN')})
              </span>
            </div>

            {/* Flow Direction Filter Pills */}
            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-muted/40 border border-border/50">
              <button
                type="button"
                onClick={() => setOutflowFlowFilter('ALL')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  outflowFlowFilter === 'ALL'
                    ? 'bg-card text-foreground shadow-sm border border-border/80 font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>All Outflows</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-muted text-muted-foreground font-mono">
                  {outflowMetrics.totalCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setOutflowFlowFilter('COMPANY_TO_SUPPLIER')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  outflowFlowFilter === 'COMPANY_TO_SUPPLIER'
                    ? 'bg-blue-500/15 text-blue-400 border border-blue-500/40 shadow-sm font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Building2 className="w-3.5 h-3.5 text-blue-400" />
                <span>Company to Supplier</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-blue-500/20 text-blue-400 font-mono">
                  {outflowMetrics.companyToSupplierCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setOutflowFlowFilter('COMPANY_TO_TRAVELLER')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  outflowFlowFilter === 'COMPANY_TO_TRAVELLER'
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/40 shadow-sm font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Users className="w-3.5 h-3.5 text-amber-400" />
                <span>Company to Traveller</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500/20 text-amber-400 font-mono">
                  {outflowMetrics.companyToTravellerCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setOutflowFlowFilter('MANUAL')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  outflowFlowFilter === 'MANUAL'
                    ? 'bg-rose-500/15 text-rose-400 border border-rose-500/40 shadow-sm font-bold'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-rose-400" />
                <span>Manual Outflow</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-rose-500/20 text-rose-400 font-mono">
                  {outflowMetrics.manualCount}
                </span>
              </button>
            </div>
          </div>

          {displayedOutflowRows.length === 0 ? (
            <div className="p-16 text-center space-y-2">
              <ArrowUpRight className="w-10 h-10 text-muted-foreground/40 mx-auto mb-2" />
              <h3 className="text-sm font-semibold text-foreground">No Cash Outflows Found</h3>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                No cash outflows recorded for the selected flow filter, account, and period.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left min-w-[780px]">
                <thead>
                  <tr className="border-b border-border/50 bg-muted/20">
                    {[
                      { label: 'Booking / Description' },
                      { label: 'Transaction ID' },
                      { label: 'Payment ID' },
                      { label: 'Flow Type' },
                      { label: 'Category' },
                      { label: 'Account' },
                      { label: 'Date' },
                      { label: 'SS', align: 'center' },
                      { label: 'Amount', align: 'right' },
                      { label: 'Actions', align: 'center' },
                    ].map(col => (
                      <th
                        key={col.label}
                        className={`px-4 py-3.5 text-xs font-bold uppercase tracking-wider text-muted-foreground/80 whitespace-nowrap ${col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''}`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {displayedOutflowRows.map((row) => (
                    <tr
                      key={row._key}
                      className="group border-b border-border/40 hover:bg-muted/30 transition-colors duration-150 text-xs"
                    >
                      {/* 1. Booking ID */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {row.bookingId !== '—' ? (
                          <a
                            href={`https://friskytrails-bms.vercel.app/booking/${row.bookingId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-primary/15 text-primary hover:bg-primary/25 border border-primary/30 text-xs font-semibold transition-all"
                            title={`Open ${row.bookingId} in BMS`}
                          >
                            <span>{row.bookingId}</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : row._isManual && row.description ? (
                          <div className="flex items-center gap-1.5 max-w-[230px]">
                            <span
                              className="text-xs font-medium text-foreground/90 truncate"
                              title={row.description}
                            >
                              {row.description}
                            </span>
                            <button
                              type="button"
                              onClick={() => setActiveDescription({
                                title: 'Manual Outflow Description',
                                description: row.description,
                                amount: row.amount,
                                date: row.date,
                                paymentMode: row.account,
                                referenceNumber: row.paymentId,
                                category: row.category,
                                type: 'OUTFLOW'
                              })}
                              className="shrink-0 text-[11px] font-semibold text-primary hover:text-primary/80 hover:underline cursor-pointer"
                            >
                              View more
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs font-semibold text-muted-foreground/50">—</span>
                        )}
                      </td>

                      {/* 2. Transaction ID */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-foreground font-mono font-medium tabular-nums">
                            {row.transactionId || '—'}
                          </span>
                          {row.transactionId && row.transactionId !== '—' && (
                            <button
                              type="button"
                              onClick={() => copyText(row.transactionId, `out-txn-${row._key}`)}
                              className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground/50 hover:text-muted-foreground cursor-pointer p-0.5"
                              title="Copy Transaction ID"
                            >
                              {copiedId === `out-txn-${row._key}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                      </td>

                      {/* 3. Payment ID */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-foreground font-medium tabular-nums">
                            {row.paymentId}
                          </span>
                          {row.paymentId && row.paymentId !== '—' && (
                            <button
                              type="button"
                              onClick={() => copyText(row.paymentId, `out-pay-${row._key}`)}
                              className="opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground/50 hover:text-muted-foreground cursor-pointer p-0.5"
                              title="Copy Payment ID"
                            >
                              {copiedId === `out-pay-${row._key}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                      </td>

                      {/* 3. Flow Type */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-semibold border ${
                          row.entryType === 'COMPANY_TO_TRAVELLER'
                            ? 'bg-amber-500/10 text-amber-400 border-amber-500/25'
                            : row.entryType === 'COMPANY_TO_SUPPLIER'
                              ? 'bg-blue-500/10 text-blue-400 border-blue-500/25'
                              : 'bg-muted/60 text-muted-foreground border-border/70'
                        }`}>
                          {row.entryType === 'COMPANY_TO_TRAVELLER' ? 'Company to Traveller'
                            : row.entryType === 'COMPANY_TO_SUPPLIER' ? 'Company to Supplier'
                              : 'Manual'}
                        </span>
                      </td>

                      {/* 4. Category */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-rose-500/10 text-rose-400 border border-rose-500/20">
                          {row.category}
                        </span>
                      </td>

                      {/* 5. Account */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-medium bg-muted/80 border border-border/80 text-foreground">
                          {row.account}
                        </span>
                      </td>

                      {/* 6. Date */}
                      <td className="px-4 py-3.5 whitespace-nowrap text-xs text-muted-foreground">
                        {formatDate(row.date)}
                      </td>

                      {/* 7. SS */}
                      <td className="px-4 py-3.5 whitespace-nowrap text-center">
                        {row.attachment || row.screenshotTransactionId ? (
                          <button
                            type="button"
                            onClick={() => row.screenshotTransactionId
                              ? openManualScreenshot(row.screenshotTransactionId, `${row.category || 'Outflow'} — Payment Proof`)
                              : setActiveScreenshot({ url: row.attachment, title: `${row.category || 'Outflow'} — Payment Proof` })}
                            className="inline-flex items-center gap-1 py-1 px-2.5 rounded-md bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-semibold transition-all shadow-sm cursor-pointer"
                            title="Click to preview screenshot"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="text-xs text-muted-foreground/40">—</span>
                        )}
                      </td>

                      {/* 8. Amount */}
                      <td className="px-4 py-3.5 whitespace-nowrap text-right">
                        <span className="text-sm font-bold text-rose-400 tabular-nums">
                          -₹{Number(row.amount).toLocaleString('en-IN')}
                        </span>
                      </td>

                      {/* 9. Actions (Manual Outflow only) */}
                      <td className="px-4 py-3.5 whitespace-nowrap text-center">
                        {row._isManual && row._manualTx ? (
                          <div className="inline-flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingTransaction(row._manualTx)}
                              className="p-1.5 rounded-md bg-muted/60 hover:bg-primary/15 text-muted-foreground hover:text-primary border border-border/60 hover:border-primary/30 transition-all cursor-pointer"
                              title="Edit manual outflow"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === row._manualTx._id}
                              onClick={() => handleDeleteManual(row._manualTx)}
                              className="p-1.5 rounded-md bg-muted/60 hover:bg-rose-500/15 text-muted-foreground hover:text-rose-400 border border-border/60 hover:border-rose-500/30 transition-all cursor-pointer disabled:opacity-40"
                              title="Delete manual outflow"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground/40">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Manual Description Detail Modal ── */}
      {activeDescription && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setActiveDescription(null)}
        >
          <div
            className="bg-card border border-border/80 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-border/60">
              <div className="flex items-center gap-2">
                {activeDescription.type === 'INFLOW' ? (
                  <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
                ) : (
                  <ArrowUpRight className="w-4 h-4 text-rose-400" />
                )}
                <h3 className="text-sm font-bold text-foreground">
                  {activeDescription.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveDescription(null)}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/60 cursor-pointer transition-colors"
                aria-label="Close description modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl border border-border/60 bg-muted/30 p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Description / Payee / Narration
                </div>
                <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap break-words">
                  {activeDescription.description}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-border/50 bg-muted/20 px-3 py-2">
                  <div className="text-[11px] text-muted-foreground">Amount</div>
                  <div className={`font-bold tabular-nums mt-0.5 ${activeDescription.type === 'INFLOW' ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {activeDescription.type === 'INFLOW' ? '+' : '-'}₹{Number(activeDescription.amount || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="rounded-lg border border-border/50 bg-muted/20 px-3 py-2">
                  <div className="text-[11px] text-muted-foreground">Date</div>
                  <div className="font-semibold text-foreground mt-0.5">
                    {formatDate(activeDescription.date)}
                  </div>
                </div>
                <div className="rounded-lg border border-border/50 bg-muted/20 px-3 py-2">
                  <div className="text-[11px] text-muted-foreground">Account</div>
                  <div className="font-semibold text-foreground mt-0.5">
                    {activeDescription.paymentMode || '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-border/50 bg-muted/20 px-3 py-2">
                  <div className="text-[11px] text-muted-foreground">Txn / Reference ID</div>
                  <div className="font-mono font-semibold text-foreground mt-0.5 truncate">
                    {activeDescription.referenceNumber || '—'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Edit Manual Transaction Modal ── */}
      <AddTransactionModal
        isOpen={Boolean(editingTransaction)}
        onClose={() => setEditingTransaction(null)}
        onSuccess={loadTransactions}
        selectedMonth={selectedMonth}
        selectedYear={selectedYear}
        editingTransaction={editingTransaction}
      />

      {/* ── Screenshot Preview Modal (shared between inflow & outflow) ── */}
      {activeScreenshot && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setActiveScreenshot(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] bg-card border border-border/80 rounded-2xl p-4 shadow-2xl overflow-hidden flex flex-col items-center"
            onClick={e => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between pb-3 mb-3 border-b border-border/60">
              <span className="text-sm font-semibold text-foreground truncate max-w-md">
                {activeScreenshot.title || 'Payment Screenshot Proof'}
              </span>
              <button
                type="button"
                onClick={() => setActiveScreenshot(null)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={activeScreenshot.url}
              alt="Payment Screenshot Proof"
              className="max-h-[72vh] w-auto object-contain rounded-lg shadow-md"
            />
            <div className="w-full flex justify-end gap-2 pt-3 mt-3 border-t border-border/60">
              {!activeScreenshot.url.startsWith('data:') && (
                <a
                  href={activeScreenshot.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/20 text-primary text-xs font-bold hover:bg-primary/30 transition-all cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Full Size</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
