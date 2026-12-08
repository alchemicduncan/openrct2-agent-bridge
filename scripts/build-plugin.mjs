import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const entryPoint = path.join(rootDir, "src/plugin/index.ts");
const outFile = path.join(rootDir, "dist/openrct2-agent-bridge.js");

await esbuild.build({
  entryPoints: [entryPoint],
  outfile: outFile,
  bundle: true,
  format: "iife",
  platform: "neutral",
  target: ["es2022"],
  sourcemap: false,
  minify: false,
  banner: {
    js: "// OpenRCT2 Agent Bridge Plugin (auto-bundled for QuickJS-NG)\n",
  },
});

console.log(`Built plugin bundle: ${outFile}`);

// Optional: copy into a target user-data-path plugin folder if --install-dir <dir> is provided
const installIdx = process.argv.indexOf("--install-dir");
if (installIdx !== -1 && process.argv[installIdx + 1]) {
  const targetDir = path.resolve(process.argv[installIdx + 1]);
  fs.mkdirSync(targetDir, { recursive: true });
  const targetFile = path.join(targetDir, "openrct2-agent-bridge.js");
  fs.copyFileSync(outFile, targetFile);
  console.log(`Installed plugin bundle to: ${targetFile}`);
}
