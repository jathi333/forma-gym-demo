import test from 'node:test';
import assert from 'node:assert/strict';
import { monthBounds, weeklyRanges, weeklySummary } from '../src/reporting.js';

test('weeks begin on joining date and cover consecutive seven-day periods', () => {
  assert.deepEqual(weeklyRanges('2026-11-18', '2026-11-30'), [
    { start: '2026-11-18', end: '2026-11-24' },
    { start: '2026-11-25', end: '2026-12-01' }
  ]);
});

test('weeks cross year and leap-day boundaries without skipping days', () => {
  assert.deepEqual(weeklyRanges('2028-02-27', '2028-03-05'), [
    { start: '2028-02-27', end: '2028-03-04' },
    { start: '2028-03-05', end: '2028-03-11' }
  ]);
  assert.deepEqual(weeklyRanges('2026-12-29', '2027-01-05'), [
    { start: '2026-12-29', end: '2027-01-04' },
    { start: '2027-01-05', end: '2027-01-11' }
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
    water: [{ intake_date: '2026-11-17' }],
    attendance: [{ attendance_date: '2026-11-22', status: 'present' }, { attendance_date: '2026-11-23', status: 'late' }],
    measurements: [{ measured_on: '2026-11-18', measurements: { Chest: 40 } }, { measured_on: '2026-11-23', measurements: { Waist: 30 } }]
  });
  assert.equal(summary.sessionCount, 1);
  assert.equal(summary.workouts.length, 1);
  assert.equal(summary.diet.length, 1);
  assert.equal(summary.water.length, 0);
  assert.equal(summary.attendance.length, 1);
  assert.equal(summary.measurements.length, 1);
});
