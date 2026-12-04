declare module "jsbarcode" {
  interface Encoding { data: string; text: string }
  /** Passing a plain object collects the encoded bars instead of drawing them. */
  export default function JsBarcode(target: { encodings?: Encoding[] }, text: string, options?: { format?: string; [k: string]: unknown }): void;
}
