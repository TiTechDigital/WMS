import { expect, test } from "vitest";
import { answer, read } from "../web/site.ts";

const FIRST = { value: 60, cost: 48, lines: 2, pieces: 6, courier: 9, charged: 0 };
const plain = (s: string) => s.replace(/\u00a0/g, " ");

test("the first answer on the website is the one written in the page", () => {
  const it = answer(FIRST, "it")!, en = answer(FIRST, "en")!;
  expect(it.light).toBe("red");
  expect(plain(it.title)).toBe("Con questo ordine perdi 1,26 €");
  expect(it.advice.map(plain)).toEqual(["Arriva almeno a 70 € di merce per non perdere.", "Oppure fai pagare 1,50 € di trasporto."]);
  expect(plain(en.title)).toBe("You lose €1.26 on this order");
  expect(it.rows.reduce((a, x) => a + x.cents, 0)).toBe(it.left.cents);
});
test("following the advice changes the light", () => {
  expect(answer({ ...FIRST, value: 70, cost: 56, pieces: 7 }, "it")!.light).not.toBe("red");
  expect(answer({ ...FIRST, charged: 1.5 }, "it")!.light).not.toBe("red");
});
test("numbers are read the way people write them", () => {
  for (const [t, n] of [["60", 60], ["90,50", 90.5], ["90.5", 90.5], ["1.200", 1200], ["1,200", 1200], ["1.200,50", 1200.5], ["1,200.50", 1200.5], ["€ 45", 45], ["", 0], ["abc", 0], ["1.234.567", 1234567]] as const) expect(read(t), t).toBe(n);
});
test("odd input never breaks the page", () => {
  expect(answer({ ...FIRST, value: 0 }, "it")).toBeNull();
  for (const v of [{ ...FIRST, cost: 500 }, { ...FIRST, value: 1e12, pieces: 1e12, lines: 1e9 }, { ...FIRST, lines: 0, pieces: 0, courier: 0 }]) expect(Number.isFinite(answer(v, "en")!.left.cents)).toBe(true);
});
