#!/usr/bin/env node
// npm run extract [-- <pbx extract flags>]: pb-extract-tools' `pbx extract` of this repo's Cross client (Clients/PBCross) into
// public/assets, with the original server's data in extract-data (--server). public/assets must be empty: move or delete the old
// export first. The tools checkout: PB_TOOLS, else the sibling folder.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS = path.resolve(process.env.PB_TOOLS ?? path.join(WEB, '../pb-extract-tools'));
const r = spawnSync(process.execPath, [path.join(TOOLS, 'pbx.mjs'), 'extract', path.join(WEB, 'Clients/PBCross'), path.join(WEB, 'public/assets'),
  '--server', path.join(WEB, 'extract-data'), ...process.argv.slice(2)], { stdio: 'inherit' });
if (r.error) { console.error(`extract: cannot run ${TOOLS} (set PB_TOOLS): ${r.error.message}`); process.exit(1); }
process.exit(r.status ?? 1);
