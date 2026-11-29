import { describe, expect, it } from "vitest";
import {
  classifyRows, nextStep, parseStatement, toUsd,
  type ExistingPayment, type InvoiceRef, type Supply,
} from "./statement";

const HEAD = "Номер поступления;Дата;Дилер;Номер заказа;Сумма KZT";
const text = (...lines: string[]) => [HEAD, ...lines].join("\n");

// Вымышленные счета и строки из макета
const inv = (invoice_no: string, dealer_name: string): InvoiceRef => ({ id: `id-${invoice_no}`, dealer_name, invoice_no });
const INVOICES = [
  inv("1024", "ТОО «Альфа Трейд»"), inv("1031", "ИП Бета"), inv("1042", "ТОО «Гамма Систем»"),
  inv("1050", "ТОО «Дельта»"), inv("1055", "ТОО «Альфа Трейд»"), inv("1070", "ИП Бета"), inv("001070", "ИП Бета"),
];
const SAMPLE = text(
  "К3000900001;29.11.2026;ТОО Альфа Трейд;1024;5000000",
  "К3000900002;29.11.2026;ТОО Гамма Систем;1042;500000",
  "К3000900003;29.11.2026;ТОО Дельта;001050;2000000",
  "К3000900004;29.11.2026;ТОО Альфа Трейд;999;250000",
  "К3000900005;29.11.2026;ALFA TRADE LLP;1055;1500000",
  "К3000900006;29.11.2026;ТОО Омега;7777;900000",
  "К3000900007;28.11.2026;ИП Бета;1031;996000",
  "К3000900008;29.11.2026;ИП Бета;1070;750000",
);
const OLD: ExistingPayment = {
  receipt_no: "К3000900007", paid_on: "2026-11-28", dealer_raw: "ИП Бета", order_raw: "1031", amount_kzt: 996000,
};

describe("parseStatement", () => {
  it("читает строки: дата в ISO, номер строки по тексту, пустые строки пропущены", () => {
    const r = parseStatement(`${HEAD}\n\nК1;29.11.2026;ИП Бета;1031;996 000\n`);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([{ line: 3, receiptNo: "К1", paidOn: "2026-11-29", dealer: "ИП Бета", order: "1031", kzt: 996000 }]);
  });

  it("С4: неверная дата, нет номера, нет суммы — три ошибки со строками, строк к записи нет", () => {
    const r = parseStatement(text(
      "К3000900001;29.11.2026;ТОО Альфа Трейд;1024;5000000",
      "К3000900002;32.11.2026;ТОО Гамма Систем;1042;500000",
      ";29.11.2026;ТОО Дельта;1050;2000000",
      "К3000900004;29.11.2026;ТОО Альфа Трейд;999;",
    ));
    expect(r.rows).toEqual([]);
    expect(r.errors).toEqual([
      { line: 3, reason: "неверная дата «32.11.2026»", source: "К3000900002;32.11.2026;ТОО Гамма Систем;1042;500000" },
      { line: 4, reason: "нет номера поступления", source: ";29.11.2026;ТОО Дельта;1050;2000000" },
      { line: 5, reason: "нет суммы", source: "К3000900004;29.11.2026;ТОО Альфа Трейд;999;" },
    ]);
  });

  it("С5: один номер поступления дважды — не записывается ничего", () => {
    const r = parseStatement(text("К1;29.11.2026;ИП Бета;1031;10", "К1;29.11.2026;ИП Бета;1031;10"));
    expect(r.rows).toEqual([]);
    expect(r.errors).toEqual([{ line: 3, reason: "номер уже есть в строке 2", source: "К1;29.11.2026;ИП Бета;1031;10" }]);
  });

  it("нет дилера, в номере заказа нет цифр, сумма не больше нуля или не число", () => {
    const r = parseStatement(text("К1;29.11.2026;;счёт;0", "К2;29.11.2026;ИП Бета;1;5OO", "К3;29.11.2026;ИП Бета;1;-5", "К4;29.11.2026;ИП Бета;1;10,005"));
    expect(r.errors.map((e) => e.reason)).toEqual([
      "нет дилера, нет номера заказа, неверная сумма «0»",
      "неверная сумма «5OO»",
      "неверная сумма «-5»",
      "неверная сумма «10,005»",
    ]);
  });

  it("несуществующая дата и другой формат отклоняются, 29.02.2028 принимается", () => {
    const r = parseStatement(text("К1;29.02.2026;ИП Бета;1;10", "К2;2026-11-29;ИП Бета;1;10", "К3;29.02.2028;ИП Бета;1;10"));
    expect(r.errors.map((e) => e.line)).toEqual([2, 3]);
  });

  it("неверный заголовок и пустой текст — ошибка", () => {
    expect(parseStatement("Дата;Сумма\n29.11.2026;5").errors).toEqual([
      { line: 1, reason: "нужен заголовок «Номер поступления; Дата; Дилер; Номер заказа; Сумма KZT»", source: "Дата;Сумма" },
    ]);
    const empty = [{ line: 0, reason: "Нет строк с платежами. Первая строка должна быть заголовком.", source: "" }];
    expect(parseStatement("  \n").errors).toEqual(empty);
    expect(parseStatement(HEAD).errors).toEqual(empty);
  });

  const COMMA = "Номер поступления,Дата,Дилер,Номер заказа,Сумма KZT";

  it("разделитель «,»: сумма в кавычках с пробелами и запятой читается верно", () => {
    const r = parseStatement(`${COMMA}\nК1,29.11.2026,ИП Бета,1031,"1 250 000,50"`);
    expect(r.errors).toEqual([]);
    expect(r.rows[0].kzt).toBe(1250000.5);
  });

  it("разделитель «,»: сумма с запятой без кавычек — ошибка строки, а не обрезанная сумма", () => {
    const r = parseStatement(`${COMMA}\nК1,29.11.2026,ИП Бета,1031,1 250 000,50`);
    expect(r.rows).toEqual([]);
    expect(r.errors[0].reason).toBe("лишние значения: должно быть пять колонок");
  });

  it("пустые ячейки в конце строки (так сохраняет Excel) не мешают", () => {
    expect(parseStatement(`${HEAD};;\nК1;29.11.2026;ИП Бета;1031;10;;`).errors).toEqual([]);
  });
});

