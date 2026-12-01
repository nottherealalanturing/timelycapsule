#!/usr/bin/env node
// After `next build`: finish the static export.
//  - Write Cloudflare's `_headers`, from the same source and the same environment
//    files the build used.
//  - Remove pages that answer "not found" in production. An export saves them as
//    ordinary files, which would be served with status 200.
//  - Check that the earlier address of the recipient preview image still leads to
//    the image recipient pages advertise.
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

for (const path of ['out/specimen.html', 'out/specimen.txt', 'out/specimen']) {
  rmSync(path, { recursive: true, force: true });
}

const previewRule = readFileSync('out/_redirects', 'utf8').match(/^\/c\/:token\/opengraph-image-\S+ (\S+) 200$/m);
const advertised = readFileSync('out/c/_.html', 'utf8').match(/property="og:image" content="([^"]+)"/);
if (!previewRule || !advertised || new URL(advertised[1]).pathname !== previewRule[1] || !existsSync(`out${previewRule[1]}`)) {
  console.error(
    `The earlier preview image address no longer leads to the image recipient pages advertise ` +
      `(rule: ${previewRule?.[1] ?? 'missing'}, pages: ${advertised ? new URL(advertised[1]).pathname : 'none'}). ` +
      `Update public/_redirects.`,
  );
  process.exit(1);
}

const require = createRequire(import.meta.url);
const ts = require('typescript');
const fromNext = createRequire(require.resolve('next/package.json'));
fromNext('@next/env').loadEnvConfig(process.cwd(), false, { info() {}, error: console.error });

const dir = mkdtempSync(join(tmpdir(), 'tc-headers-'));
mkdirSync(dir, { recursive: true });
for (const name of ['build-config', 'security-headers']) {
  const { outputText } = ts.transpileModule(readFileSync(`${name}.ts`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  writeFileSync(join(dir, `${name}.mjs`), outputText.replace("'./build-config'", "'./build-config.mjs'"));
}
try {
  const { headersFile } = await import(pathToFileURL(join(dir, 'security-headers.mjs')).href);
  writeFileSync('out/_headers', headersFile(process.env, readFileSync('public/_headers', 'utf8')));
  console.log('wrote out/_headers');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
