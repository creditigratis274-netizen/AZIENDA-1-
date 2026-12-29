import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CreditCard, Download, Eye, Landmark, ReceiptText, Search, Wallet } from "lucide-react";
import { api, apiError } from "@/lib/api";
import { fmtDate, fmtMoney, newKey, STATUS_META, today } from "@/lib/format";
import { Badge, Btn, Card, Empty, Input, Modal, PageHeader, Select, Textarea } from "@/components/common";
import { usesPriceZones } from "@/lib/company";
import { downloadCustomerBalancePdf } from "@/lib/customerBalancePdf.mjs";
import {
  calculateCustomerCombinedBalanceCents,
  calculateInvoicePaymentBreakdownCents,
  filterSuperIQFoamBalanceCustomers,
  getPayableCustomerInvoices,
  validateCustomerInvoiceAllocations,
} from "@/lib/customerBalanceSummary.mjs";
import { PAYMENT_METHODS, RECEIVING_OPTIONS } from "@/lib/paymentMethods";
import { canReinstateInvoicePayment, invoicePaymentActionPath } from "@/lib/paymentActions.mjs";
import { availableAdvancePayment } from "@/lib/advancePayments.mjs";
import { useAuth } from "@/context/AuthContext";

const newPayment = (invoice) => ({
  invoice,
  amount: Number(invoice.outstanding || 0).toFixed(2),
  method: "Cash",
  receiving_on: "",
  date: today(),
  reference: "",
  notes: "",
  idempotency_key: newKey(),
});

const toCents = (amount) => {
  const value = Number(amount);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
};

const mostUsedZone = (invoices, fallback) => {
  const counts = (invoices || []).reduce((result, invoice) => {
    if (!["void", "draft"].includes(invoice.status)) {
      const zone = Number(invoice.zone || fallback || 1);
      result[zone] = (result[zone] || 0) + 1;
    }
    return result;
  }, {});
  const zones = Object.keys(counts).sort((a, b) =>
    counts[b] - counts[a] || Number(a) - Number(b)
  );
  return zones.length ? `Zone ${zones[0]}` : (fallback ? `Zone ${fallback}` : "—");
};

