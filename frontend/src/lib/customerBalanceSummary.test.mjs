import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCustomerBalanceRows,
  calculateCustomerCombinedBalanceCents,
  getPayableCustomerInvoices,
  validateCustomerInvoiceAllocations,
} from "./customerBalanceSummary.mjs";

test("customer combined balance includes standard and Express invoices and other balance once", () => {
  const total = calculateCustomerCombinedBalanceCents(
    { id: "customer-1", other_balance: 20.1, other_balance_express: true },
    [
      { customer_id: "customer-1", status: "issued", outstanding: 100.25 },
      { customer_id: "customer-2", status: "issued", outstanding: 80 },
      { customer_id: "customer-1", status: "draft", outstanding: 50 },
    ],
    [
      { customer_id: "customer-1", status: "partially_paid", outstanding: 5.75 },
      { customer_id: "customer-1", status: "void", outstanding: 10 },
    ],
  );

  assert.equal(total, 12610);
});

test("customer balance rows include zero balances and sort them last", () => {
  const rows = buildCustomerBalanceRows([
    { id: "zero-b", name: "Beta" },
    { id: "balance", name: "Charlie", other_balance: 10 },
    { id: "zero-a", name: "Alpha" },
  ], [
    { customer_id: "balance", status: "issued", outstanding: 20.25 },
    { customer_id: "zero-a", status: "draft", outstanding: 50 },
    { customer_id: "zero-b", status: "void", outstanding: 100 },
  ]);

  assert.deepEqual(rows.map(({ customer, balanceCents }) => [customer.id, balanceCents]), [
    ["balance", 3025],
    ["zero-a", 0],
    ["zero-b", 0],
  ]);
});

test("all customer balances include extra balance even when assigned to express", () => {
  const [row] = buildCustomerBalanceRows([
    { id: "customer-1", name: "Customer", other_balance: 45, other_balance_express: true },
  ], []);

  assert.equal(row.balanceCents, 4500);
});

test("payable invoice choices are limited to issued invoices for the selected customer", () => {
  const invoices = getPayableCustomerInvoices("customer-1", [
    { id: "standard", number: "100", customer_id: "customer-1", status: "issued", outstanding: 60 },
    { id: "draft", number: "DRAFT", customer_id: "customer-1", status: "draft", outstanding: 60 },
    { id: "other-customer", number: "101", customer_id: "customer-2", status: "issued", outstanding: 60 },
  ], [
    { id: "express", number: "EW-100", customer_id: "customer-1", status: "partially_paid", outstanding: 40 },
    { id: "paid", number: "EW-101", customer_id: "customer-1", status: "paid", outstanding: 0 },
  ]);

  assert.deepEqual(invoices.map(({ id, invoice_type }) => [id, invoice_type]), [
    ["standard", "standard"],
    ["express", "express"],
  ]);
});

test("invoice allocations support partials without exceeding the receipt or invoice balance", () => {
  const invoices = getPayableCustomerInvoices("customer-1", [
    { id: "standard-1", number: "100", customer_id: "customer-1", status: "issued", outstanding: 60 },
    { id: "standard-2", number: "102", customer_id: "customer-1", status: "issued", outstanding: 70 },
  ], []);

  assert.deepEqual(validateCustomerInvoiceAllocations(50, "customer-1", [
    { invoice_id: "standard-1", amount: 20.25 },
    { invoice_id: "standard-2", amount: 29.75 },
  ], invoices), { valid: true, totalCents: 5000 });
  assert.equal(validateCustomerInvoiceAllocations(40, "customer-1", [
    { invoice_id: "standard-1", amount: 20 },
    { invoice_id: "standard-2", amount: 21 },
  ], invoices).message, "Invoice allocations cannot exceed the payment amount");
  assert.equal(validateCustomerInvoiceAllocations(50, "customer-1", [
    { invoice_id: "standard-1", amount: 60.01 },
  ], invoices).valid, false);
});

test("invoice allocations reject duplicate invoices, other customers, and mixed types", () => {
  const invoices = getPayableCustomerInvoices("customer-1", [
    { id: "standard", number: "100", customer_id: "customer-1", status: "issued", outstanding: 60 },
    { id: "other", number: "101", customer_id: "customer-2", status: "issued", outstanding: 60 },
  ], [
    { id: "express", number: "EW-100", customer_id: "customer-1", status: "issued", outstanding: 60 },
  ]);

  assert.equal(validateCustomerInvoiceAllocations(50, "customer-1", [
    { invoice_id: "standard", amount: 20 },
    { invoice_id: "standard", amount: 10 },
  ], invoices).message, "Selected invoices must belong to this customer and be unique");
  assert.equal(validateCustomerInvoiceAllocations(50, "customer-1", [
    { invoice_id: "other", amount: 20 },
  ], invoices).message, "Selected invoices must belong to this customer and be unique");
  assert.equal(validateCustomerInvoiceAllocations(50, "customer-1", [
    { invoice_id: "standard", amount: 20 },
    { invoice_id: "express", amount: 10 },
  ], invoices).message, "Select invoices of the same type");
});
