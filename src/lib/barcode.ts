import JsBarcode from "jsbarcode";

/** Code 128 as a run-length list of bars: [x, width] pairs in modules, plus total width. */
export function code128Bars(text: string): { bars: [number, number][]; width: number; encoded: string } {
  const o: { encodings?: { data: string; text: string }[] } = {};
  JsBarcode(o, text, { format: "CODE128" });
  const data = o.encodings?.[0]?.data ?? "";
  const bars: [number, number][] = [];
  for (let i = 0; i < data.length; ) {
    if (data[i] === "1") {
      let j = i;
      while (data[j] === "1") j++;
      bars.push([i, j - i]);
      i = j;
    } else i++;
  }
  return { bars, width: data.length, encoded: data };
}
