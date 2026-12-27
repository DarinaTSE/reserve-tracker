import { describe, expect, it } from "vitest";
import { paymentsToCsv } from "./exportCsv";
import type { Payment } from "../components/payments";

const base: Payment = {
  id: "1", receipt_no: "A-1", paid_on: "2026-12-01", dealer_raw: "Дилер", order_raw: "З-1",
  amount_kzt: 1000, amount_usd: 2, status: "accepted", review_reason: null, rate: 500, invoice_id: null,
};

describe("paymentsToCsv", () => {
  it("пишет заголовок, BOM и строку с русским статусом", () => {
    const csv = paymentsToCsv([base]);
    expect(csv.startsWith("\uFEFFНомер;Дата;")).toBe(true);
    expect(csv).toContain("A-1;2026-12-01;Дилер;З-1;1000;2;Учтён");
  });
  it("экранирует кавычки и точку с запятой", () => {
    expect(paymentsToCsv([{ ...base, dealer_raw: 'ТОО "Ромашка"; Алматы' }])).toContain('"ТОО ""Ромашка""; Алматы"');
  });
  it("не даёт ячейке стать формулой Excel", () => {
    expect(paymentsToCsv([{ ...base, dealer_raw: "=1+1" }])).toContain("'=1+1");
  });
});
