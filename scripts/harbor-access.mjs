import { harborAccessCLI } from '../src/harbor-access.mjs';

await harborAccessCLI(process.argv.slice(2));