describe("classifyRows", () => {
  const run = (src: string, existing: ExistingPayment[] = []) => classifyRows(parseStatement(src).rows, INVOICES, existing);

  it("С1: из 8 строк записывается 6 (3 «Учтён», 3 «На проверке»), повтор 1, чужой 1", () => {
    const r = run(SAMPLE, [OLD]);
    expect(r.add.filter((p) => p.status === "accepted").map((p) => p.invoiceId)).toEqual(["id-1024", "id-1042", "id-1050"]);
    expect(r.add.filter((p) => p.status === "review").map((p) => p.reason)).toEqual([
      "Нет счёта с таким номером у этого дилера",
      "Дилер не найден, хотя счёт с таким номером есть",
      "Подходят два счёта: 1070 и 001070",
    ]);
    expect(r.add.filter((p) => p.status === "review").every((p) => p.invoiceId === null)).toBe(true);
    expect([r.repeats.length, r.differs.length, r.foreign]).toEqual([1, 0, 1]);
    expect(r.add.reduce((s, p) => s + p.kzt, 0)).toBe(10000000);
    expect(r.add.reduce((s, p) => s + toUsd(p.kzt, 500), 0)).toBe(20000);
  });

  it("С6: записанный номер с другой суммой — расхождение, не добавляется", () => {
    const r = run(text("К3000900007;28.11.2026;ИП Бета;1031;999000"), [OLD]);
    expect([r.add.length, r.repeats.length, r.differs.length]).toEqual([0, 0, 1]);
  });

  it("расхождение по дате, дилеру или заказу тоже замечается; сумма из базы строкой — не расхождение", () => {
    for (const line of ["К3000900007;29.11.2026;ИП Бета;1031;996000", "К3000900007;28.11.2026;ТОО Дельта;1031;996000", "К3000900007;28.11.2026;ИП Бета;1032;996000"]) {
      expect(run(text(line), [OLD]).differs.length).toBe(1);
    }
    expect(run(text("К3000900007;28.11.2026; ип  бета ;001031;996000"), [{ ...OLD, amount_kzt: "996000.00" }]).repeats.length).toBe(1);
  });

  it("С7 и С8: два счёта 1070 и 001070 — проверка; название латиницей — дилер не найден", () => {
    const r = run(text("К1;29.11.2026;ИП Бета;1070;10", "К2;29.11.2026;ALFA TRADE LLP;1055;10"));
    expect(r.add.map((p) => [p.status, p.reason])).toEqual([
      ["review", "Подходят два счёта: 1070 и 001070"],
      ["review", "Дилер не найден, хотя счёт с таким номером есть"],
    ]);
  });

  it("в названии не важны регистр, пробелы, кавычки и «ТОО»", () => {
    const r = run(text('К1;29.11.2026;  "АЛЬФА   трейд"  тоо;1024;10'));
    expect(r.add[0].invoiceId).toBe("id-1024");
  });

  it("номер «0» не совпадает со счётом без цифр", () => {
    const r = classifyRows(parseStatement(text("К1;29.11.2026;ТОО Омега;0;10")).rows, [inv("б/н", "ИП Бета")], []);
    expect([r.add.length, r.foreign]).toEqual([0, 1]);
  });
});

