import { checkDigit } from "./gs1";

/**
 * EPC tag data for UHF RFID (GS1 EPC Tag Data Standard): SGTIN-96 for a trade item with a serial number, SSCC-96 for a pallet.
 * A tag carries 96 bits, shown as 24 hexadecimal characters.
 */
export interface Sgtin { gtin14: string; serial: bigint; filter: number }
export interface Sscc { sscc: string; filter: number }

// partition → [company prefix bits, company prefix digits, second field bits, second field digits]
const SGTIN_PARTITION: [number, number, number, number][] = [[40, 12, 4, 1], [37, 11, 7, 2], [34, 10, 10, 3], [30, 9, 14, 4], [27, 8, 17, 5], [24, 7, 20, 6], [20, 6, 24, 7]];
const SSCC_PARTITION: [number, number, number, number][] = [[40, 12, 18, 5], [37, 11, 21, 6], [34, 10, 24, 7], [30, 9, 28, 8], [27, 8, 31, 9], [24, 7, 34, 10], [20, 6, 38, 11]];
const SGTIN_HEADER = 0x30, SSCC_HEADER = 0x31;
const MAX_SERIAL = (1n << 38n) - 1n;

const bits = (value: bigint, n: number) => { if (value < 0n || value >= 1n << BigInt(n)) throw new Error("A number does not fit its field."); return value; };
const hex = (v: bigint) => v.toString(16).toUpperCase().padStart(24, "0");
const digits = (n: bigint, len: number) => n.toString().padStart(len, "0");

/** A GTIN-14 (with a correct check digit) becomes the 24-character tag value. `companyPrefixDigits` is the length of the GS1 company prefix (6 to 12). */
export function encodeSgtin96(gtin14: string, serial: number | bigint, companyPrefixDigits = 7, filter = 1): string {
  if (!/^\d{14}$/.test(gtin14) || checkDigit(gtin14.slice(0, 13)) !== Number(gtin14[13])) throw new Error("Not a valid GTIN-14.");
  const s = BigInt(serial);
  if (s < 0n || s > MAX_SERIAL) throw new Error("The serial number is too large for a 96-bit tag.");
  const part = SGTIN_PARTITION.findIndex((p) => p[1] === companyPrefixDigits);
  if (part < 0) throw new Error("The company prefix must be 6 to 12 digits.");
  if (!Number.isInteger(filter) || filter < 0 || filter > 7) throw new Error("The filter must be 0 to 7.");
  const [cpBits, cpDigits, irBits, irDigits] = SGTIN_PARTITION[part];
  const cp = BigInt(gtin14.slice(1, 1 + cpDigits)); // digits after the indicator
  const ir = BigInt(gtin14[0] + gtin14.slice(1 + cpDigits, 13)); // indicator digit first, then the item reference
  if (gtin14.slice(1 + cpDigits, 13).length + 1 !== irDigits) throw new Error("The company prefix length does not fit this GTIN.");
  let v = BigInt(SGTIN_HEADER);
  v = (v << 3n) | BigInt(filter);
  v = (v << 3n) | BigInt(part);
  v = (v << BigInt(cpBits)) | bits(cp, cpBits);
  v = (v << BigInt(irBits)) | bits(ir, irBits);
  v = (v << 38n) | s;
  return hex(v);
}

export function decodeSgtin96(tag: string): Sgtin | null {
  const t = tag.trim().toUpperCase();
  if (!/^[0-9A-F]{24}$/.test(t)) return null;
  // Fields from the left: header 8, filter 3, partition 3, then two fields that depend on the partition, then the 38-bit serial.
  const full = BigInt("0x" + t);
  const serial = full & MAX_SERIAL;
  if (Number(full >> 88n) !== SGTIN_HEADER) return null;
  const filter = Number((full >> 85n) & 7n), part = Number((full >> 82n) & 7n);
  if (part > 6) return null;
  const [cpBits, cpDigits, irBits, irDigits] = SGTIN_PARTITION[part];
  const rest = full & ((1n << 82n) - 1n);
  const cp = (rest >> (BigInt(irBits) + 38n)) & ((1n << BigInt(cpBits)) - 1n);
  const ir = (rest >> 38n) & ((1n << BigInt(irBits)) - 1n);
  const irText = digits(ir, irDigits), cpText = digits(cp, cpDigits);
  if (irText.length !== irDigits || cpText.length !== cpDigits) return null;
  const body = irText[0] + cpText + irText.slice(1);
  return { gtin14: body + checkDigit(body), serial, filter };
}

/** An 18-digit SSCC (pallet number) becomes the 24-character tag value. */
export function encodeSscc96(sscc: string, companyPrefixDigits = 7, filter = 2): string {
  if (!/^\d{18}$/.test(sscc) || checkDigit(sscc.slice(0, 17)) !== Number(sscc[17])) throw new Error("Not a valid SSCC.");
  const part = SSCC_PARTITION.findIndex((p) => p[1] === companyPrefixDigits);
  if (part < 0) throw new Error("The company prefix must be 6 to 12 digits.");
  const [cpBits, cpDigits, srBits] = SSCC_PARTITION[part];
  const cp = BigInt(sscc.slice(1, 1 + cpDigits));
  const sr = BigInt(sscc[0] + sscc.slice(1 + cpDigits, 17)); // extension digit first, then the serial reference
  let v = BigInt(SSCC_HEADER);
  v = (v << 3n) | BigInt(filter);
  v = (v << 3n) | BigInt(part);
  v = (v << BigInt(cpBits)) | bits(cp, cpBits);
  v = (v << BigInt(srBits)) | bits(sr, srBits);
  v <<= 24n; // 24 bits are reserved
  return hex(v);
}

export function decodeSscc96(tag: string): Sscc | null {
  const t = tag.trim().toUpperCase();
  if (!/^[0-9A-F]{24}$/.test(t)) return null;
  const full = BigInt("0x" + t);
  if (Number(full >> 88n) !== SSCC_HEADER) return null;
  const filter = Number((full >> 85n) & 7n), part = Number((full >> 82n) & 7n);
  if (part > 6) return null;
  const [cpBits, cpDigits, srBits, srDigits] = SSCC_PARTITION[part];
  const rest = (full >> 24n) & ((1n << 58n) - 1n);
  const cp = (rest >> BigInt(srBits)) & ((1n << BigInt(cpBits)) - 1n);
  const sr = rest & ((1n << BigInt(srBits)) - 1n);
  const srText = digits(sr, srDigits), cpText = digits(cp, cpDigits);
  if (srText.length !== srDigits || cpText.length !== cpDigits) return null;
  const body = srText[0] + cpText + srText.slice(1);
  return { sscc: body + checkDigit(body), filter };
}

/** ZPL that writes the tag value to the label's RFID tag (Zebra RFID printers). Put it inside a label, before ^XZ. */
export const rfidWriteZpl = (tagHex: string) => {
  if (!/^[0-9A-F]{24}$/i.test(tagHex)) throw new Error("A tag value is 24 hexadecimal characters.");
  return `^RS8,,,1,N\n^RFW,H,,,A^FD${tagHex.toUpperCase()}^FS`;
};

/** Is this scanned text an EPC tag read (24 hex characters of a known kind)? */
export const looksLikeEpc = (s: string) => /^[0-9A-Fa-f]{24}$/.test(s.trim()) && /^3[01]/i.test(s.trim());
