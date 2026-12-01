export function workoutChange(record, payload, newId) {
  if (record) {
    return { mode: 'update', table: 'workout_records', id: record.id, expected: record.updated_at, data: payload };
  }
  return { mode: 'insert', table: 'workout_records', id: newId, data: { id: newId, ...payload } };
}

function workoutSignature(workout) {
  return JSON.stringify([
    workout.workout_date, workout.session, workout.title, workout.notes || '',
    workout.exercises || [], workout.muscle_group_names || [], workout.completed !== false
  ]);
}

// Match existing entries one at a time so repeated legacy workouts remain distinct.
export function missingLegacyWorkouts(existing, imported) {
  const counts = new Map();
  for (const workout of existing) {
    const key = workoutSignature(workout);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return imported.filter((workout) => {
    const key = workoutSignature(workout);
    const count = counts.get(key) || 0;
    if (!count) return true;
    counts.set(key, count - 1);
    return false;
  });
}
