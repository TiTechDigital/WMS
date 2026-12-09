/**
 * A printed thing a company designs itself: a label for a printer, or a document (packing slip, delivery note) for a normal printer.
 * Everything is in millimetres so one design works on a 203, 300 or 600 dpi printer and on paper.
 * Text and barcode content may hold {fields} that are filled from the thing being printed.
 */
export type LabelKind = "location" | "lpn" | "receipt" | "item";
export type DocKind = "packing_slip" | "delivery_note";
export type DesignKind = LabelKind | DocKind;
export const LABEL_KINDS: LabelKind[] = ["location", "lpn", "receipt", "item"];
export const DOC_KINDS: DocKind[] = ["packing_slip", "delivery_note"];
export const DESIGN_KINDS: DesignKind[] = [...LABEL_KINDS, ...DOC_KINDS];
export const isDocKind = (k: string): k is DocKind => (DOC_KINDS as string[]).includes(k);
export const isLabelKind = (k: string): k is LabelKind => (LABEL_KINDS as string[]).includes(k);

export type Rotation = 0 | 90 | 180 | 270;
export type Symbology = "code128" | "gs1-128" | "code39" | "ean13" | "ean8" | "upca" | "itf14" | "itf" | "qr" | "datamatrix" | "pdf417";
export const SYMBOLOGIES: Symbology[] = ["code128", "gs1-128", "code39", "ean13", "ean8", "upca", "itf14", "itf", "qr", "datamatrix", "pdf417"];
export const TWO_D: Symbology[] = ["qr", "datamatrix", "pdf417"];
export type Align = "left" | "center" | "right";
export type Pages = "all" | "first" | "last" | "notFirst";

interface Common {
  id: string;
  x: number; y: number; // top-left of the element before rotation, in mm
  rotation?: Rotation; // clockwise, about the centre of its box
  locked?: boolean;
  hidden?: boolean;
  name?: string;
  /** Documents only: which pages the element appears on. */
  pages?: Pages;
}
export interface TextEl extends Common { type: "text"; w: number; h: number; text: string; size: number; bold?: boolean; italic?: boolean; align?: Align; wrap?: boolean; invert?: boolean; font?: "sans" | "serif" | "mono" }
export interface BarcodeEl extends Common {
  type: "barcode"; w: number; h: number; symbology: Symbology; data: string;
  /** Print the characters under the bars (1-D codes). */
  readable?: boolean;
  /** QR error correction. */
  ec?: "L" | "M" | "Q" | "H";
}
export interface BoxEl extends Common { type: "box"; w: number; h: number; thickness: number; fill?: boolean }
export interface ImageEl extends Common { type: "image"; w: number; h: number; src: string; /** 0-255: darker than this prints black on a label. */ threshold?: number }
export interface TableColumn { header: string; field: string; w: number; align?: Align }
export interface TableEl extends Common { type: "table"; w: number; h: number; columns: TableColumn[]; rowH: number; size: number; header?: boolean; grid?: boolean; zebra?: boolean }
export interface RfidEl extends Common { type: "rfid"; gtin: string; serial: string; prefixDigits: number; w?: number; h?: number }
export type DesignElement = TextEl | BarcodeEl | BoxEl | ImageEl | TableEl | RfidEl;
export type ElementType = DesignElement["type"];

export interface Design {
  version: 2;
  kind: DesignKind;
  name: string;
  /** Page (label or sheet) size in mm. */
  page: { w: number; h: number };
  /** Printer resolution for labels. */
  dpi?: 203 | 300 | 600;
  /** Documents: space kept clear at the page edges, used by tables that continue on a second page. */
  margin?: number;
  elements: DesignElement[];
}

/** What the designs of a company look like in storage. */
export interface StoredDesign { id: string; kind: DesignKind; name: string; isDefault: boolean; design: Design; updatedAt?: string }
/** A reusable barcode setting, so a company defines "pallet SSCC" once and drops it on any label. */
export interface BarcodeFormat { id: string; name: string; symbology: Symbology; data: string; readable: boolean; ec?: "L" | "M" | "Q" | "H"; description?: string }

export type Row = Record<string, string | number | undefined>;
export type Data = Record<string, string | number | undefined>;
export interface PrintData { fields: Data; rows?: Row[] }

export const LIMITS = {
  elements: 80, textLen: 500, dataLen: 1000, imageBytes: 200_000, columns: 12,
  label: { min: 15, max: 400 }, doc: { min: 50, max: 500 },
};
