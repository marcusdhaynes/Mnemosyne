import {readFileSync} from 'node:fs';
import {measure} from './ci-measure.mjs';
const input=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(measure(input.run,input.pages),null,2));
