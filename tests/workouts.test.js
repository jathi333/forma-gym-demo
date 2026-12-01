import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workoutChange, missingLegacyWorkouts } from '../src/workouts.js';

test('new workouts with the same date and session remain separate; edits keep their own id', () => {
  const payload = { member_id: 'member', workout_date: '2026-12-01', session: 'morning', title: 'Chest' };
  const first = workoutChange(null, payload, 'first');
  const second = workoutChange(null, payload, 'second');
  assert.equal(first.mode, 'insert');
  assert.equal(second.mode, 'insert');
  assert.notEqual(first.data.id, second.data.id);
  assert.equal(second.id, second.data.id);
  assert.deepEqual(workoutChange({ id: 'first', updated_at: 'version' }, payload), {
    mode: 'update', table: 'workout_records', id: 'first', expected: 'version', data: payload
  });
});

test('legacy import preserves repeated entries and does not reimport existing copies', () => {
  const item = { workout_date: '2026-12-01', session: 'morning', title: 'Chest', notes: '', exercises: [], muscle_group_names: [], completed: true };
  const other = { ...item, title: 'Back' };
  assert.deepEqual(missingLegacyWorkouts([item], [item, item, other]), [item, other]);
  assert.deepEqual(missingLegacyWorkouts([item, item, other], [item, item, other]), []);
});
