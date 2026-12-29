const toCents = (amount) => {
  const value = Number(amount);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
};

const SUPERIQFOAM_INTERCOMPANY_CUSTOMERS = new Set([
  "IQ FOAM MANUFACTURE",
  "IQ PLASTICS",
  "IQFOAM MANUFACTURING",
  "IQFOAM WHOLESALERS",
]);

export const filterSuperIQFoamBalanceCustomers = (customers, excludeIntercompanyCustomers) => (
  excludeIntercompanyCustomers
    ? customers.filter((customer) => !SUPERIQFOAM_INTERCOMPANY_CUSTOMERS.has(
      String(customer.name || "").trim().toUpperCase(),
    ))
    : customers
);

export const calculateInvoicePaymentBreakdownCents = (paymentAmount, outstandingAmount) => {
  const paidCents = Math.max(0, toCents(paymentAmount));
  const outstandingCents = Math.max(0, toCents(outstandingAmount));
  const appliedCents = Math.min(paidCents, outstandingCents);
  return {
    paidCents,
    appliedCents,
    overageCents: paidCents - appliedCents,
  };
};

export const calculateCustomerCombinedBalanceCents = (
  customer,
  standardInvoices,
  expressInvoices,
) => {
  const customerId = customer?.id;
  const invoiceBalanceCents = [...(standardInvoices || []), ...(expressInvoices || [])].reduce(
    (total, invoice) => !customerId
      || invoice.customer_id !== customerId
      || ["void", "draft"].includes(invoice.status)
      ? total
      : total + toCents(invoice.outstanding),
    0,
  );
  return invoiceBalanceCents + toCents(customer?.other_balance);
};

export const getPayableCustomerInvoices = (customerId, standardInvoices, expressInvoices) => [
  ...(standardInvoices || []).map((invoice) => ({ ...invoice, invoice_type: "standard" })),
  ...(expressInvoices || []).map((invoice) => ({ ...invoice, invoice_type: "express" })),
].filter((invoice) =>
  invoice.customer_id === customerId
  && Boolean(invoice.number)
  && !invoice.archived
  && !["draft", "void"].includes(invoice.status)
  && toCents(invoice.outstanding) > 0
);

export const validateCustomerInvoiceAllocations = (paymentAmount, customerId, allocations, invoices) => {
  const paymentCents = toCents(paymentAmount);
  if (paymentCents <= 0) return { valid: false, message: "Amount must be greater than 0" };
  if (!allocations.length) return { valid: false, message: "Select at least one invoice" };

  const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const selectedIds = new Set();
  let invoiceType = null;
  let totalCents = 0;
  for (const allocation of allocations) {
    const invoice = invoiceById.get(allocation.invoice_id);
    const allocationCents = toCents(allocation.amount);
    if (
      !invoice
      || invoice.customer_id !== customerId
      || selectedIds.has(allocation.invoice_id)
    ) {
      return { valid: false, message: "Selected invoices must belong to this customer and be unique" };
    }
    if (allocationCents <= 0 || allocationCents > toCents(invoice.outstanding)) {
      return {
        valid: false,
        message: `Enter an amount between R 0.01 and ${Number(invoice.outstanding).toFixed(2)} for ${invoice.number}`,
      };
    }

    const selectedType = invoice.invoice_type === "express" ? "express" : "standard";
    if (invoiceType && invoiceType !== selectedType) {
      return { valid: false, message: "Select invoices of the same type" };
    }
    invoiceType = selectedType;
    selectedIds.add(allocation.invoice_id);
    totalCents += allocationCents;
  }

  if (totalCents > paymentCents) {
    return { valid: false, message: "Invoice allocations cannot exceed the payment amount" };
  }
  if (totalCents < paymentCents) {
    return { valid: false, message: "Invoice allocations must equal the payment amount" };
  }
  return { valid: true, totalCents };
};

export const buildCustomerBalanceRows = (customers, invoices) => {
  const balances = {};
  (invoices || []).forEach((invoice) => {
    if (!["void", "draft"].includes(invoice.status) && invoice.customer_id) {
      balances[invoice.customer_id] = (balances[invoice.customer_id] || 0) + toCents(invoice.outstanding);
    }
  });
  (customers || []).forEach((customer) => {
    balances[customer.id] = (balances[customer.id] || 0) + toCents(customer.other_balance);
  });

  return (customers || [])
    .map((customer) => ({ customer, balanceCents: balances[customer.id] || 0 }))
    .sort((first, second) => (
      Number(first.balanceCents === 0) - Number(second.balanceCents === 0)
      || String(first.customer.name || "").localeCompare(
        String(second.customer.name || ""),
        undefined,
        { sensitivity: "base" },
      )
    ));
};
