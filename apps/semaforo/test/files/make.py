"""Writes gestionale.xlsx, an invented export with the oddities real ones have: a notes sheet, a title above the table, a total row, and hostile names."""
import datetime as d
from pathlib import Path

import openpyxl

wb = openpyxl.Workbook()
wb.active.title = "Note"
wb.active.append(["Esportato dal gestionale"])
ws = wb.create_sheet("Vendite")
ws.append(["Estrazione ordini di vendita"])
ws.append([])
ws.append(["Num. documento", "Data documento", "Cod. cliente", "Ragione sociale", "Codice articolo", "Q.tà", "Prezzo unitario", "Sconto %",
           "Importo riga", "Costo unitario", "Peso kg", "Spese trasporto", "Data incasso", "Tipo doc."])
NAMES = ["Rossi Srl", "Bianchi & C.", "=cmd|' /C calc'!A0", "<img src=x onerror=window.hacked=1>"]
for i in range(120):
    day = d.datetime(2026, 10, 1) + d.timedelta(days=i // 2)
    for j in range(1 + i % 3):
        qty, price, discount = 2 + j, [9.5, 120, 40, 60][i % 4], [0, 10][j % 2]
        ws.append([2000 + i, day, "C%03d" % (i % 4), None, "ART-%d" % j, qty, price, discount, round(qty * price * (1 - discount / 100), 2), round(price * 0.72, 2),
                   1.5 * qty, 6 if i % 5 == 0 else None, day + d.timedelta(days=40) if i % 3 else None, "Fattura" if i % 17 else "Nota di credito"])
        cell = ws.cell(ws.max_row, 4, NAMES[i % 4])
        cell.data_type = "s"  # text, also when it starts with "="
ws.append([None, None, None, "Totale", None, None, None, None, 99999])
wb.save(Path(__file__).parent / "gestionale.xlsx")