describe("toUsd", () => {
  it("округляет до центов так же, как база (половина — вверх)", () => {
    expect(toUsd(5000000, 500)).toBe(10000);
    expect(toUsd(2.01, 2)).toBe(1.01);
    expect(toUsd(1000000, 498.37)).toBe(2006.54);
    expect(toUsd(999999999999.99, 1)).toBe(999999999999.99);
  });
});

describe("nextStep", () => {
  const step = (paid: number, supply: Supply | null = "kz", confirmed = false, amount = 1000) =>
    nextStep({ amountUsd: amount, supply }, paid, confirmed);

  it("без платежей — «Оплаты нет»", () => {
    expect(step(0)).toEqual({ share: 0, step: "Оплаты нет", needsConfirm: false, paid: false });
  });

  it("границы стандартных долей: 28,9 / 29 / 31 / 31,1 / 49 / 51 / 99 / 101 / 101,1", () => {
    const need = [289, 290, 310, 311, 489, 490, 510, 511, 989, 990, 1010, 1011].map((p) => step(p).needsConfirm);
    expect(need).toEqual([true, false, false, true, true, false, false, true, true, false, false, true]);
    // 29% и 99% не должны «уплывать» из-за дробных вычислений
    expect(step(29, "kz", false, 100).needsConfirm).toBe(false);
    expect(step(0.29, "kz", false, 1).needsConfirm).toBe(false);
  });

  it("С9: накоплено 45% — «Подтвердить сумму»", () => {
    expect(step(450)).toMatchObject({ share: 45, step: "Подтвердить сумму", needsConfirm: true });
  });

  it("С10: подтверждено 20% на складе — «Резерв»; 45% без подтверждения — снова «Подтвердить сумму»", () => {
    expect(step(200, "kz", true).step).toBe("Резерв");
    expect(step(450, "kz", false).step).toBe("Подтвердить сумму");
  });

  it("С11: 10%, заказ на заводе, подтверждено — «Требуется согласование / уточнение»", () => {
    expect(step(100, "cn_order", true).step).toBe("Требуется согласование / уточнение");
  });

  it("С12: 105% — сначала подтвердить, затем «Переплата», счёт считается оплаченным", () => {
    expect(step(1050)).toMatchObject({ step: "Подтвердить сумму", needsConfirm: true, paid: true });
    expect(step(1050, "kz", true)).toMatchObject({ step: "Переплата: проверить вручную", needsConfirm: false, paid: true });
    expect(step(1050, null, true).step).toBe("Переплата: проверить вручную");
  });

  it("без вида поставки — «Укажите вид поставки», но сначала подтверждение суммы", () => {
    expect(step(300, null).step).toBe("Укажите вид поставки");
    expect(step(200, null).step).toBe("Подтвердить сумму");
  });

  it.each([
    ["kz", "Резерв", "Предоплата", "Нужен шаблон КЗ (самовывоз)"],
    ["rf", "Резерв", "Предоплата", "Нужен шаблон РФ (через ТК)"],
    ["both", "Резерв", "Предоплата", "Нужны два шаблона: КЗ и РФ"],
    ["cn_order", "Требуется согласование / уточнение", "Предоплата: разместить заказ на заводе КНР",
      "Проверить, размещён ли заказ; после поступления на склад КЗ нужен шаблон КЗ"],
    ["rf_order", "Требуется согласование / уточнение", "Предоплата: разместить заказ на заводе РФ",
      "Проверить, размещён ли заказ; после готовности нужен шаблон РФ (через ТК)"],
  ] as const)("таблица: %s", (supply, low, mid, full) => {
    expect([step(200, supply, true).step, step(500, supply).step, step(1000, supply).step]).toEqual([low, mid, full]);
    expect(step(989, supply, true).step).toBe(mid);
  });

  it("оплаченным счёт считается с 99%", () => {
    expect(step(989).paid).toBe(false);
    expect(step(990).paid).toBe(true);
  });
});
