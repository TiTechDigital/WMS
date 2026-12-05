import { encodeSgtin96, rfidWriteZpl } from "../rfid";

/** ZPL labels for pallets and locations. Text is stripped of ZPL control characters. */
const safe = (s: string, n = 40) => String(s).replace(/[\^~\\]/g, " ").slice(0, n);

/** 4×6 inch pallet (LPN) label: big code, SKU, lot, quantity, expiry, and a Code 128 barcode of the LPN number. */
export function lpnLabelZpl(l: { id: string; sku: string; productName: string; lot: string; quantity: number; expiresAt?: string; locationCode?: string }): string {
  return [
    "^XA", "^PW812", "^LL1218", "^CI28",
    `^FO30,30^A0N,34,34^FDPALLET^FS`,
    `^FO30,80^A0N,90,90^FD${safe(l.id)}^FS`,
    "^FO30,190^GB750,3,3^FS",
    `^FO30,215^A0N,70,70^FD${safe(l.sku)}^FS`,
    `^FO30,300^A0N,36,36^FD${safe(l.productName)}^FS`,
    `^FO30,360^A0N,44,44^FDLot ${safe(l.lot)}^FS`,
    `^FO30,420^A0N,44,44^FDQty ${l.quantity}${l.expiresAt ? `   Exp ${safe(l.expiresAt, 10)}` : ""}^FS`,
    l.locationCode ? `^FO30,480^A0N,36,36^FDAt ${safe(l.locationCode)}^FS` : "",
    "^BY4,3,260",
    `^FO60,600^BCN,260,Y,N,N^FD${safe(l.id)}^FS`,
    "^XZ",
  ].filter(Boolean).join("\n");
}

/** Receiving pallet label before an LPN exists: the receipt number and the pallet's place in it. */
export function receiptPalletZpl(o: { ref: string; seq: number; of: number; supplier?: string }): string {
  return [
    "^XA", "^PW812", "^LL1218", "^CI28",
    `^FO30,30^A0N,34,34^FDRECEIPT PALLET^FS`,
    `^FO30,80^A0N,90,90^FD${safe(o.ref)}^FS`,
    `^FO30,200^A0N,60,60^FD${o.seq} / ${o.of}^FS`,
    o.supplier ? `^FO30,280^A0N,40,40^FD${safe(o.supplier)}^FS` : "",
    "^BY4,3,260",
    `^FO60,400^BCN,260,Y,N,N^FD${safe(o.ref)}-${o.seq}^FS`,
    "^XZ",
  ].filter(Boolean).join("\n");
}

/** Rack location label (4×2 inch): large text for the person, Code 128 for the scanner. */
export function locationLabelZpl(code: string): string {
  return ["^XA", "^PW812", "^LL406", "^CI28", `^FO30,30^A0N,80,80^FD${safe(code)}^FS`, "^BY4,3,170", `^FO60,150^BCN,170,N,N,N^FD${safe(code)}^FS`, "^XZ"].join("\n");
}

/** Item label with a UHF RFID tag: the tag is written with the item's GTIN and serial (SGTIN-96), and the same data is printed as text and a barcode. */
export function rfidItemLabelZpl(o: { gtin14: string; serial: number | bigint; sku: string; name: string; companyPrefixDigits?: number }): string {
  const tag = encodeSgtin96(o.gtin14, o.serial, o.companyPrefixDigits ?? 7);
  return [
    "^XA", "^PW812", "^LL406", "^CI28",
    rfidWriteZpl(tag),
    `^FO30,30^A0N,60,60^FD${safe(o.sku)}^FS`,
    `^FO30,100^A0N,34,34^FD${safe(o.name)}^FS`,
    `^FO30,150^A0N,34,34^FDSN ${String(o.serial)}^FS`,
    "^BY3,3,120", `^FO30,220^BCN,120,Y,N,N^FD${safe(o.gtin14)}^FS`,
    "^XZ",
  ].join("\n");
}
