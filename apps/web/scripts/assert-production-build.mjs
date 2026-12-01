#!/usr/bin/env node
// Last gate before a deploy: checks the built bundle itself, so a local or
// stale build cannot be published even though it built successfully.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? 'out';
if (!existsSync(root)) {
  console.error(`REFUSE: ${root} does not exist. Build first (pnpm run build).`);
  process.exit(1);
}
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    // Pages and page data are static files too, so they are checked like scripts.
    else if (/\.(js|html|txt)$/.test(path) || name === '_headers') files.push(path);
  }
};
walk(root);
const bundle = files.map((f) => readFileSync(f, 'utf8')).join('\n');
if (!bundle.includes('https://api.timelycapsule.com/v1')) {
  console.error('REFUSE: the production API URL is not in the built files.');
  process.exit(1);
}
const local = bundle.match(/https?:\/\/(localhost|127\.0\.0\.1):\d+\/v1/);
if (local) {
  console.error(`REFUSE: the built JavaScript contains a local API URL (${local[0]}).`);
  process.exit(1);
}
const headersPath = join(root, '_headers');
const headers = existsSync(headersPath) ? readFileSync(headersPath, 'utf8') : '';
const connect = headers.match(/connect-src [^;\n]*/)?.[0] ?? '';
if (!connect) {
  console.error('REFUSE: out/_headers has no Content-Security-Policy; the site would be served without it.');
  process.exit(1);
}
if (/localhost|127\.0\.0\.1/.test(connect)) {
  console.error('REFUSE: the Content-Security-Policy allows a local address.');
  process.exit(1);
}
if (/posthog|sentry/.test(connect) && process.env.TC_ALLOW_TELEMETRY !== 'verified') {
  console.error('REFUSE: the Content-Security-Policy allows a telemetry service.');
  process.exit(1);
}
// Telemetry stays out until its outgoing data has been verified on a preview
// (BUILD.md). Allowing it is a separate, deliberate act at deploy time.
const telemetry = [
  ['a PostHog project key', /\bphc_[A-Za-z0-9]{20,}\b/],
  ['a Sentry DSN', /https:\/\/[0-9a-f]{20,}@[a-z0-9.-]+\.sentry\.io\/\d+/],
].filter(([, pattern]) => pattern.test(bundle));
if (telemetry.length && process.env.TC_ALLOW_TELEMETRY !== 'verified') {
  console.error(
    `REFUSE: the built JavaScript contains ${telemetry.map(([name]) => name).join(' and ')}. ` +
      'Build with TC_TELEMETRY=off, or set TC_ALLOW_TELEMETRY=verified after the checks in BUILD.md.',
  );
  process.exit(1);
}
console.log(
  `OK: ${files.length} files, production API URL present, no local API URL, ` +
    (telemetry.length ? 'telemetry present and explicitly allowed.' : 'no telemetry keys.'),
);
