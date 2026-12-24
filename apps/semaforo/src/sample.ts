/** Invented orders of an invented hardware wholesaler. The same numbers every time. */
import { FIRM, type Firm, type Order } from "./engine.ts";

const NAMES = ["Edil Sesia", "Ferramenta Moretti", "Officina Ruggeri", "Colori Agogna", "Idraulica Bassi", "Falegnameria Costa", "Serramenti Valsesia", "Impianti Greco", "Casa del Bullone",
  "Edilnovara Nord", "Carpenteria Ferri", "Utensili Landi", "Vetreria Pagani", "Elettro Sala", "Garden Ticino", "Tetti Marchesi", "Lattoneria Gatti", "Ferramenta Il Chiodo", "Restauri Bellini",
  "Meccanica Orta", "Cantieri Longhi", "Ditta Zanetti", "Manutenzioni Riva", "Agricola Monferrini", "Nautica Verbano", "Arredi Colombo", "Pavimenti Sartori", "Termoidraulica Neri", "Fabbro Villa",
  "Edilizia Fontana", "Hobby Legno", "Cooperativa La Rocca", "Ponteggi Barone", "Pitture Galli", "Infissi Donati", "Autofficina Leone", "Mobilificio Testa", "Ferramenta Due Torri", "Impresa Caruso", "Zincheria Po"];
const ITEMS: [string, number, number][] = [["Viti TPS 4x40 (100 pz)", 620, 0.4], ["Tasselli 8 mm (50 pz)", 890, 0.5], ["Punta SDS 10 mm", 740, 0.2], ["Guanti nitrile (paio)", 260, 0.1], ["Silicone trasparente", 480, 0.4],
  ["Disco taglio 125 mm", 190, 0.1], ["Schiuma poliuretanica", 710, 0.9], ["Cerniera 100 mm", 340, 0.3], ["Lucchetto 40 mm", 1150, 0.3], ["Nastro carta 50 mm", 230, 0.2], ["Catena zincata (m)", 420, 0.6],
  ["Smalto 750 ml", 1390, 1.1], ["Avvitatore 18 V", 11900, 2.4], ["Scala 7 gradini", 6900, 9], ["Cavo 3x1,5 (m)", 145, 0.15], ["Interruttore bipolare", 520, 0.1]];

interface Habit { every: number; lines: number; qty: number; margin: number; days: number; returns: number; paysCourier: number }
const HABITS: Habit[] = [
  { every: 1.4, lines: 2, qty: 4, margin: 0.2, days: 45, returns: 0.01, paysCourier: 0 },   // many tiny orders
  { every: 6, lines: 6, qty: 9, margin: 0.29, days: 35, returns: 0.01, paysCourier: 0 },     // the regular customer
  { every: 11, lines: 10, qty: 22, margin: 0.17, days: 62, returns: 0.01, paysCourier: 0 },  // big, with a low price
  { every: 4, lines: 4, qty: 7, margin: 0.31, days: 28, returns: 0.02, paysCourier: 0.5 },
  { every: 5, lines: 2, qty: 6, margin: 0.19, days: 108, returns: 0.02, paysCourier: 0 },    // pays very late
  { every: 5, lines: 3, qty: 5, margin: 0.2, days: 40, returns: 0.3, paysCourier: 0 },     // sends a lot back
];

function random(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function sampleOrders(): Order[] {
  const rnd = random(20261222), orders: Order[] = [];
  const start = Date.UTC(2026, 9, 1), end = Date.UTC(2026, 11, 22), DAY = 86_400_000;
  NAMES.forEach((customer, i) => {
    const habit = HABITS[[1, 0, 3, 1, 2, 5, 1, 3, 0, 4][i % 10]!]!;
    const margin = habit.margin + (rnd() - 0.5) * 0.05;
    for (let t = start + rnd() * habit.every * DAY; t <= end; t += habit.every * DAY * (0.5 + rnd())) {
      const d = new Date(t);
      if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
      if (d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
      const n = Math.max(1, Math.round(habit.lines * (0.5 + rnd())));
      const picked = [...ITEMS];
      for (let k = picked.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [picked[k], picked[j]] = [picked[j]!, picked[k]!]; }
      picked.length = Math.min(n, picked.length);
      let weight = 0;
      const lines = picked.map(([item, price, kg]) => {
        const qty = price > 5000 ? 1 : Math.max(1, Math.round(habit.qty * (0.4 + rnd() * 1.2)));
        weight += kg * qty;
        return { item, qty, revenueCents: price * qty, costCents: Math.round(price * qty * (1 - margin)) };
      });
      if (lines.reduce((a, l) => a + l.revenueCents, 0) < 1800) { const l = lines[0]!, k = Math.ceil(1800 / l.revenueCents); l.qty *= k; l.revenueCents *= k; l.costCents *= k; }
      const id = `V${1000 + orders.length}`, date = d.toISOString().slice(0, 10);
      orders.push({ id, customer, date, lines, weightKg: Math.round(weight * 10) / 10, chargedCents: rnd() < habit.paysCourier ? 700 : 0,
        daysToPay: Math.max(0, Math.round(habit.days * (0.75 + rnd() * 0.5))), isReturn: false });
      if (rnd() < habit.returns) {
        const l = lines[0]!;
        orders.push({ id: `R${1000 + orders.length}`, customer, date, isReturn: true, lines: [{ ...l, qty: l.qty, revenueCents: -l.revenueCents, costCents: -l.costCents }] });
      }
    }
  });
  return orders.sort((a, b) => a.date.localeCompare(b.date));
}

/** Two people, a little money aside, wages and rent. */
export const SAMPLE_FIRM: Firm = { ...FIRM, cashCents: 1_800_000, creditCents: 1_000_000, fixedMonthCents: 850_000, weekHours: 46 };
export const SAMPLE_TARIFFS = [{ upToKg: 5, cents: 690 }, { upToKg: 15, cents: 890 }, { upToKg: 30, cents: 1190 }, { upToKg: 60, cents: 1790 }];
