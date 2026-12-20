#!/usr/bin/env node
// npm run extract [-- <pbx extract flags>]: pb-extract-tools' `pbx extract` of this repo's Cross client (Clients/PBCross) into
// public/assets. public/assets must be empty: move or delete the old export first.
// The tools checkout: PB_TOOLS, else the sibling folder (pb-extract-tools or pb-extract-tools-public).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIBLINGS = ['../pb-extract-tools', '../pb-extract-tools-public'].map((p) => path.join(WEB, p));
const TOOLS = path.resolve(process.env.PB_TOOLS ?? SIBLINGS.find((p) => fs.existsSync(path.join(p, 'pbx.mjs'))) ?? SIBLINGS[0]);
const die = (msg) => { console.error(`extract: ${msg}`); process.exit(1); };
if (!fs.existsSync(path.join(TOOLS, 'pbx.mjs'))) die(`no pb-extract-tools at ${TOOLS} (set PB_TOOLS)`);
// an extractor from before item-ids.json writes the older layout (server ids and names) this app no longer reads
if (!fs.existsSync(path.join(TOOLS, 'item-ids.json'))) die(`${TOOLS} has no item-ids.json: update pb-extract-tools`);
const r = spawnSync(process.execPath, [path.join(TOOLS, 'pbx.mjs'), 'extract', path.join(WEB, 'Clients/PBCross'), path.join(WEB, 'public/assets'),
  ...process.argv.slice(2)], { stdio: 'inherit' });
if (r.error) die(`cannot run ${TOOLS} (set PB_TOOLS): ${r.error.message}`);
process.exit(r.status ?? 1);
