import { grvLineCalculations } from "./grv.mjs";
import { calculateDailyProductionReport, suggestedChemicalKey } from "./monthlyChemicalSheet.mjs";

const numeric = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const normalize = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
const normalizeUnit = (value) => {
  const unit = normalize(value);
  if (["roll", "rolls"].includes(unit)) return "roll";
  if (["kg", "kgs", "kgr", "kilogram", "kilograms"].includes(unit)) return "kg";
  if (["l", "liter", "liters", "litre", "litres"].includes(unit)) return "l";
  if (["piece", "pieces", "pc", "pcs", "unit", "units"].includes(unit)) return "unit";
  return unit;
};
const money = (value) => value == null ? null : Math.round((value + Number.EPSILON) * 100) / 100;
const sum = (values) => values.reduce((total, value) => total + value, 0);

function isConfirmedGrv(grv) {
  return ["completed", "partially_received", "discrepancy"].includes(grv.status);
}

function grvLineAmount(line) {
  const direct = numeric(line.total_value);
  if (direct !== null && direct > 0) return direct;
  const quantity = numeric(line.accepted_quantity);
  const unitCost = numeric(line.unit_cost);
  if (quantity === 0 && direct === 0) return 0;
  return quantity !== null && unitCost !== null && unitCost > 0 ? quantity * unitCost : null;
}

function addPriceObservation(pricesByKey, key, unit, price, quantity, receivedDate) {
  const usablePrice = numeric(price);
  const usableQuantity = numeric(quantity);
  if (!key || !unit || usablePrice === null || usablePrice <= 0 || usableQuantity === null || usableQuantity <= 0) return;
  const roundedPrice = money(usablePrice);
  const observationKey = `${key}|${unit}`;
  const observations = pricesByKey.get(observationKey) || [];
  observations.push({
    price: roundedPrice,
    quantity: usableQuantity,
    receivedDate,
  });
  pricesByKey.set(observationKey, observations);
}

function mostUsedPrice(observations = []) {
  const byPrice = new Map();
  for (const observation of observations) {
    const current = byPrice.get(observation.price) || {
      price: observation.price,
      count: 0,
      quantity: 0,
      latestDate: "",
    };
    current.count += 1;
    current.quantity += observation.quantity;
    if (observation.receivedDate > current.latestDate) current.latestDate = observation.receivedDate;
    byPrice.set(observation.price, current);
  }
  return [...byPrice.values()].sort((left, right) =>
    right.count - left.count
    || right.quantity - left.quantity
    || right.latestDate.localeCompare(left.latestDate))[0] || null;
}

function materialGroup(item) {
  const category = normalize(item.category);
  if (category.includes("fabric")) return "Fabric";
  if (category.includes("plastic")) return "Plastic";
  if (category.includes("glue")) return "Glue";
  return null;
}

function companyMaterialRows(inventory, grvs, startDate, endDate) {
  const receipts = new Map();
  const pricesByName = new Map();
  for (const grv of grvs.filter((row) => row.purpose === "raw_material" && isConfirmedGrv(row))) {
    for (const line of grv.items || []) {
      if (line.is_chemical || grv.is_chemical) continue;
      const key = normalize(line.product || line.name);
      if (!key) continue;
      const accepted = numeric(line.accepted_quantity) ?? 0;
      const amount = grvLineAmount(line);
      const unit = normalizeUnit(line.unit);
      const receivedDate = String(grv.received_date || grv.date || "").slice(0, 10);
      if (receivedDate && receivedDate <= endDate) {
        const recordedPrice = numeric(line.unit_cost);
        const price = recordedPrice !== null && recordedPrice > 0
          ? recordedPrice
          : accepted > 0 && amount !== null ? amount / accepted : null;
        addPriceObservation(pricesByName, key, unit, price, accepted, receivedDate);
      }
      if (receivedDate < startDate || receivedDate > endDate) continue;
      const previousReceipt = receipts.get(key) || { quantity: 0, value: 0, valueAvailable: true };
      previousReceipt.quantity += accepted;
      if (amount === null) previousReceipt.valueAvailable = false;
      else previousReceipt.value += amount;
      receipts.set(key, previousReceipt);
    }
  }

  const rows = inventory
    .map((item) => {
      const group = materialGroup(item);
      if (!group) return null;
      const available = numeric(item.total);
      const key = normalize(item.name);
      const unit = normalizeUnit(item.unit);
      const unitCostRecord = mostUsedPrice(pricesByName.get(`${key}|${unit}`));
      const unitCost = unitCostRecord?.price ?? null;
      const receipt = receipts.get(key) || { quantity: 0, value: 0, valueAvailable: true };
      return {
        name: item.name,
        group,
        unit: item.unit || "",
        received: receipt.quantity,
        available,
        unitCost: unitCost === null ? null : money(unitCost),
        unitCostGrvCount: unitCostRecord?.count || 0,
        receivedValue: receipt.valueAvailable ? money(receipt.value) : null,
        availableValue: available !== null && unitCost !== null ? money(available * unitCost) : null,
      };
    })
    .filter(Boolean);

  return {
    rows,
    totalAvailableValue: rows.every((row) => row.available === 0 || row.availableValue !== null)
      ? money(sum(rows.map((row) => row.availableValue || 0)))
      : null,
    totalReceivedValue: rows.every((row) => row.received === 0 || row.receivedValue !== null)
      ? money(sum(rows.map((row) => row.receivedValue || 0)))
      : null,
  };
}

