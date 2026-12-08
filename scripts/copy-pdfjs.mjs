// 把 pdf.js 的 CMap（中日韩字体编码表）和标准字体复制到 public/，随应用一起打包，离线可用。
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pkg = dirname(require.resolve("pdfjs-dist/package.json"));
const out = join(process.cwd(), "public", "pdfjs");
mkdirSync(out, { recursive: true });
for (const dir of ["cmaps", "standard_fonts"]) {
  const src = join(pkg, dir);
  if (!existsSync(src)) throw new Error(`pdfjs-dist 缺少 ${dir}`);
  cpSync(src, join(out, dir), { recursive: true });
}
console.log("pdf.js 资源已复制到 public/pdfjs");
