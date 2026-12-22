/** One HTML file with everything inside: it opens from the disk, by e-mail, or from the service. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const at = (p) => new URL(p, import.meta.url);
const js = (await build({ entryPoints: [at("web/app.ts").pathname], bundle: true, format: "iife", target: "es2022", write: false, minify: true, legalComments: "none", charset: "utf8" })).outputFiles[0].text;
let css = await readFile(at("web/style.css"), "utf8");
let faces = "";
for (const w of [400, 600, 700, 800]) {
  const font = await readFile(at(`node_modules/@fontsource/overpass/files/overpass-latin-${w}-normal.woff2`));
  faces += `@font-face{font-family:Overpass;font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${font.toString("base64")}) format("woff2")}`;
}
css = (await build({ stdin: { contents: css, loader: "css" }, minify: true, write: false, target: "chrome125" })).outputFiles[0].text;
const html = (await readFile(at("web/index.html"), "utf8"))
  .replace("/*STYLE*/", () => faces + css).replace("/*SCRIPT*/", () => js.replace(/<\/script/gi, "<\\/script"));
await mkdir(at("dist"), { recursive: true });
await writeFile(at("dist/semaforo.html"), html);
// The try-it box of titechdigital.it: copied there as assets/js/semaforo.js by that site's tools/build_semaforo_page.py.
await build({ entryPoints: [at("web/site.ts").pathname], bundle: true, format: "iife", target: "es2020", outfile: at("dist/site.js").pathname, minify: true, legalComments: "none", charset: "utf8" });
console.log(`dist/semaforo.html ${(html.length / 1024).toFixed(0)} KB`);
