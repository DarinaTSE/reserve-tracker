import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// Вымышленные данные для демонстрации (на этом шаге сохранение ещё не нужно)
const invoices = [
  { id: "1001", dealer: "Дилер А", amount: 12400, daysLeft: 0, extensions: 2 },
  { id: "1002", dealer: "Дилер Б", amount: 5800, daysLeft: 1, extensions: 0 },
  { id: "1003", dealer: "Дилер В", amount: 23100, daysLeft: 4, extensions: 1 },
  { id: "1004", dealer: "Дилер Г", amount: 3900, daysLeft: 6, extensions: 0 },
];

function status(daysLeft: number) {
  if (daysLeft <= 0) return <Badge variant="destructive">Сегодня</Badge>;
  if (daysLeft === 1) return <Badge variant="secondary">Завтра</Badge>;
  return <Badge variant="outline">{daysLeft} дн.</Badge>;
}

export default function Home() {
  const burning = invoices.filter((i) => i.daysLeft <= 1).length;

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:py-12">
      <header className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Резерв счетов
          </h1>
          <p className="text-sm text-muted-foreground">
            Период: ноябрь 2026 · демо-данные
          </p>
        </div>
        <Button>Добавить счёт</Button>
      </header>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Горят: {burning}</CardTitle>
          <CardDescription>
            Напишите дилеру до конца рабочего дня, чтобы продлить резерв.
          </CardDescription>
        </CardHeader>
      </Card>

      <Card>
        <CardContent className="pt-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Дилер</TableHead>
                <TableHead>Счёт</TableHead>
                <TableHead className="text-right">Сумма, $</TableHead>
                <TableHead>Продл.</TableHead>
                <TableHead>Срок</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoices.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="font-medium">{i.dealer}</TableCell>
                  <TableCell>{i.id}</TableCell>
                  <TableCell className="text-right">
                    {i.amount.toLocaleString("ru-RU")}
                  </TableCell>
                  <TableCell>{i.extensions} из 3</TableCell>
                  <TableCell>{status(i.daysLeft)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </main>
  );
}