function chemicalLineMappings(chemicalSheet) {
  const mappings = new Map();
  for (const source of chemicalSheet?.arrival_sources || []) {
    for (const line of source.lines || []) {
      if (line.chemical_key) {
        mappings.set(`${source.grv_id}|${line.line_index}`, line.chemical_key);
      }
    }
  }
  return mappings;
}

function chemicalQuantityKg(line) {
  const direct = numeric(line.quantity_kg);
  if (direct !== null && direct > 0) return direct;
  const unit = normalizeUnit(line.unit);
  if (!["kg", "l"].includes(unit)) return null;
  const accepted = numeric(line.accepted_quantity) ?? numeric(line.container_count);
  const capacity = numeric(line.size) ?? numeric(line.container_capacity);
  return accepted !== null && capacity !== null && accepted > 0 && capacity > 0
    ? accepted * capacity
    : null;
}

function chemicalUnitCostPerKg(line) {
  const quantityKg = chemicalQuantityKg(line);
  if (quantityKg === null) return null;
  const directCost = numeric(line.total_value);
  const totalCost = directCost !== null && directCost > 0
    ? directCost
    : grvLineCalculations(line).subtotal;
  return totalCost > 0 ? totalCost / quantityKg : null;
}

function chemicalPriceModes(grvs, endDate, chemicalSheet) {
  const mappings = chemicalLineMappings(chemicalSheet);
  const pricesByChemical = new Map();
  for (const grv of grvs) {
    if (
      grv.purpose !== "raw_material"
      || !grv.is_chemical
      || !isConfirmedGrv(grv)
    ) continue;
    const receivedDate = String(grv.received_date || "").slice(0, 10);
    if (!receivedDate || receivedDate > endDate) continue;
    for (const [lineIndex, line] of (grv.items || []).entries()) {
      const key = mappings.get(`${grv.id}|${lineIndex}`) || suggestedChemicalKey(line.product || line.chemical);
      const unitCost = chemicalUnitCostPerKg(line);
      addPriceObservation(
        pricesByChemical,
        key,
        "kg",
        unitCost,
        chemicalQuantityKg(line),
        receivedDate,
      );
    }
  }
  return new Map([...pricesByChemical].map(([key, observations]) => [
    key.slice(0, key.lastIndexOf("|")),
    mostUsedPrice(observations),
  ]));
}

function readyStockValue(stock, prices, summary) {
  const activePrices = prices.filter((price) => price.active && price.confirmed && numeric(price.price) !== null);
  const priceByKey = new Map();
  for (const price of activePrices) {
    const key = `${normalize(price.category)}|${normalize(price.size)}`;
    if (!priceByKey.has(key) || Number(price.zone) === 2) {
      priceByKey.set(key, numeric(price.price));
    }
  }
  const rows = stock.map((item) => {
    const product = normalize(item.product);
    const category = product === "simple"
      ? (priceByKey.has(`simple|${normalize(item.size)}`) ? "simple" : "standard")
      : product === "candy" ? "ribbon black" : product;
    const quantity = numeric(item.current) ?? 0;
    const price = priceByKey.get(`${category}|${normalize(item.size)}`);
    return {
      product: item.product,
      size: item.size,
      quantity,
      unitPrice: price ?? null,
      value: price === undefined ? null : money(quantity * price),
      saleable: price !== undefined,
    };
  });
  const saleable = rows.filter((row) => row.saleable);
  const reportedValue = summary.stock_value_zone2_status === "available"
    && Number(summary.stock_value_zone2_unpriced_count || 0) === 0
    ? numeric(summary.stock_value_zone2)
    : null;
  return {
    rows: saleable,
    pieces: money(sum(saleable.map((row) => row.quantity))),
    value: reportedValue,
  };
}

