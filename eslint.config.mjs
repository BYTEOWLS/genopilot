import parser from '@babel/eslint-parser';
import featureBoundaries from './scripts/lint/feature-boundaries.mjs';

export default [
  {ignores: ['dist/**', '.parked-tests/**', 'node_modules/**']},
  {
    files: ['src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}', 'tests/**/*.{ts,mts,cts,tsx}'],
    languageOptions: {
      parser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {babelrc: false, configFile: false, parserOpts: {plugins: ['typescript']}},
      },
    },
    plugins: {architecture: {rules: {'feature-boundaries': featureBoundaries}}},
    rules: {'architecture/feature-boundaries': 'error'},
  },
  {
    files: ['src/**/*.{jsx,tsx}', 'tests/**/*.tsx'],
    languageOptions: {
      parserOptions: {babelOptions: {parserOpts: {plugins: ['typescript', 'jsx']}}},
    },
  },
];
