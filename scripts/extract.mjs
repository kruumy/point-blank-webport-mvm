#!/usr/bin/env node
// npm run extract [-- <pbx extract flags>]: pb-extract-tools' `pbx extract` of this repo's Cross client (Clients/PBCross) into
// public/assets, with this repo's server data (--server). public/assets must be empty: move or delete the old export first.
// The tools checkout: PB_TOOLS, else the sibling folder (scripts/dev/lib/tools.mjs).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS } from './dev/lib/tools.mjs';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = spawnSync(process.execPath, [path.join(TOOLS, 'pbx.mjs'), 'extract', path.join(WEB, 'Clients/PBCross'), path.join(WEB, 'public/assets'),
  '--server', WEB, ...process.argv.slice(2)], { stdio: 'inherit' });
if (r.error) { console.error(`extract: cannot run ${TOOLS} (set PB_TOOLS): ${r.error.message}`); process.exit(1); }
process.exit(r.status ?? 1);
