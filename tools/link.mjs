// Finds the roles and formulas of a converted document. stdin: the model   stdout: the model
import { link } from '../resources/js/logic/link.ts';

let raw = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) raw += c;
process.stdout.write(JSON.stringify(link(JSON.parse(raw))));
