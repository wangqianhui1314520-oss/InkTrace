import { appendFile, copyFile, mkdir, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 识别资源随本站部署，浏览器不依赖第三方 CDN。
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "public", "ocr");
const engine = dirname(require.resolve("tesseract.js/package.json"));
const core = dirname(
  require.resolve("tesseract.js-core/package.json", { paths: [engine] }),
);
await mkdir(join(output, "core"), { recursive: true });
await mkdir(join(output, "lang"), { recursive: true });
await copyFile(
  join(engine, "dist", "worker.min.js"),
  join(output, "worker.min.js"),
);
await copyFile(
  join(engine, "LICENSE.md"),
  join(output, "LICENSE-tesseract.txt"),
);
await copyFile(join(core, "LICENSE"), join(output, "LICENSE-core.txt"));
for (const name of await readdir(core)) {
  if (name.endsWith(".wasm.js")) {
    await copyFile(join(core, name), join(output, "core", name));
  }
}
for (const lang of ["eng", "chi_sim"]) {
  const model = dirname(
    require.resolve(`@tesseract.js-data/${lang}/package.json`),
  );
  await copyFile(
    join(model, "4.0.0_best_int", `${lang}.traineddata.gz`),
    join(output, "lang", `${lang}.traineddata.gz`),
  );
}

// Old read-only local launchers only serve a fixed extension list. Read
// the wasm as bytes (no streaming compile), even with this portable suffix.
const hevc = join(root, "node_modules", "@hevcjs", "core");
for (const file of ["hevc-decode.js", "hevc-decode.wasm"]) {
  await copyFile(join(hevc, "dist", "wasm", file), join(output, file.endsWith(".wasm") ? file + ".txt" : file));
}
await copyFile(join(hevc, "LICENSE"), join(output, "LICENSE-hevc.txt"));

// Expose the UMD factory inside module workers without evaluating strings.
await appendFile(join(output, "hevc-decode.js"), "\nexport default HEVCDecoderModule;\n");
