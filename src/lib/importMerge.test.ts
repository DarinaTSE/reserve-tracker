import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { mergeImport, rowToInvoice, type InvoiceFields } from "./importMerge";

const base: InvoiceFields = {
  dealer_name: "Дилер А",
  invoice_no: "1001",
  amount_usd: 12400,
  expires_on: "2026-11-22",
  extensions: 2,
  comment: "согласовано по телефону",
  shipment_status: null,
};

describe("Проверка 1. Импорт никогда не перезаписывает заполненные поля", () => {
  it("заполняет только пустое поле", () => {
    const { merged, changed } = mergeImport(base, { shipment_status: "Pending" });
    expect(merged.shipment_status).toBe("Pending");
    expect(changed).toEqual(["shipment_status"]);
  });

  it("не трогает заполненные поля, даже если в файле другие значения", () => {
    const { merged, changed } = mergeImport(base, {
      amount_usd: 1,
      expires_on: "2030-01-01",
      extensions: 0,
      comment: "перезаписано импортом",
    });
    expect(merged).toEqual(base);
    expect(changed).toEqual([]);
  });

  it("ноль — это заполненное значение (0 продлений и 0 суммы не затираются)", () => {
    const filled = { ...base, extensions: 0, amount_usd: 0 };
    const { merged } = mergeImport(filled, { extensions: 3, amount_usd: 500 });
    expect(merged.extensions).toBe(0);
    expect(merged.amount_usd).toBe(0);
  });

  it("пустая строка и null в базе считаются пустыми и заполняются", () => {
    const empty = { ...base, comment: "   ", shipment_status: null };
    const { merged } = mergeImport(empty, { comment: "из файла", shipment_status: "Ready" });
    expect(merged.comment).toBe("из файла");
    expect(merged.shipment_status).toBe("Ready");
  });

  it("пустое значение из файла не стирает заполненное", () => {
    const { merged } = mergeImport(base, { comment: "", amount_usd: null });
    expect(merged.comment).toBe(base.comment);
    expect(merged.amount_usd).toBe(base.amount_usd);
  });

  it("ключевые поля (дилер, номер счёта) импорт не меняет", () => {
    const { merged } = mergeImport(base, { dealer_name: "Другой", invoice_no: "9999" });
    expect(merged.dealer_name).toBe("Дилер А");
    expect(merged.invoice_no).toBe("1001");
  });

  it("повторный импорт файла поверх ручных правок их сохраняет", () => {
    const csv = "Дилер;Счёт;Сумма;Резерв до;Продлений;Комментарий\nДилер А;1001;1 000;01.12.2026;0;из импорта";
    const [row] = parseCsv(csv);
    const { fields, errors } = rowToInvoice(row);
    expect(errors).toEqual([]);
    const { merged } = mergeImport(base, fields);
    expect(merged.amount_usd).toBe(12400);
    expect(merged.expires_on).toBe("2026-11-22");
    expect(merged.extensions).toBe(2);
    expect(merged.comment).toBe("согласовано по телефону");
  });
});

describe("Разбор файла CSV", () => {
  it("понимает точку с запятой, пробелы в сумме, дату ДД.ММ.ГГГГ и запятую в дробной части", () => {
    const [row] = parseCsv("Дилер;Счёт;Сумма;Резерв до\nДилер Б;1002;5 800,50;25.11.2026");
    const { fields } = rowToInvoice(row);
    expect(fields).toMatchObject({ dealer_name: "Дилер Б", invoice_no: "1002", amount_usd: 5800.5, expires_on: "2026-11-25" });
  });

  it("сообщает об ошибках в данных, а не выдумывает значения", () => {
    const [row] = parseCsv("Дилер,Счёт,Сумма,Резерв до,Продлений\nДилер В,1003,abc,вчера,7");
    const { errors } = rowToInvoice(row);
    expect(errors).toHaveLength(3);
  });
});
