import assert from 'node:assert/strict';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import test from 'node:test';
import {ESLint} from 'eslint';

const root = fileURLToPath(new URL('../../', import.meta.url));
const eslint = new ESLint({cwd: root});

async function errors(code: string, filename = 'src/tooling/boundary-check.ts') {
  const [result] = await eslint.lintText(code, {filePath: join(root, filename)});
  assert.ok(result);
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages));
  return result.messages;
}

const internal = '../accessions/provider/reference.js';
for (const code of [
  `import {sameReference} from '${internal}';`,
  `import type {AccessionReference} from '${internal}';`,
  `export {sameReference} from '${internal}';`,
  `export * from '${internal}';`,
  `void import('${internal}');`,
  'void import(`../accessions/provider/reference.js`);',
  'const reference = require(`../accessions/provider/reference.js`);',
  `type Reference = import('${internal}').AccessionReference;`,
  `const reference = require('${internal}');`,
  `import reference = require('${internal}');`,
  `import '${internal}';`,
  "import '../accessions/provider/../provider/reference.js';",
  `import '${join(root, 'src/accessions/provider/reference.ts')}';`,
  `import '${pathToFileURL(join(root, 'src/accessions/provider/reference.ts')).href}';`,
]) {
  test(`rejects cross-feature access: ${code}`, async () => {
    const messages = await errors(code);
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.ruleId, 'architecture/feature-boundaries');
  });
}

for (const code of [
  "import {sameReference} from '../accessions/api.js';",
  "import type {AccessionReference} from '../accessions/api.js';",
  "export * from '../accessions/api.js';",
  "void import('../accessions/api.js');",
  'void import(`../accessions/api.js`);',
  'const accessions = require(`../accessions/api.js`);',
  "import {resolve} from 'node:path';",
  "import {resolveToolingPaths} from './paths.js';",
]) {
  test(`allows public or unrelated imports: ${code}`, async () => {
    assert.deepEqual(await errors(code), []);
  });
}

for (const extension of ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']) {
  test(`enforces the boundary in .${extension} modules`, async () => {
    const filename = `src/tooling/boundary-check.${extension}`;
    const load = (path: string) => extension === 'cjs'
      ? `const accessions = require('${path}');` : `import {sameReference} from '${path}';`;
    const messages = await errors(load(internal), filename);
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.ruleId, 'architecture/feature-boundaries');
    assert.deepEqual(await errors(load('../accessions/api.js'), filename), []);
  });
}

for (const extension of ['ts', 'mts', 'cts']) {
  test(`accepts angle-bracket type assertions in .${extension} modules`, async () => {
    assert.deepEqual(await errors('const value = <string>"value";', `src/tooling/boundary-check.${extension}`), []);
  });
}

for (const extension of ['tsx', 'jsx']) {
  test(`accepts JSX in .${extension} modules`, async () => {
    assert.deepEqual(await errors('const element = <div />;', `src/ui/boundary-check.${extension}`), []);
  });
}

test('allows internal imports throughout the feature', async () => {
  assert.deepEqual(await errors("import {sameReference} from '../reference.js';", 'src/accessions/provider/ncbi/boundary-check.ts'), []);
  assert.deepEqual(await errors("export * from './provider/reference.js';", 'src/accessions/api.ts'), []);
});

test('allows implementation tests to inspect internal modules', async () => {
  assert.deepEqual(await errors("import {sameReference} from '../../src/accessions/provider/reference.js';", 'tests/accessions/boundary-check.ts'), []);
});
