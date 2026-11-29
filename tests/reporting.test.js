import test from 'node:test';
import assert from 'node:assert/strict';
import { monthBounds, weeklyRanges, weeklySummary } from '../src/reporting.js';

test('first weekly report begins on joining date and ends on Sunday', () => {
  assert.deepEqual(weeklyRanges('2026-11-18', '2026-11-30'), [
    { start: '2026-11-18', end: '2026-11-22' },
    { start: '2026-11-23', end: '2026-11-29' },
    { start: '2026-11-30', end: '2026-11-30' }
  ]);
});

test('does not produce a report before joining', () => {
  assert.deepEqual(weeklyRanges('2026-11-18', '2026-11-17'), []);
});

test('monthly bounds use the actual final day of a month', () => {
  assert.deepEqual(monthBounds('2028-02'), { start: '2028-02-01', end: '2028-02-29' });
  assert.deepEqual(monthBounds('2026-11'), { start: '2026-11-01', end: '2026-11-30' });
});

test('weekly summaries keep data in its own calendar range', () => {
  const range = { start: '2026-11-18', end: '2026-11-22' };
  const summary = weeklySummary(range, {
    health: [{ report_date: '2026-11-18', session: 'morning' }, { report_date: '2026-11-23', session: 'evening' }],
    workouts: [{ workout_date: '2026-11-19' }],
    diet: [{ diet_date: '2026-11-22' }],
    water: [{ intake_date: '2026-11-17' }]
  });
  assert.equal(summary.sessionCount, 1);
  assert.equal(summary.workouts.length, 1);
  assert.equal(summary.diet.length, 1);
  assert.equal(summary.water.length, 0);
});
