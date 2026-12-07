import { writeFileSync } from 'node:fs';
import { relative } from 'node:path';

export default async function* report(events) {
  const cases = [];
  for await (const { type, data } of events) {
    if (type === 'test:stderr') yield data.message;
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    const match = /^\[([^\]]+)\]/.exec(data.name);
    const status = data.skip ? 'skip' : data.todo ? 'todo' : type.slice(5);
    const file = relative(process.cwd(), data.file).replaceAll('\\', '/');
    const error = data.details?.error;
    const failure = error?.cause?.stack || error?.stack || error?.cause?.message || error?.message;
    cases.push({ file, id: match?.[1], title: data.name, status, duration: data.details?.duration_ms, failure });
    yield status + ' ' + data.name + '\n';
    if (failure) yield failure + '\n';
  }
  writeFileSync(process.env.CLASSWORK_CASE_RESULTS, JSON.stringify(cases, null, 2));
}
