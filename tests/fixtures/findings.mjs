// Prints what the error check reports for a model. stdin: the model   stdout: findings
import { check } from '../../resources/js/logic/findings.ts';

let raw = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) raw += c;
process.stdout.write(JSON.stringify(check(JSON.parse(raw))));