function expenseRows(report) {
  const categories = new Map();
  for (const row of report.transactions?.expenses || []) {
    const label = String(row.category || "Other / Uncategorised").trim() || "Other / Uncategorised";
    categories.set(label, (categories.get(label) || 0) + (numeric(row.amount) || 0));
  }
  const salary = numeric(report.summary?.salaries);
  if (salary !== null) categories.set("Wages", (categories.get("Wages") || 0) + salary);
  return [...categories].map(([label, amount]) => ({ label, amount: money(amount) }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

export function buildSuperIqFoamPerformanceReport({
  financial,
  stock,
  prices,
  companyInventory,
  grvs,
  chemicalSheet,
  chemicalGrvs,
  endDate,
  currentDate = new Date().toISOString().slice(0, 10),
}) {
  if (!financial?.summary || !Array.isArray(financial.transactions?.expenses)) {
    throw new Error("Financial report data is unavailable.");
  }
  if (!Array.isArray(stock) || !Array.isArray(prices) || !Array.isArray(companyInventory) || !Array.isArray(grvs)) {
    throw new Error("Inventory or GRV report data is unavailable.");
  }
  const startDate = `${endDate.slice(0, 7)}-01`;
  const summary = financial.summary;
  const finishedStock = readyStockValue(stock, prices, financial.summary);
  const materials = companyMaterialRows(companyInventory, grvs, startDate, endDate);
  const chemicalPrices = chemicalPriceModes(grvs, endDate, chemicalSheet);
  const grvsById = new Map(grvs.map((grv) => [grv.id, grv]));
  const chemicalMappings = chemicalLineMappings(chemicalSheet);
  const monthlyChemicalGrvs = (chemicalGrvs || []).filter((grv) =>
    (!grv.status || isConfirmedGrv(grv)) && String(grv.received_date || "").slice(0, 10) <= endDate);
  const chemicalSheetForDate = chemicalSheet && !chemicalSheet.production_days.some((day) => day.date === endDate)
    ? { ...chemicalSheet, production_days: [...chemicalSheet.production_days, { date: endDate }] }
    : chemicalSheet;
  const chemistry = chemicalSheetForDate
    ? calculateDailyProductionReport(chemicalSheetForDate, endDate)
    : null;
  const manualArrivalsWithoutDate = Boolean(
    chemicalSheet
    && endDate < currentDate
    && Object.values(chemicalSheet.arrivals || {}).some((quantity) => numeric(quantity) > 0),
  );
  const chemicalRows = (chemistry?.balances || []).map((balance) => {
    const availableKg = manualArrivalsWithoutDate ? null : numeric(balance.remaining_kg);
    const unitCostRecord = chemicalPrices.get(balance.key);
    const unitCost = unitCostRecord?.price ?? null;
    return {
      substance: balance.label,
      availableKg,
      unitCost,
      unitCostGrvCount: unitCostRecord?.count || 0,
      estimatedValue: availableKg === null
        ? null
        : availableKg === 0 ? 0
          : unitCost === null ? null : money(availableKg * unitCost),
      missingRates: balance.missingRates || [],
    };
  });
  const chemicalAvailableKg = chemicalRows.some((row) => row.availableKg === null)
    ? null
    : money(sum(chemicalRows.map((row) => row.availableKg)));
  const chemicalValue = chemicalRows.length && chemicalRows.every((row) => row.estimatedValue !== null)
    ? money(sum(chemicalRows.map((row) => row.estimatedValue)))
    : null;
  const remainingMaterialValue = materials.totalAvailableValue === null || chemicalValue === null
    ? null
    : money(materials.totalAvailableValue + chemicalValue);
  const operatingExpenses = numeric(summary.expenses);
  const salaries = numeric(summary.salaries);
  const operatingTotal = operatingExpenses === null || salaries === null
    ? null
    : money(operatingExpenses + salaries);
  const invoices = numeric(summary.total_invoices);
  const payments = numeric(summary.payments_received);
  const grvValue = numeric(summary.grv);
  const profit1 = [invoices, grvValue, operatingTotal].every((value) => value !== null)
    ? money(invoices - grvValue - operatingTotal)
    : null;
  const profit1b = [payments, grvValue, operatingTotal].every((value) => value !== null)
    ? money(payments - grvValue - operatingTotal)
    : null;
  const profit2 = [invoices, finishedStock.value, remainingMaterialValue, grvValue, operatingTotal]
    .every((value) => value !== null)
    ? money(invoices + finishedStock.value + remainingMaterialValue - grvValue - operatingTotal)
    : null;
  const profit2b = [payments, finishedStock.value, remainingMaterialValue, grvValue, operatingTotal]
    .every((value) => value !== null)
    ? money(payments + finishedStock.value + remainingMaterialValue - grvValue - operatingTotal)
    : null;

  return {
    companyName: "SUPERIQFOAM",
    start: startDate,
    end: endDate,
    generatedAt: financial.generated_at || new Date().toISOString(),
    summary: {
      invoices,
      payments,
      outstanding: numeric(summary.pending_payments),
      grv: grvValue,
      finishedStockPieces: finishedStock.pieces,
      finishedStockValue: finishedStock.value,
      stockValueStatus: finishedStock.value === null ? summary.stock_value_zone2_status : "available",
      chemicalAvailableKg,
      chemicalValue,
      remainingMaterialValue,
      companyCapital: finishedStock.value !== null && remainingMaterialValue !== null
        ? money(finishedStock.value + remainingMaterialValue)
        : null,
      operatingExpenses,
      salaries,
      operatingTotal,
      profit1,
      profit1b,
      profit2,
      profit2b,
    },
    expenseRows: expenseRows(financial),
    materialRows: materials.rows,
    chemicalRows,
    chemicalGrvRows: monthlyChemicalGrvs.flatMap((grv) => (grv.items || []).map((line) => {
      const lineIndex = numeric(line.line_index);
      const index = lineIndex === null ? 0 : lineIndex;
      const rawLine = grvsById.get(grv.id)?.items?.[index];
      const chemicalKey = chemicalMappings.get(`${grv.id}|${index}`)
        || suggestedChemicalKey(line.product || line.chemical);
      const unitCostMode = chemicalPrices.get(chemicalKey);
      const actualUnitCost = rawLine ? chemicalUnitCostPerKg(rawLine) : null;
      const unitCost = actualUnitCost ?? unitCostMode?.price ?? null;
      const totalKg = numeric(line.quantity_kg);
      return {
        chemical: line.product || line.chemical || "",
        packaging: `${line.size || line.capacity || ""} ${line.unit || ""}`.trim(),
        acceptedQuantity: numeric(line.accepted_quantity) || 0,
        totalKg,
        unitCost,
        unitCostSource: actualUnitCost === null
          ? unitCostMode ? `Most-used confirmed price (${unitCostMode.count} GRVs)` : "Unavailable"
          : "Recorded on this GRV",
        totalCost: totalKg !== null && unitCost !== null ? money(totalKg * unitCost) : null,
      };
    })),
    notes: [
      "Stock Value is the ready-to-sell stock valued at current confirmed Zone 2 selling prices; historic selling prices are not stored.",
      "Remaining chemical and raw-material values use available quantities multiplied by the most frequent unit price from confirmed GRVs through the report date. Ties use total accepted quantity, then the latest GRV.",
      "Company Inventory has no unit-cost field. A value is unavailable when no matching GRV price or reliable quantity exists.",
      "Operating expenses include business/fleet expenses and calculated wages. GRV is shown separately in the four comparison calculations.",
      "Profit 1 and Profit 1B use invoiced sales and received payments respectively. Profit 2 and Profit 2B additionally include Stock Value and remaining material value.",
      ...(manualArrivalsWithoutDate ? ["Undated manual chemical arrivals cannot be assigned to the selected historical date and are omitted."] : []),
    ],
  };
}
