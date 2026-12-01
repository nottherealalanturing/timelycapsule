#!/usr/bin/env node
// After `next build`: write Cloudflare's `_headers` into the static export,
// from the same source and the same environment files the build used.
import { mkdirSync, readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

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
