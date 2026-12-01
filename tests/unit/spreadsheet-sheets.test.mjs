import assert from 'node:assert/strict';
import test from 'node:test';

import { loadCore } from '../helpers/core.mjs';

const core = await loadCore();

const sheets = [{ name: 'Summary' }, { name: 'Detail' }, { name: 'Sheet1' }];

test('getSheetNames keeps workbook order', () => {
  assert.deepEqual(core.getSheetNames(sheets), ['Summary', 'Detail', 'Sheet1']);
  assert.deepEqual(core.getSheetNames([]), []);
});

test('resolveSheetIndex prefers name over index', () => {
  assert.equal(core.resolveSheetIndex(sheets, { name: 'Detail', index: 0 }), 1);
  assert.equal(core.resolveSheetIndex(sheets, { index: 2 }), 2);
});

test('resolveSheetIndex returns -1 for missing name or out-of-range index', () => {
  assert.equal(core.resolveSheetIndex(sheets, { name: 'Missing' }), -1);
  assert.equal(core.resolveSheetIndex(sheets, { index: 3 }), -1);
  assert.equal(core.resolveSheetIndex(sheets, { index: -1 }), -1);
  assert.equal(core.resolveSheetIndex(sheets, {}), -1);
  assert.equal(core.resolveSheetIndex([], { name: 'Summary' }), -1);
});

test('buildSheetState clamps the index into range', () => {
  assert.deepEqual(core.buildSheetState(sheets, 1), {
    sheets: ['Summary', 'Detail', 'Sheet1'],
    sheetName: 'Detail',
    sheetIndex: 1,
  });
  assert.equal(core.buildSheetState(sheets, 9).sheetIndex, 2);
  assert.equal(core.buildSheetState(sheets, -3).sheetIndex, 0);
  assert.deepEqual(core.buildSheetState([], 0), {
    sheets: [],
    sheetName: '',
    sheetIndex: 0,
  });
});