export default function ClientPayments({ express = false }) {
  const { user } = useAuth();
  const isSuperIQFoamProfile = (user?._active_company_id || user?.company_id) === "superiqfoam";
  const combinedPaymentsMode = !express
    && isSuperIQFoamProfile;
  const priceZonesEnabled = usesPriceZones(user?.company_id);
  const [customers, setCustomers] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [expressInvoices, setExpressInvoices] = useState([]);
  const [query, setQuery] = useState("");
  const [balanceFilter, setBalanceFilter] = useState("all");
  const [excludeIntercompanyCustomers, setExcludeIntercompanyCustomers] = useState(false);
  const [loading, setLoading] = useState(true);
  const [downloadingBalances, setDownloadingBalances] = useState(false);
  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [payment, setPayment] = useState(null);
  const [bankDeposit, setBankDeposit] = useState(null);
  const [savingBankDeposit, setSavingBankDeposit] = useState(false);
  const [viewPayment, setViewPayment] = useState(null);
  const [saving, setSaving] = useState(false);
  const [pendingPaymentOverage, setPendingPaymentOverage] = useState(null);
  const [pendingPaymentReverse, setPendingPaymentReverse] = useState(null);
  const [supervisorPassword, setSupervisorPassword] = useState("");
  const [authorizingReverse, setAuthorizingReverse] = useState(false);
  const [expressPaymentsSummaryOpen, setExpressPaymentsSummaryOpen] = useState(false);
  const [paymentsSummaryMode, setPaymentsSummaryMode] = useState("day");
  const [expressPaymentsDate, setExpressPaymentsDate] = useState(today());
  const [paymentsSummaryStartDate, setPaymentsSummaryStartDate] = useState(today());
  const [paymentsSummaryEndDate, setPaymentsSummaryEndDate] = useState(today());
  const [expressPayments, setExpressPayments] = useState([]);
  const [expressPaymentsLoading, setExpressPaymentsLoading] = useState(false);
  const [expressPaymentsError, setExpressPaymentsError] = useState("");
  const [paymentReconciliation, setPaymentReconciliation] = useState(null);
  const [paymentReconciliationLoading, setPaymentReconciliationLoading] = useState(false);
  const [paymentReconciliationError, setPaymentReconciliationError] = useState("");

  const loadCustomers = () => Promise.all([
    api.get("/customers"),
    api.get("/invoices", express ? { express: true } : undefined),
    express ? Promise.resolve([]) : api.get("/invoices", { express: true }),
  ])
    .then(([customerData, invoiceData, expressInvoiceData]) => {
      const customerIds = new Set(customerData.map((customer) => customer.id));
      const deletedCustomers = new Map();
      invoiceData.forEach((invoice) => {
        if (invoice.customer_deleted && invoice.customer_id && !customerIds.has(invoice.customer_id) && !deletedCustomers.has(invoice.customer_id)) {
          deletedCustomers.set(invoice.customer_id, {
            id: invoice.customer_id,
            name: invoice.deleted_customer_name || invoice.customer_name || "Deleted customer",
            default_zone: invoice.zone || 1,
            active: false,
            customer_deleted: true,
          });
        }
      });
      setCustomers([...customerData, ...deletedCustomers.values()]);
      setInvoices(invoiceData);
      setExpressInvoices(expressInvoiceData);
    })
    .catch((error) => toast.error(apiError(error)))
    .finally(() => setLoading(false));

  useEffect(() => { loadCustomers(); }, [express]);

  useEffect(() => {
    if (!expressPaymentsSummaryOpen) return undefined;
    if (paymentsSummaryMode === "range" && (
      !paymentsSummaryStartDate
      || !paymentsSummaryEndDate
      || paymentsSummaryStartDate > paymentsSummaryEndDate
    )) {
      setExpressPayments([]);
      setExpressPaymentsError(
        !paymentsSummaryStartDate || !paymentsSummaryEndDate
          ? "Select both start and end dates."
          : "Start date cannot be after end date.",
      );
      setExpressPaymentsLoading(false);
      return undefined;
    }
    let active = true;
    setExpressPaymentsLoading(true);
    setExpressPaymentsError("");
    const params = paymentsSummaryMode === "range"
      ? { start_date: paymentsSummaryStartDate, end_date: paymentsSummaryEndDate }
      : { payment_date: expressPaymentsDate };
    api.getUncached(
      express ? "/express-payments" : "/payments/summary",
      params,
    )
      .then((records) => {
        if (active) setExpressPayments(records);
      })
      .catch((error) => {
        if (!active) return;
        setExpressPayments([]);
        setExpressPaymentsError(apiError(error));
      })
      .finally(() => {
        if (active) setExpressPaymentsLoading(false);
      });
    return () => { active = false; };
  }, [
    express,
    expressPaymentsSummaryOpen,
    expressPaymentsDate,
    paymentsSummaryMode,
    paymentsSummaryStartDate,
    paymentsSummaryEndDate,
  ]);

  useEffect(() => {
    if (!expressPaymentsSummaryOpen) return undefined;
    if (paymentsSummaryMode === "range" && (
      !paymentsSummaryStartDate
      || !paymentsSummaryEndDate
      || paymentsSummaryStartDate > paymentsSummaryEndDate
    )) {
      setPaymentReconciliation(null);
      setPaymentReconciliationError("");
      setPaymentReconciliationLoading(false);
      return undefined;
    }

    let active = true;
    setPaymentReconciliation(null);
    setPaymentReconciliationLoading(true);
    setPaymentReconciliationError("");
    const params = paymentsSummaryMode === "range"
      ? { start_date: paymentsSummaryStartDate, end_date: paymentsSummaryEndDate }
      : { payment_date: expressPaymentsDate };
    api.getUncached("/payments/summary/combined", params)
      .then((result) => {
        if (active) setPaymentReconciliation(result);
      })
      .catch((error) => {
        if (!active) return;
        setPaymentReconciliation(null);
        setPaymentReconciliationError(apiError(error));
      })
      .finally(() => {
        if (active) setPaymentReconciliationLoading(false);
      });
    return () => { active = false; };
  }, [
    expressPaymentsSummaryOpen,
    expressPaymentsDate,
    paymentsSummaryMode,
    paymentsSummaryStartDate,
    paymentsSummaryEndDate,
  ]);

  const balanceCustomers = useMemo(() => filterSuperIQFoamBalanceCustomers(
    customers,
    isSuperIQFoamProfile && !express && excludeIntercompanyCustomers,
  ), [customers, excludeIntercompanyCustomers, express, isSuperIQFoamProfile]);
  const filteredCustomers = useMemo(() => balanceCustomers.filter((customer) =>
    `${customer.name} ${customer.phone || ""} ${customer.email || ""}`.toLowerCase().includes(query.trim().toLowerCase()),
  ), [balanceCustomers, query]);
  const balanceCentsByCustomer = useMemo(() => {
    const balances = invoices.reduce((totals, invoice) => {
      if (!["void", "draft"].includes(invoice.status)) {
        totals[invoice.customer_id] = (totals[invoice.customer_id] || 0) + toCents(invoice.outstanding);
      }
      return totals;
    }, {});
    customers.forEach((customer) => {
      if (express ? customer.other_balance_express : !customer.other_balance_express) {
        balances[customer.id] = (balances[customer.id] || 0) + toCents(customer.other_balance);
      }
    });
    return balances;
  }, [invoices, customers, express]);
  const customerCounts = useMemo(() => balanceCustomers.reduce((counts, customer) => {
    if ((balanceCentsByCustomer[customer.id] || 0) > 0) counts.withBalance += 1;
    else counts.withoutBalance += 1;
    return counts;
  }, { withBalance: 0, withoutBalance: 0 }), [balanceCustomers, balanceCentsByCustomer]);
  const totalOutstandingCents = balanceCustomers.reduce(
    (total, customer) => total + (balanceCentsByCustomer[customer.id] || 0),
    0,
  );
  const downloadBalances = async () => {
    if (downloadingBalances) return;
    setDownloadingBalances(true);
    try {
      await downloadCustomerBalancePdf(balanceCustomers, balanceCentsByCustomer, {
        express,
        generatedDate: today(),
      });
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setDownloadingBalances(false);
    }
  };
  const visibleCustomers = filteredCustomers.filter((customer) => {
    const hasBalance = (balanceCentsByCustomer[customer.id] || 0) > 0;
    return balanceFilter === "all" || (balanceFilter === "with-balance" ? hasBalance : !hasBalance);
  });

  const openProfile = async (customer) => {
    setProfile({ customer, summary: null });
    setProfileLoading(true);
    try {
      const summary = await api.get(`/customers/${customer.id}/summary`, express ? { express_only: true } : undefined);
      setProfile({ customer, summary });
    } catch (error) {
      setProfile(null);
      toast.error(apiError(error));
    } finally {
      setProfileLoading(false);
    }
  };

  const openPayment = async (invoice) => {
    setPayment(newPayment(invoice));
  };

  const openProfilePayment = () => {
    if (!profile?.customer || profile.customer.customer_deleted) return;
    setPayment({
      profilePayment: true,
      customer_id: profile.customer.id,
      method: "Cash",
      receiving_on: "",
      date: today(),
      reference: "",
      notes: "",
      selected_invoice_ids: [],
      allocation_amounts: {},
      allocation_idempotency_keys: {},
      advance_idempotency_key: newKey(),
    });
  };

  const toggleProfilePaymentInvoice = (invoice, checked) => {
    setPayment((current) => {
      if (!current?.profilePayment) return current;
      const selectedInvoiceIds = checked
        ? [...current.selected_invoice_ids, invoice.id]
        : current.selected_invoice_ids.filter((id) => id !== invoice.id);
      return {
        ...current,
        selected_invoice_ids: selectedInvoiceIds,
        allocation_amounts: checked
          ? { ...current.allocation_amounts, [invoice.id]: "" }
          : current.allocation_amounts,
        allocation_idempotency_keys: checked
          ? {
            ...current.allocation_idempotency_keys,
            [invoice.id]: current.allocation_idempotency_keys[invoice.id] || newKey(),
          }
          : current.allocation_idempotency_keys,
      };
    });
  };

  const openOtherBalancePayment = () => {
    const customer = profile.customer;
    setPayment({
      ...newPayment({ customer_name: customer.name, number: "Other balance", outstanding: profile.summary.other_balance }),
      otherBalanceCustomerId: customer.id,
    });
  };

  const refreshProfile = async () => {
    if (!profile?.customer) return;
    const summary = await api.get(`/customers/${profile.customer.id}/summary`, express ? { express_only: true } : undefined);
    setProfile((current) => current ? { ...current, summary } : current);
  };

  const reverseOtherBalancePayment = async (record) => {
    const reason = window.prompt(`Reverse payment of ${fmtMoney(record.amount)}? Enter a reason:`);
    if (!reason || !reason.trim()) return;
    try {
      await api.post(`/payments/${record.id}/reverse`, { reason: reason.trim() });
      toast.success("Payment reversed");
      await Promise.all([refreshProfile(), loadCustomers()]);
    } catch (error) { toast.error(apiError(error)); }
  };

  const performInvoicePaymentAction = async (record, action, reason, supervisorAuthorization) => {
    const isReinstate = action === "reinstate_payment";
    try {
      await api.post(invoicePaymentActionPath(record.id, action), {
        reason,
        supervisor_authorization: supervisorAuthorization,
      });
      setPendingPaymentReverse(null);
      setSupervisorPassword("");
      toast.success(isReinstate ? "Payment reinstated" : "Payment reversed");
      await Promise.all([refreshProfile(), loadCustomers()]);
    } catch (error) { toast.error(apiError(error)); }
  };

  const requestInvoicePaymentAction = (record, action = "reverse_payment") => {
    const isReinstate = action === "reinstate_payment";
    const verb = isReinstate ? "Reinstate" : "Reverse";
    const reason = window.prompt(`${verb} payment of ${fmtMoney(record.amount)}? Enter a reason:`);
    if (reason === null) return;
    if (!reason.trim()) return toast.error("A reason is required");
    const pendingAction = { record, action, reason: reason.trim() };
    if ((!isReinstate && record.advance_payment) || user?.can_skip_supervisor_approval) {
      performInvoicePaymentAction(record, action, pendingAction.reason);
    } else {
      setPendingPaymentReverse(pendingAction);
    }
  };

  const authorizePaymentReverse = async (event) => {
    event.preventDefault();
    if (!pendingPaymentReverse || !supervisorPassword || authorizingReverse) return;
    setAuthorizingReverse(true);
    try {
      const { record, action } = pendingPaymentReverse;
      const approval = await api.post(`/invoices/${record.invoice_id}/authorize-action`, {
        password: supervisorPassword,
        action,
        target_id: record.id,
      });
      await performInvoicePaymentAction(
        record, action, pendingPaymentReverse.reason, approval.authorization_id,
      );
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setAuthorizingReverse(false);
    }
  };

  const recordPayment = async (overpaymentChoice = null) => {
    if (!payment || saving) return;
    const amount = payment.profilePayment
      ? profilePaymentAmountCents / 100
      : Number(payment.amount);
    if (!(amount > 0)) {
      toast.error(payment.profilePayment
        ? "Enter the amount paid for the selected invoice(s)"
        : "Amount must be greater than 0");
      return;
    }
    if (payment.method !== "Cash" && !payment.receiving_on) {
      toast.error("Select where the payment was received");
      return;
    }
    if (payment.profilePayment) {
      const invoicesForPayment = getPayableCustomerInvoices(
        payment.customer_id,
        invoices,
        expressInvoices,
      );
      const allocations = payment.selected_invoice_ids.map((invoice_id) => {
        const invoice = invoicesForPayment.find((item) => item.id === invoice_id);
        const breakdown = calculateInvoicePaymentBreakdownCents(
          payment.allocation_amounts[invoice_id],
          invoice?.outstanding,
        );
        return {
          invoice_id,
          amount: breakdown.appliedCents / 100,
        };
      });
      const appliedCents = allocations.reduce((total, allocation) => total + toCents(allocation.amount), 0);
      const validation = validateCustomerInvoiceAllocations(
        appliedCents / 100,
        payment.customer_id,
        allocations,
        invoicesForPayment,
      );
      if (!validation.valid) {
        toast.error(validation.message);
        return;
      }

      const overageCents = profilePaymentAmountCents - validation.totalCents;
      if (overageCents > 0 && !overpaymentChoice) {
        setPendingPaymentOverage({
          overageCents,
          paymentCents: profilePaymentAmountCents,
          appliedCents: validation.totalCents,
          overpayments: profilePaymentOverpayments,
        });
        return;
      }

      const receiptCents = overageCents > 0 && overpaymentChoice === "cap"
        ? validation.totalCents
        : profilePaymentAmountCents;
      const receiptAmount = receiptCents / 100;
      const selectedInvoices = allocations.map(({ invoice_id }) =>
        invoicesForPayment.find((invoice) => invoice.id === invoice_id),
      );
      const isExpressPayment = selectedInvoices[0]?.invoice_type === "express";
      setSaving(true);
      let advanceRecorded = false;
      let appliedCount = 0;
      try {
        const advance = await api.post(`/customers/${payment.customer_id}/advance-payments`, {
          amount: receiptAmount,
          method: payment.method,
          receiving_on: payment.receiving_on,
          date: payment.date,
          reference: payment.reference,
          notes: payment.notes,
          express: isExpressPayment,
          idempotency_key: payment.advance_idempotency_key,
        });
        advanceRecorded = true;
        if (
          advance.customer_id !== payment.customer_id
          || !advance.advance_payment
          || Boolean(advance.express) !== Boolean(isExpressPayment)
          || Math.round(Number(advance.amount) * 100) !== receiptCents
        ) {
          throw new Error("This payment key belongs to a different advance payment. Check the customer's advance payment history.");
        }

        for (const allocation of allocations) {
          await api.post(
            `/customers/${payment.customer_id}/advance-payments/${advance.id}/apply`,
            {
              invoice_id: allocation.invoice_id,
              amount: Number(allocation.amount),
              idempotency_key: payment.allocation_idempotency_keys[allocation.invoice_id],
            },
          );
          appliedCount += 1;
        }

        setPayment(null);
        setPendingPaymentOverage(null);
        toast.success(
          overageCents > 0 && overpaymentChoice === "advance"
            ? `Payment applied to invoices; ${fmtMoney(overageCents / 100)} added to advance payment`
            : "Payment recorded and applied to the selected invoices",
        );
        try {
          await Promise.all([refreshProfile(), loadCustomers()]);
        } catch (error) {
          toast.error(`Payment recorded, but balances could not be refreshed: ${apiError(error)}`);
        }
      } catch (error) {
        if (advanceRecorded) {
          toast.error(
            `Payment recorded; ${appliedCount} of ${allocations.length} invoice allocations completed. `
            + `Any unapplied amount remains available as advance credit. ${apiError(error)}`,
          );
          setPayment((current) => current ? { ...current, submissionLocked: true } : current);
          try {
            await Promise.all([refreshProfile(), loadCustomers()]);
          } catch (refreshError) {
            toast.error(`Payment balances could not be refreshed: ${apiError(refreshError)}`);
          }
        } else {
          toast.error(apiError(error));
          if (advanceRecorded) {
            setPayment((current) => current ? { ...current, submissionLocked: true } : current);
          }
        }
      } finally {
        setSaving(false);
      }
      return;
    }
    setSaving(true);
    try {
      const { invoice, otherBalanceCustomerId, idempotency_key, ...paymentDetails } = payment;
      if (otherBalanceCustomerId) {
        await api.post(`/customers/${otherBalanceCustomerId}/other-balance/pay`, { ...paymentDetails, note: paymentDetails.notes, amount, express });
      } else {
        await api.post(`/invoices/${invoice.id}/payments`, { ...paymentDetails, idempotency_key, amount });
      }
      setPayment(null);
      toast.success("Payment recorded");
      try {
        await Promise.all([refreshProfile(), loadCustomers()]);
      } catch (error) {
        toast.error(`Payment recorded, but balances could not be refreshed: ${apiError(error)}`);
      }
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setSaving(false);
    }
  };

  const openBankDeposit = () => {
    setBankDeposit({
      amount: "",
      date: today(),
      bank_name: "",
      reference: "",
      notes: "",
      idempotency_key: newKey(),
    });
  };

  const recordBankDeposit = async (event) => {
    event.preventDefault();
    if (!bankDeposit || savingBankDeposit) return;
    setSavingBankDeposit(true);
    try {
      await api.post("/bank-deposits", {
        ...bankDeposit,
        amount: Number(bankDeposit.amount),
      });
      setBankDeposit(null);
      toast.success(`Bank deposit recorded for ${fmtDate(bankDeposit.date)}. It will appear separately in the Daily Report.`);
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setSavingBankDeposit(false);
    }
  };

  const profilePaymentInvoices = getPayableCustomerInvoices(
    profile?.customer?.id,
    invoices,
    expressInvoices,
  );
  const selectedProfilePaymentInvoices = payment?.profilePayment
    ? payment.selected_invoice_ids
      .map((id) => profilePaymentInvoices.find((invoice) => invoice.id === id))
      .filter(Boolean)
    : [];
  const firstSelectedProfilePaymentInvoice = selectedProfilePaymentInvoices[0];
  const profilePaymentAmountCents = payment?.profilePayment
    ? selectedProfilePaymentInvoices.reduce(
      (total, invoice) => total + toCents(payment.allocation_amounts[invoice.id]),
      0,
    )
    : 0;
  const profilePaymentAppliedCents = payment?.profilePayment
    ? selectedProfilePaymentInvoices.reduce(
      (total, invoice) => total + calculateInvoicePaymentBreakdownCents(
        payment.allocation_amounts[invoice.id],
        invoice.outstanding,
      ).appliedCents,
      0,
    )
    : 0;
  const profilePaymentOverpayments = payment?.profilePayment
    ? selectedProfilePaymentInvoices
      .map((invoice) => {
        const breakdown = calculateInvoicePaymentBreakdownCents(
          payment.allocation_amounts[invoice.id],
          invoice.outstanding,
        );
        const outstandingCents = toCents(invoice.outstanding);
        return {
          invoiceNumber: invoice.number,
          enteredCents: breakdown.paidCents,
          outstandingCents,
          overageCents: breakdown.overageCents,
        };
      })
      .filter((overpayment) => overpayment.overageCents > 0)
    : [];

  return (
    <div>
      <PageHeader title={express ? "Express Website Payments and Balances" : "Clients Payments and Balances"} subtitle={loading ? "Loading clients..." : `${balanceCustomers.length} clients`}>
        {!express
          && user?.company_id === "superiqfoam"
          && user?.is_primary_owner
          && user?.is_owner
          && !user?.is_worker && (
            <Btn
              variant="outline"
              onClick={openBankDeposit}
              data-testid="record-bank-deposit-btn"
            >
              <Landmark size={16} /> Record Bank Deposit
            </Btn>
        )}
        {user?.company_id === "superiqfoam" && (
          <Btn
            variant="outline"
            onClick={downloadBalances}
            disabled={loading || downloadingBalances}
            data-testid={express ? "express-client-balances-pdf" : "client-balances-pdf"}
          >
            <Download size={16} /> {downloadingBalances ? "Generating PDF..." : "Download all balances"}
          </Btn>
        )}
        <Btn
          variant="outline"
          onClick={() => {
            setPaymentsSummaryMode("day");
            setExpressPaymentsDate(today());
            setPaymentsSummaryStartDate(today());
            setPaymentsSummaryEndDate(today());
            setExpressPayments([]);
            setExpressPaymentsError("");
            setExpressPaymentsLoading(true);
            setPaymentReconciliation(null);
            setPaymentReconciliationError("");
            setPaymentReconciliationLoading(!express);
            setExpressPaymentsSummaryOpen(true);
          }}
          data-testid={express ? "express-payments-summary-open" : "payments-summary-open"}
        >
          <ReceiptText size={16} /> Payment Summary
        </Btn>
      </PageHeader>

      <Card className="p-4 mb-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search clients..."
            aria-label="Search clients"
            data-testid="client-payments-search"
            className="w-full rounded-lg border border-input pl-9 pr-3 py-2.5 text-sm outline-none focus:border-primary"
          />
        </div>
        {isSuperIQFoamProfile && !express && (
          <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={excludeIntercompanyCustomers}
              onChange={(event) => setExcludeIntercompanyCustomers(event.target.checked)}
              className="mt-0.5 h-4 w-4 accent-primary"
              data-testid="exclude-intercompany-balance-customers"
            />
            <span>
              Exclude these 4 clients from the list and balance totals
              <span className="mt-0.5 block text-xs text-slate-400">
                IQ FOAM MANUFACTURE, IQ PLASTICS, IQFOAM MANUFACTURING, IQFOAM WHOLESALERS
              </span>
            </span>
          </label>
        )}
      </Card>

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { id: "all", title: "All clients", count: balanceCustomers.length, amount: null, cls: "border-slate-200" },
          { id: "with-balance", title: "Clients with balance", count: customerCounts.withBalance, amount: fmtMoney(totalOutstandingCents / 100), cls: "border-red-200" },
          { id: "without-balance", title: "Clients with no balance", count: customerCounts.withoutBalance, amount: null, cls: "border-emerald-200" },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setBalanceFilter(item.id)}
            aria-pressed={balanceFilter === item.id}
            data-testid={`client-balance-filter-${item.id}`}
            className={`rounded-lg border bg-white p-4 text-left shadow-sm transition-colors ${item.cls} ${balanceFilter === item.id ? "ring-2 ring-primary/30" : "hover:bg-slate-50"}`}
          >
            <span className="block text-xs font-semibold text-slate-500">{item.title}</span>
            <span className="mt-1 block text-xl font-bold text-slate-800">{item.count}</span>
            {item.amount !== null && <span className="mt-1 block text-sm font-mono font-semibold text-red-600">Total outstanding: {item.amount}</span>}
          </button>
        ))}
      </div>

      <Card className="overflow-hidden">
        {loading ? <p className="p-6 text-sm text-slate-400" role="status">Loading clients...</p> : visibleCustomers.length === 0 ? (
          <Empty
            icon={Wallet}
            title={filteredCustomers.length === 0 ? "No clients found" : balanceFilter === "with-balance" ? "No clients with a balance" : "No clients without a balance"}
            hint={query ? "Try changing your search." : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-400 bg-slate-50 border-b border-border">
                  <th className="px-4 py-3 font-semibold">Client</th>
                  <th className="px-4 py-3 font-semibold">Phone</th>
                  {priceZonesEnabled && <th className="px-4 py-3 font-semibold">Zone</th>}
                  <th className="px-4 py-3 font-semibold">Payment Terms</th>
                  <th className="px-4 py-3 font-semibold text-right">Outstanding</th>
                  <th className="px-4 py-3 font-semibold text-right">Details</th>
                </tr>
              </thead>
              <tbody>
                {visibleCustomers.map((customer) => (
                  <tr key={customer.id} className="border-b border-border/60 hover:bg-slate-50" data-testid={`client-balance-row-${customer.id}`}>
                    <td className="px-4 py-3 font-semibold text-slate-800">{customer.name}{customer.customer_deleted && <Badge cls="ml-2 border-red-200 bg-red-50 text-red-700">Deleted customer</Badge>}</td>
                    <td className="px-4 py-3 text-slate-500">{customer.phone || "—"}</td>
                    {priceZonesEnabled && <td className="px-4 py-3"><Badge cls="bg-blue-50 text-blue-700 border-blue-200">Zone {customer.default_zone}</Badge></td>}
                    <td className="px-4 py-3 text-slate-500">{customer.payment_terms || "—"}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-red-600">{fmtMoney((balanceCentsByCustomer[customer.id] || 0) / 100)}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openProfile(customer)}
                        aria-label={`View balance for ${customer.name}`}
                        title="View client balances"
                        data-testid={`view-client-balance-${customer.id}`}
                        className="rounded-md p-2 text-slate-400 hover:bg-blue-50 hover:text-primary"
                      >
                        <Eye size={17} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={!!profile}
        onClose={() => setProfile(null)}
        title={profile?.customer.name || "Client details"}
        wide
      >
        {profileLoading || !profile?.summary ? (
          <p className="py-8 text-center text-sm text-slate-400" role="status">Loading client balances...</p>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {priceZonesEnabled && <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-xs text-slate-400">Most Used Zone</p>
                <p className="font-bold text-slate-800">{mostUsedZone(profile.summary.invoices, profile.customer.default_zone)}</p>
              </div>}
              {profile.customer.customer_deleted && <div className="rounded-lg border border-red-200 bg-red-50 p-3 sm:col-span-3">
                <p className="text-sm font-semibold text-red-700">Deleted customer</p>
                <p className="mt-1 text-xs text-red-600">Invoices and payments are retained as financial history.</p>
              </div>}
              {(() => {
                const advancePaymentAmount = availableAdvancePayment(
                  profile.summary.advance_payments,
                  express,
                );
                return (
                  <div
                    className="rounded-lg bg-violet-50 p-3"
                    data-testid="client-advance-payment"
                  >
                    <p className="text-xs text-slate-400">Advance Payment</p>
                    {advancePaymentAmount > 0
                      ? <p className="font-mono font-bold text-violet-700">{fmtMoney(advancePaymentAmount)}</p>
                      : <p className="font-bold text-slate-500">No advance payment</p>}
                  </div>
                );
              })()}
              <div className="rounded-lg bg-blue-50 p-3">
                <p className="text-xs text-slate-400">Total Invoiced</p>
                <p className="font-mono font-bold text-slate-800">{fmtMoney(profile.summary.total_invoiced)}</p>
              </div>
              <div className="rounded-lg bg-red-50 p-3">
                <p className="text-xs text-slate-400">Outstanding</p>
                <p className="font-mono font-bold text-red-600" data-testid="client-outstanding">{fmtMoney(profile.summary.outstanding)}</p>
              </div>
              <div className="rounded-lg bg-emerald-50 p-3">
                <p className="text-xs text-slate-400">Payments Received</p>
                <p className="font-mono font-bold text-emerald-700">{fmtMoney(profile.summary.payments_received)}</p>
              </div>
              {!express && <div className="rounded-lg bg-amber-50 p-3" data-testid="client-combined-balance">
                {combinedPaymentsMode ? (
                  <>
                    <p className="text-xs text-slate-500">Total Balance</p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                      <p className="font-mono font-bold text-amber-800">
                        {fmtMoney(calculateCustomerCombinedBalanceCents(
                          profile.customer,
                          invoices,
                          expressInvoices,
                        ) / 100)}
                      </p>
                      <Btn
                        variant="success"
                        disabled={profile.customer.customer_deleted}
                        onClick={openProfilePayment}
                        data-testid="profile-total-balance-pay"
                      >
                        <CreditCard size={15} /> PAY
                      </Btn>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-slate-500">Total Balance (Standard + Express Website)</p>
                    <p className="font-mono font-bold text-amber-800">
                      {fmtMoney(calculateCustomerCombinedBalanceCents(
                        profile.customer,
                        invoices,
                        expressInvoices,
                      ) / 100)}
                    </p>
                  </>
                )}
              </div>}
            </div>

            {(express ? profile.customer.other_balance_express : !profile.customer.other_balance_express) && (
              <section className="rounded-lg border border-orange-200 bg-orange-50 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-orange-800">Other Balances (Old Invoices)</h4>
                    <p className="font-mono text-lg font-bold text-orange-700" data-testid="client-other-balance">{fmtMoney(profile.summary.other_balance)}</p>
                  </div>
                  <Btn
                    variant="success"
                    disabled={!(Number(profile.summary.other_balance) > 0)}
                    onClick={openOtherBalancePayment}
                    data-testid="pay-client-other-balance"
                  >Pay balance</Btn>
                </div>
              </section>
            )}

            <section>
              <h4 className="mb-2 text-sm font-bold text-slate-700">Invoice History</h4>
              {!profile.summary.invoices.length ? <p className="text-sm text-slate-400">No invoices.</p> : (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Invoice</th>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2 text-right">Total</th>
                        <th className="px-3 py-2 text-right">Outstanding</th>
                        <th className="px-3 py-2">Status</th>
                        {!combinedPaymentsMode && <th className="px-3 py-2 text-right">Action</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {profile.summary.invoices.map((invoice) => (
                        <tr key={invoice.id} className="border-t border-border/60">
                          <td className="px-3 py-2 font-mono font-semibold">{invoice.number || "DRAFT"}{invoice.customer_deleted && <Badge cls="ml-2 border-red-200 bg-red-50 text-red-700">Deleted customer</Badge>}</td>
                          <td className="px-3 py-2 text-slate-500">{fmtDate(invoice.date)}</td>
                          <td className="px-3 py-2 text-right font-mono">{fmtMoney(invoice.total)}</td>
                          <td className="px-3 py-2 text-right font-mono text-red-600">{fmtMoney(invoice.outstanding)}</td>
                          <td className="px-3 py-2"><Badge cls={STATUS_META[invoice.status]?.cls}>{STATUS_META[invoice.status]?.label || invoice.status}</Badge></td>
                          {!combinedPaymentsMode && <td className="px-3 py-2 text-right">
                            {invoice.outstanding > 0 && !["draft", "void"].includes(invoice.status) && (
                              <Btn
                                variant="success"
                                className="px-2.5 py-1.5 text-xs"
                                onClick={() => openPayment(invoice)}
                                data-testid={`make-payment-${invoice.id}`}
                              >
                                <CreditCard size={13} /> Make Payment
                              </Btn>
                            )}
                          </td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {(profile.summary.other_balance_payments || []).length > 0 && (
              <section>
                <h4 className="mb-2 text-sm font-bold text-slate-700">Other Balances Payments History</h4>
                <div className="space-y-1.5">
                  {profile.summary.other_balance_payments.map((record) => (
                    <div key={record.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm ${record.reversed ? "opacity-60" : ""}`} data-testid={`other-balance-payment-${record.id}`}>
                      <span className="text-slate-500">
                        {fmtDate(record.date)} · {record.method}{record.receiving_on ? ` · ${record.receiving_on}` : ""}
                        {record.reversed && <span className="ml-2 font-semibold text-red-600">Reversed</span>}
                      </span>
                      <div className="flex items-center gap-3">
                        <span className={`font-mono font-semibold ${record.reversed ? "line-through text-slate-400" : "text-emerald-600"}`}>{fmtMoney(record.amount)}</span>
                        {!record.reversed && <button type="button" onClick={() => reverseOtherBalancePayment(record)} className="text-xs text-red-500 hover:underline" data-testid={`reverse-other-balance-${record.id}`}>Reverse</button>}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section>
              <h4 className="mb-2 text-sm font-bold text-slate-700">Payments</h4>
              {!profile.summary.payments.length ? <p className="text-sm text-slate-400">No payments.</p> : (
                <div className="space-y-1.5">
                  {profile.summary.payments.map((record) => (
                    <div key={record.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm ${record.reversed ? "opacity-60" : ""}`}>
                      <span className="text-slate-500">
                        {fmtDate(record.date)} · {record.method} · {record.invoice_number || "Invoice"}
                        {record.customer_deleted && <Badge cls="ml-2 border-red-200 bg-red-50 text-red-700">Deleted customer</Badge>}
                        {record.reversed && <span className="ml-2 font-semibold text-red-600">Reversed</span>}
                        {record.archived && <span className="ml-2 font-semibold text-slate-500">Archived invoice</span>}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className={`font-mono font-semibold ${record.reversed ? "line-through text-slate-400" : "text-emerald-600"}`}>{fmtMoney(record.amount)}</span>
                        {!record.reversed && <button
                          type="button"
                          onClick={() => requestInvoicePaymentAction(record)}
                          className="text-xs text-red-500 hover:underline"
                          data-testid={`reverse-payment-${record.id}`}
                        >Reverse</button>}
                        {canReinstateInvoicePayment(record, user?.company_id) && <button
                          type="button"
                          onClick={() => requestInvoicePaymentAction(record, "reinstate_payment")}
                          className="text-xs text-emerald-700 hover:underline"
                          data-testid={`reinstate-payment-${record.id}`}
                        >Reinstate</button>}
                        <button
                          type="button"
                          onClick={() => setViewPayment(record)}
                          aria-label={`View payment details for ${record.invoice_number || "invoice"}`}
                          title="View payment details"
                          data-testid={`view-payment-${record.id}`}
                          className="rounded-md p-1.5 text-slate-400 hover:bg-blue-50 hover:text-primary"
                        >
                          <Eye size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </Modal>

      <Modal
        open={expressPaymentsSummaryOpen}
        onClose={() => setExpressPaymentsSummaryOpen(false)}
        title={express ? "Express Website Payments Summary" : "Payments Summary"}
        wide
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <Select
                label="Show payments for"
                value={paymentsSummaryMode}
                onChange={(event) => setPaymentsSummaryMode(event.target.value)}
                data-testid={express ? "express-payments-summary-mode" : "payments-summary-mode"}
              >
                <option value="day">One day</option>
                <option value="range">Date range</option>
              </Select>
              {paymentsSummaryMode === "day" ? (
                <Input
                  label="Payment date"
                  type="date"
                  value={expressPaymentsDate}
                  onChange={(event) => setExpressPaymentsDate(event.target.value || today())}
                  data-testid={express ? "express-payments-summary-date" : "payments-summary-date"}
                />
              ) : (
                <>
                  <Input
                    label="From"
                    type="date"
                    value={paymentsSummaryStartDate}
                    onChange={(event) => setPaymentsSummaryStartDate(event.target.value)}
                    data-testid={express ? "express-payments-summary-start-date" : "payments-summary-start-date"}
                  />
                  <Input
                    label="To"
                    type="date"
                    min={paymentsSummaryStartDate || undefined}
                    value={paymentsSummaryEndDate}
                    onChange={(event) => setPaymentsSummaryEndDate(event.target.value)}
                    data-testid={express ? "express-payments-summary-end-date" : "payments-summary-end-date"}
                  />
                </>
              )}
            </div>
            <div className="flex flex-wrap gap-3">
              <div className="rounded-lg bg-emerald-50 px-4 py-2">
                <p className="text-xs text-slate-500">
                  {express ? "Express Website Payments" : "Clients Payments and Balances"}
                  {" "}{paymentsSummaryMode === "day" ? "on this date" : "in this period"}
                </p>
                <p className="font-mono font-bold text-emerald-700" data-testid={express ? "express-payments-summary-total" : "payments-summary-total"}>
                  {paymentReconciliationLoading
                    ? "Loading..."
                    : paymentReconciliationError
                      ? "Unavailable"
                      : (express
                        ? !paymentReconciliation?.can_view_express
                        : !paymentReconciliation?.can_view_standard)
                        ? "Restricted"
                        : paymentReconciliation?.status !== "complete"
                          || paymentReconciliation?.breakdown_status !== "complete"
                          ? "Unavailable"
                          : fmtMoney(express
                            ? paymentReconciliation.express_total
                            : paymentReconciliation.standard_total)}
                </p>
              </div>
              {!express && <>
                <div className="rounded-lg bg-blue-50 px-4 py-2">
                  <p className="text-xs text-slate-500">Express Website Payments and Balances</p>
                  <p className="font-mono font-bold text-blue-700" data-testid="combined-express-payments-total">
                    {paymentReconciliationLoading
                      ? "Loading..."
                      : paymentReconciliationError
                        ? "Unavailable"
                        : !paymentReconciliation?.can_view_express
                          ? "Restricted"
                          : paymentReconciliation?.status !== "complete"
                          || paymentReconciliation?.breakdown_status !== "complete"
                          ? "Unavailable"
                          : fmtMoney(paymentReconciliation.express_total)}
                  </p>
                </div>
                <div className="rounded-lg bg-amber-50 px-4 py-2">
                  <p className="text-xs text-slate-500">Clients Payments and Balances</p>
                  <p className="font-mono font-bold text-amber-700" data-testid="combined-standard-payments-total">
                    {paymentReconciliationLoading
                      ? "Loading..."
                      : paymentReconciliationError
                        ? "Unavailable"
                        : !paymentReconciliation?.can_view_standard
                          ? "Restricted"
                          : paymentReconciliation?.status !== "complete"
                          || paymentReconciliation?.breakdown_status !== "complete"
                          ? "Unavailable"
                          : fmtMoney(paymentReconciliation.standard_total)}
                  </p>
                </div>
                <div className="rounded-lg bg-violet-50 px-4 py-2">
                  <p className="text-xs text-slate-500">Combined payments total</p>
                  <p className="font-mono font-bold text-violet-700" data-testid="combined-payments-total">
                    {paymentReconciliationLoading
                      ? "Loading..."
                      : paymentReconciliationError
                        ? "Unavailable"
                        : !paymentReconciliation?.can_view_combined
                          ? "Restricted"
                        : paymentReconciliation?.status !== "complete"
                          ? "Unavailable"
                          : fmtMoney(paymentReconciliation.total_value)}
                  </p>
                </div>
              </>}
              {express && <div className="rounded-lg bg-blue-50 px-4 py-2">
                <p className="text-xs text-slate-500">Automatically included in Daily Report</p>
                <p className="font-mono font-bold text-blue-700" data-testid="express-payments-report-total">
                  {paymentReconciliationLoading
                    ? "Loading..."
                    : paymentReconciliationError
                      ? "Unavailable"
                      : !paymentReconciliation?.can_view_express
                        ? "Restricted"
                        : paymentReconciliation?.status !== "complete"
                          || paymentReconciliation?.breakdown_status !== "complete"
                          ? "Unavailable"
                          : fmtMoney(paymentReconciliation.express_total)}
                </p>
              </div>}
            </div>
          </div>

          {expressPaymentsError && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{expressPaymentsError}</p>}
          {paymentReconciliationError && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              Payment reconciliation could not be loaded: {paymentReconciliationError}
            </p>
          )}
          {paymentReconciliation?.status === "incomplete" && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {paymentReconciliation.invalid_amount_count > 0
                ? `Payment total unavailable: ${paymentReconciliation.invalid_amount_count} payment(s) have no valid amount.`
                : paymentReconciliation.incomplete_reason}
            </p>
          )}
          {paymentReconciliation?.breakdown_status === "incomplete" && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">
              {paymentReconciliation.unclassified_count > 0
                ? paymentReconciliation.unclassified_included
                  ? paymentReconciliation.unclassified_total == null
                    ? `${paymentReconciliation.unclassified_count} payment(s) with missing invoice/type links are counted, but their amount total is unavailable.`
                    : `${paymentReconciliation.unclassified_count} payment(s) with missing invoice/type links are included in the combined total (${fmtMoney(paymentReconciliation.unclassified_total)}), but cannot be assigned to Clients or Express.`
                  : `${paymentReconciliation.unclassified_count} unclassified payment(s) cannot be included within this account's permitted payment scope.`
                : `${paymentReconciliation.type_mismatch_count} payment(s) have an invoice type that conflicts with their recorded payment type; category totals are unavailable.`}
            </p>
          )}
          {paymentReconciliation?.archived_invoice_payment_count > 0 && (
            <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800" role="status">
              The combined total includes {paymentReconciliation.archived_invoice_payment_count} active payment(s) linked to archived invoices.
            </p>
          )}
          {paymentReconciliation?.excluded_advance_allocation_count > 0 && (
            <p className="text-xs text-slate-500" role="status">
              {paymentReconciliation.excluded_advance_allocation_count} advance allocation(s) are excluded because the original advance payment is counted once.
            </p>
          )}
          {paymentReconciliation?.unclassified_payments?.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-amber-200" role="region" aria-label="Unclassified payment records">
              <p className="bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
                Unclassified records included in the combined total
              </p>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Client</th>
                    <th className="px-3 py-2">Reference</th>
                    <th className="px-3 py-2">Record ID</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {paymentReconciliation.unclassified_payments.map((record) => (
                    <tr key={record.id} className="border-t border-border/60">
                      <td className="px-3 py-2">{fmtDate(record.date) || "—"}</td>
                      <td className="px-3 py-2">{record.customer_name || "—"}</td>
                      <td className="px-3 py-2">{record.reference || record.invoice_number || "—"}</td>
                      <td className="px-3 py-2 font-mono text-xs">{record.id || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold">
                        {record.amount == null ? "Unavailable" : fmtMoney(record.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {expressPaymentsLoading ? (
            <p className="py-8 text-center text-sm text-slate-400" role="status">Loading payments...</p>
          ) : expressPayments.length === 0 ? (
            <Empty title={`No ${express ? "Express Website " : ""}payments ${paymentsSummaryMode === "day" ? "on this date" : "in this period"}`} />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Client</th>
                    <th className="px-3 py-2">Invoice</th>
                    <th className="px-3 py-2">Method</th>
                    <th className="px-3 py-2">Reference / notes</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {expressPayments.map((record) => (
                    <tr key={record.id} className="border-t border-border/60">
                      <td className="px-3 py-2 font-semibold text-slate-800">{record.customer_name || "—"}</td>
                      <td className="px-3 py-2">
                        {record.invoice_number || "—"}
                        {record.archived_invoice && <span className="ml-1 text-xs text-amber-700">(archived)</span>}
                        {record.invoice_missing && <span className="ml-1 text-xs text-amber-700">(invoice unavailable)</span>}
                      </td>
                      <td className="px-3 py-2">{record.method || "—"}</td>
                      <td className="px-3 py-2 text-slate-500">{[record.reference, record.notes].filter(Boolean).join(" · ") || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold text-emerald-700">
                        {record.amount == null ? "Unavailable" : fmtMoney(record.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>

      <Modal open={!!viewPayment} onClose={() => setViewPayment(null)} title="Payment Details" wide>
        {viewPayment && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["Invoice", viewPayment.invoice_number || "—"],
                ["Date", fmtDate(viewPayment.date) || "—"],
                ["Method", viewPayment.method || "—"],
                ["Receiving on", viewPayment.receiving_on || "—"],
                ["Amount", fmtMoney(viewPayment.amount)],
                ["Reference", viewPayment.reference || "—"],
                ["Notes", viewPayment.notes || "—"],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-border bg-slate-50 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{value}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!bankDeposit} onClose={() => setBankDeposit(null)} title="Record Bank Deposit">
        {bankDeposit && (
          <form onSubmit={recordBankDeposit} className="space-y-4" data-testid="bank-deposit-form">
            <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">
              Internal transfer from cash to bank. It is listed separately in the Daily Report and does not change client payments, expenses, or profit.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Amount (R)"
                type="number"
                min="0.01"
                step="0.01"
                required
                value={bankDeposit.amount}
                onChange={(event) => setBankDeposit({ ...bankDeposit, amount: event.target.value })}
                data-testid="bank-deposit-amount"
              />
              <Input
                label="Deposit date"
                type="date"
                required
                value={bankDeposit.date}
                onChange={(event) => setBankDeposit({ ...bankDeposit, date: event.target.value })}
                data-testid="bank-deposit-date"
              />
            </div>
            <Input
              label="Bank / account"
              required
              maxLength={120}
              value={bankDeposit.bank_name}
              onChange={(event) => setBankDeposit({ ...bankDeposit, bank_name: event.target.value })}
              data-testid="bank-deposit-bank"
            />
            <Input
              label="Bank reference (optional)"
              maxLength={200}
              value={bankDeposit.reference}
              onChange={(event) => setBankDeposit({ ...bankDeposit, reference: event.target.value })}
              data-testid="bank-deposit-reference"
            />
            <Textarea
              label="Notes (optional)"
              rows={2}
              maxLength={1000}
              value={bankDeposit.notes}
              onChange={(event) => setBankDeposit({ ...bankDeposit, notes: event.target.value })}
              data-testid="bank-deposit-notes"
            />
            <div className="flex justify-end gap-2">
              <Btn type="button" variant="outline" onClick={() => setBankDeposit(null)}>Cancel</Btn>
              <Btn type="submit" variant="success" disabled={savingBankDeposit} data-testid="confirm-bank-deposit">
                {savingBankDeposit ? "Saving..." : "Record Deposit"}
              </Btn>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={!!pendingPaymentReverse && !user?.can_skip_supervisor_approval}
        onClose={() => { setPendingPaymentReverse(null); setSupervisorPassword(""); }}
        title="Supervisor approval required"
      >
        <form onSubmit={authorizePaymentReverse} className="space-y-4" data-testid="payment-action-authorization-form">
          <p className="text-sm text-slate-600">Enter the supervisor password to {pendingPaymentReverse?.action === "reinstate_payment" ? "reinstate" : "reverse"} this payment. This approval is required for every user role.</p>
          <Input
            label="Supervisor password"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            value={supervisorPassword}
            onChange={(event) => setSupervisorPassword(event.target.value)}
            data-testid="supervisor-password-input"
          />
          <div className="flex justify-end gap-2">
            <Btn type="button" variant="outline" onClick={() => { setPendingPaymentReverse(null); setSupervisorPassword(""); }}>Cancel</Btn>
            <Btn type="submit" disabled={authorizingReverse} data-testid="authorize-payment-action-btn">{authorizingReverse ? "Checking..." : "Approve action"}</Btn>
          </div>
        </form>
      </Modal>

      <Modal open={!!payment} onClose={() => setPayment(null)} title="Make Payment">
        {payment && (
          payment.profilePayment ? (
            <div className="space-y-4">
              <p className="text-sm font-semibold text-slate-600">{profile?.customer.name}</p>
              <div className="space-y-3">
                <p className="text-sm text-slate-600">
                  Select invoice(s) and enter the payment amount for each. The payment total is calculated from these amounts.
                  If an amount is above an invoice balance, Confirm Payment lets you add the extra to advance or cap it at the balance.
                  Selected invoices must be the same type.
                </p>
                {profilePaymentInvoices.length === 0 ? (
                  <Empty title="No issued invoices with an outstanding balance" />
                ) : (
                  <div className="max-h-72 overflow-auto rounded-lg border border-border">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Select</th>
                          <th className="px-3 py-2">Invoice Number</th>
                          <th className="px-3 py-2">Invoice Date</th>
                          <th className="px-3 py-2 text-right">Invoice Amount</th>
                          <th className="px-3 py-2 text-right">Outstanding</th>
                        </tr>
                      </thead>
                      <tbody>
                        {profilePaymentInvoices.map((invoice) => {
                          const checked = payment.selected_invoice_ids.includes(invoice.id);
                          const invoiceType = invoice.invoice_type === "express" ? "express" : "standard";
                          const firstSelectedType = firstSelectedProfilePaymentInvoice?.invoice_type === "express"
                            ? "express"
                            : "standard";
                          const incompatible = firstSelectedProfilePaymentInvoice
                            && invoiceType !== firstSelectedType;
                          return (
                            <tr key={invoice.id} className="border-t border-border/60">
                              <td className="px-3 py-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={saving || payment.submissionLocked || (!checked && incompatible)}
                                  onChange={(event) => toggleProfilePaymentInvoice(invoice, event.target.checked)}
                                  aria-label={`Select invoice ${invoice.number}`}
                                  data-testid={`profile-payment-invoice-${invoice.id}`}
                                />
                              </td>
                              <td className="px-3 py-2 font-mono font-semibold">{invoice.number}</td>
                              <td className="px-3 py-2">{fmtDate(invoice.date) || "—"}</td>
                              <td className="px-3 py-2 text-right font-mono">{fmtMoney(invoice.total)}</td>
                              <td className="px-3 py-2 text-right font-mono text-red-600">{fmtMoney(invoice.outstanding)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {selectedProfilePaymentInvoices.map((invoice) => (
                  <Input
                    key={invoice.id}
                    label={`Amount paid · Invoice ${invoice.number} (balance ${fmtMoney(invoice.outstanding)})`}
                    type="number"
                    min="0.01"
                    step="0.01"
                    disabled={saving || payment.submissionLocked}
                    value={payment.allocation_amounts[invoice.id]}
                    onChange={(event) => setPayment({
                      ...payment,
                      allocation_amounts: {
                        ...payment.allocation_amounts,
                        [invoice.id]: event.target.value,
                      },
                    })}
                    data-testid={`profile-payment-allocation-${invoice.id}`}
                  />
                ))}
                <p
                  className={`text-sm font-semibold ${
                    profilePaymentAmountCents > profilePaymentAppliedCents ? "text-amber-700" : "text-slate-600"
                  }`}
                  data-testid="profile-payment-allocation-total"
                >
                  Payment total: {fmtMoney(profilePaymentAmountCents / 100)} · Applied to invoices: {fmtMoney(profilePaymentAppliedCents / 100)}
                  {profilePaymentAmountCents > profilePaymentAppliedCents
                    && ` · Extra: ${fmtMoney((profilePaymentAmountCents - profilePaymentAppliedCents) / 100)}`}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Select
                  label="Payment Method"
                  value={payment.method}
                  disabled={saving || payment.submissionLocked}
                  onChange={(event) => setPayment({ ...payment, method: event.target.value })}
                >
                  {PAYMENT_METHODS.map((method) => <option key={method}>{method}</option>)}
                </Select>
                <Input
                  label="Date"
                  type="date"
                  disabled={saving || payment.submissionLocked}
                  value={payment.date}
                  onChange={(event) => setPayment({ ...payment, date: event.target.value })}
                />
              </div>
              <Select
                label="Receiving on"
                value={payment.receiving_on}
                disabled={saving || payment.submissionLocked}
                onChange={(event) => setPayment({ ...payment, receiving_on: event.target.value })}
              >
                <option value="">Select receiving account</option>
                {RECEIVING_OPTIONS.map((option) => <option key={option}>{option}</option>)}
              </Select>
              <Input
                label="Reference (optional)"
                disabled={saving || payment.submissionLocked}
                value={payment.reference}
                onChange={(event) => setPayment({ ...payment, reference: event.target.value })}
              />
              <Textarea
                label="Notes (optional)"
                rows={2}
                disabled={saving || payment.submissionLocked}
                value={payment.notes}
                onChange={(event) => setPayment({ ...payment, notes: event.target.value })}
              />
              <div className="flex justify-end gap-2">
                <Btn variant="outline" disabled={saving} onClick={() => setPayment(null)}>Cancel</Btn>
                <Btn
                  variant="success"
                  disabled={saving || payment.submissionLocked || payment.selected_invoice_ids.length === 0}
                  onClick={() => recordPayment()}
                  data-testid="confirm-client-payment"
                >
                  {saving ? "Saving..." : "Confirm Payment"}
                </Btn>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-slate-500">
                {payment.invoice.customer_name} · {payment.invoice.number || "Invoice"} · Outstanding: {fmtMoney(payment.invoice.outstanding)}
              </p>
              <Input
                label="Amount (R)"
                type="number"
                min="0.01"
                step="0.01"
                value={payment.amount}
                onChange={(event) => setPayment({ ...payment, amount: event.target.value })}
                data-testid="client-payment-amount"
              />
              <div className="grid grid-cols-2 gap-3">
                <Select label="Payment Method" value={payment.method} onChange={(event) => setPayment({ ...payment, method: event.target.value })}>
                  {PAYMENT_METHODS.map((method) => <option key={method}>{method}</option>)}
                </Select>
                <Input label="Date" type="date" value={payment.date} onChange={(event) => setPayment({ ...payment, date: event.target.value })} />
              </div>
              <Select label="Receiving on" value={payment.receiving_on} onChange={(event) => setPayment({ ...payment, receiving_on: event.target.value })}>
                <option value="">Select receiving account</option>
                {RECEIVING_OPTIONS.map((option) => <option key={option}>{option}</option>)}
              </Select>
              <Input label="Reference (optional)" value={payment.reference} onChange={(event) => setPayment({ ...payment, reference: event.target.value })} />
              <Textarea label="Notes (optional)" rows={2} value={payment.notes} onChange={(event) => setPayment({ ...payment, notes: event.target.value })} />
              <div className="flex justify-end gap-2">
                <Btn variant="outline" onClick={() => setPayment(null)}>Cancel</Btn>
                <Btn variant="success" disabled={saving} onClick={() => recordPayment()} data-testid="confirm-client-payment">
                  {saving ? "Saving..." : "Confirm Payment"}
                </Btn>
              </div>
            </div>
          )
        )}
      </Modal>

      <Modal
        open={!!pendingPaymentOverage}
        onClose={() => setPendingPaymentOverage(null)}
        title="Payment is higher than invoice balance"
      >
        {pendingPaymentOverage && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              {profile?.customer.name} paid {fmtMoney(pendingPaymentOverage.paymentCents / 100)}.
              The amount entered is {fmtMoney(pendingPaymentOverage.overageCents / 100)} more than the selected invoice balance(s):
            </p>
            <ul className="space-y-2 text-sm">
              {pendingPaymentOverage.overpayments.map((overpayment) => (
                <li key={overpayment.invoiceNumber} className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">
                  Invoice {overpayment.invoiceNumber}: paid {fmtMoney(overpayment.enteredCents / 100)},
                  balance {fmtMoney(overpayment.outstandingCents / 100)},
                  extra {fmtMoney(overpayment.overageCents / 100)}
                </li>
              ))}
            </ul>
            <p className="text-sm text-slate-600">Choose how to record the extra amount:</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Btn
                variant="outline"
                disabled={saving}
                onClick={() => {
                  setPendingPaymentOverage(null);
                  recordPayment("cap");
                }}
              >
                Set payment to invoice balance(s) · {fmtMoney(pendingPaymentOverage.appliedCents / 100)}
              </Btn>
              <Btn
                variant="success"
                disabled={saving}
                onClick={() => {
                  setPendingPaymentOverage(null);
                  recordPayment("advance");
                }}
              >
                Add {fmtMoney(pendingPaymentOverage.overageCents / 100)} to Advance Payment
              </Btn>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
