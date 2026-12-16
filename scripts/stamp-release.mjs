// Run in the release tree immediately before publishing the approved source SHA.
import {writeFileSync} from 'node:fs';
const sha = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(sha || '')) throw Error('Pass the full approved source commit SHA');
writeFileSync(new URL('../build.json', import.meta.url), JSON.stringify({commit:sha}, null, 2)+'\n');
