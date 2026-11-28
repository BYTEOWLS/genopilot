import {relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolve as resolveImport} from 'eslint-import-resolver-typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sourceRoot = resolve(root, 'src');
const featureRoot = resolve(sourceRoot, 'accessions');
const publicApi = resolve(featureRoot, 'api.ts');

function within(directory, path) {
  const pathFromDirectory = relative(directory, path);
  return pathFromDirectory === '' || (pathFromDirectory !== '..' && !pathFromDirectory.startsWith(`..${sep}`) && !pathFromDirectory.startsWith(sep));
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {internal: 'Import accessions through src/accessions/api.ts, not its internal modules.'},
  },
  create(context) {
    const importer = context.filename;
    // Implementation tests may inspect internals; feature-local imports are unrestricted.
    if (!within(sourceRoot, importer) || within(featureRoot, importer)) {
      return {};
    }
    function check(node) {
      const value = node?.type === 'TemplateLiteral' && node.expressions.length === 0
        ? node.quasis[0]?.value.cooked : node?.value;
      if (typeof value !== 'string') {
        return;
      }
      const specifier = value.startsWith('file:') ? fileURLToPath(value) : value;
      const target = resolveImport(specifier, importer, {project: resolve(root, 'tsconfig.json')}).path;
      if (target && within(featureRoot, target) && target !== publicApi) {
        context.report({node, messageId: 'internal'});
      }
    }
    return {
      ImportDeclaration(node) { check(node.source); },
      ExportNamedDeclaration(node) { check(node.source); },
      ExportAllDeclaration(node) { check(node.source); },
      ImportExpression(node) { check(node.source); },
      TSImportType(node) { check(node.source); },
      TSImportEqualsDeclaration(node) { check(node.moduleReference?.expression); },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
          check(node.arguments[0]);
        }
      },
    };
  },
};
