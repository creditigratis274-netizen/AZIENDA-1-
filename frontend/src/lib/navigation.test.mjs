import assert from "node:assert/strict";
import test from "node:test";

import { companyProfileName, companyProfileSku } from "./company.js";
import { NAV_GROUPS, navigationGroupsForCompany, navigationLinksForCompany } from "./navigation.js";

test("ERP keeps AI Chat in the main navigation without a Documents section", () => {
  const overviewItems = NAV_GROUPS.find((group) => group.id === "overview").items;

  assert.ok(overviewItems.some((item) =>
    item.to === "/assistant"
      && item.label === "AI Chat"
      && item.globalOwnerOnly
      && !item.companyId));
  assert.ok(!overviewItems.some((item) => item.to === "/documents" || item.section === "documents"));
  for (const companyId of ["superiqfoam", "iqfoam-manufactoring", "iqfoam-whole-sallers", "imraan-plastics"]) {
    assert.ok(navigationGroupsForCompany(companyId)
      .some((group) => group.items.some((item) => item.to === "/assistant")));
  }
});

test("IMRAAN PLASTICS uses the correct profile name and only requested sections", () => {
  const links = navigationLinksForCompany("imraan-plastics");

  assert.equal(companyProfileName("imraan-plastics"), "IMRAAN PLASTICS");
  assert.deepEqual(links.map((link) => link.section).sort(), [
    "attendance",
    "client-payments",
    "customers",
    "dashboard",
    "daily-report",
    "expenses",
    "fleet",
    "grv",
    "invoices",
    "orders",
    "stock",
    "suppliers",
    "settings",
  ].sort());
  assert.equal(
    links.find((link) => link.section === "client-payments")?.label,
    "Clients balances and payments",
  );
});

test("company profile badges map to the active profile SKU", () => {
  assert.deepEqual(
    ["superiqfoam", "iqfoam-manufactoring", "iqfoam-whole-sallers", "imraan-plastics"]
      .map(companyProfileSku),
    ["SFO", "MFG", "WHL", "IMP"],
  );
});

test("SuperIQFoam replaces the two chemical menu links with the monthly sheet", () => {
  const superIqLinks = navigationLinksForCompany("superiqfoam");
  const superIqSections = superIqLinks.map((link) => link.section);

  assert.equal(
    superIqLinks.find((link) => link.section === "production")?.label,
    "BLOCK CUTTING",
  );
  assert.ok(superIqSections.includes("superiqfoam-monthly-sheet"));
  assert.ok(!superIqSections.includes("chemicals-quantity"));
  assert.ok(!superIqSections.includes("chemical-usage-log"));

  const manufacturingLinks = navigationLinksForCompany("iqfoam-manufactoring");
  assert.ok(manufacturingLinks.some((link) =>
    link.path === "/warehouses/production-chemical-balance"
      && link.label === "Production Management & Chemical Balance"));
  assert.ok(!manufacturingLinks.some((link) =>
    ["warehouse-chemical", "warehouse-chemical-inventory"].includes(link.section)));
});

test("Buyings is removed from navigation while purchasing essentials remain", () => {
  const links = navigationLinksForCompany("superiqfoam");

  assert.ok(!links.some((link) => link.path === "/buyings" || link.section === "buyings"));
  assert.ok(links.some((link) => link.path === "/grv"));
  assert.ok(links.some((link) => link.path === "/suppliers"));
  assert.ok(links.some((link) => link.path === "/intercompany"));
});
