import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitizeTerminalMultiline, sanitizeTerminalText} from '../../src/ui/sanitize.js';

test('preserves notice paragraphs while removing other terminal controls', () => {
  assert.equal(sanitizeTerminalMultiline('first\u001b[31m\u0000\r\n\nsecond\t\u009b'), 'first[31m\n\nsecond');
});

test('removes terminal control characters from rendered values', () => {
  assert.equal(
    sanitizeTerminalText('safe\u001b[31mspoofed\u0000\ntext'),
    'safe[31mspoofedtext',
  );
});
