// The shared design code (src/lib/design) imports bwip-js; on the server it is resolved through tsconfig paths to this app's copy.
declare module "bwip-js/browser" {
  const bwipjs: { raw: (...a: unknown[]) => unknown; toSVG: (o: Record<string, unknown>) => string };
  export default bwipjs;
}
