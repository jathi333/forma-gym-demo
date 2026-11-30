export const SESSIONS = ['morning', 'afternoon', 'evening'];

export function isoDate(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value || '').slice(0, 10);
}

export function endOfSunday(date) {
  const day = new Date(isoDate(date) + 'T12:00:00Z');
  const daysToSunday = (7 - day.getUTCDay()) % 7;
  day.setUTCDate(day.getUTCDate() + daysToSunday);
  return isoDate(day);
}

export function addDays(date, days) {
  const value = new Date(isoDate(date) + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return isoDate(value);
}

export function weeklyRanges(joiningDate, throughDate) {
  const joined = isoDate(joiningDate);
  const through = isoDate(throughDate);
  if (!joined || !through || joined > through) return [];

  const ranges = [];
  let start = joined;
  let end = addDays(start, 6);
  while (start <= through) {
    ranges.push({ start, end });
    start = addDays(end, 1);
    end = addDays(start, 6);
  }
  return ranges;
}

export function rangeIncludes(range, date) {
  const value = isoDate(date);
  return value >= range.start && value <= range.end;
}

export function monthBounds(month) {
  const value = String(month || '');
  if (!/^\d{4}-\d{2}$/.test(value)) throw new Error('Expected a YYYY-MM month');
  const start = value + '-01';
  const end = new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)), 0));
  return { start, end: isoDate(end) };
}

export function weeklySummary(range, data) {
  const health = (data.health || []).filter((item) => rangeIncludes(range, item.report_date));
  const workouts = (data.workouts || []).filter((item) => rangeIncludes(range, item.workout_date));
  const diet = (data.diet || []).filter((item) => rangeIncludes(range, item.diet_date));
  const water = (data.water || []).filter((item) => rangeIncludes(range, item.intake_date));
  const attendance = (data.attendance || []).filter((item) => rangeIncludes(range, item.attendance_date));
  const measurements = (data.measurements || []).filter((item) => rangeIncludes(range, item.measured_on));
  return {
    health,
    workouts,
    diet,
    water,
    attendance,
    measurements,
    sessionCount: SESSIONS.filter((session) => health.some((item) => item.session === session)).length
  };
}

export function weekComparisonMetrics(summary, measurementNames) {
  const records = [...(summary.measurements || [])].sort((a, b) =>
    String(b.measured_on).localeCompare(String(a.measured_on)) ||
    String(b.created_at || '').localeCompare(String(a.created_at || ''))
  );
  const latest = (getValue) => {
    for (const record of records) {
      const value = getValue(record);
      if (value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))) return Number(value);
    }
    return null;
  };
  return {
    attendance: (summary.attendance || []).filter((entry) => ['present', 'late'].includes(entry.status)).length,
    workouts: (summary.workouts || []).filter((entry) => entry.completed !== false).length,
    weight: latest((entry) => entry.weight_kg),
    measurements: Object.fromEntries(measurementNames.map((name) => [name, latest((entry) => entry.measurements?.[name])]))
  };
}
