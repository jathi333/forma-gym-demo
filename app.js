import { SESSIONS, monthBounds, weeklyRanges, weeklySummary, weekComparisonMetrics } from './src/reporting.js';
import { workoutChange, missingLegacyWorkouts } from './src/workouts.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const MUSCLES = ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Legs', 'Abs'];
const MEALS = ['breakfast', 'lunch', 'snacks', 'dinner'];
const MEASUREMENTS = ['Neck', 'Shoulder', 'Chest', 'Arms', 'Forearms', 'Waist', 'Thighs', 'Calves'];
const QUEUE_KEY = 'forma-gym-cloud-pending-v1';
const LEGACY_KEY = 'forma-gym-single-computer-v1';

let db;
let authUser;
let currentMember;
let members = [];
let branches = [];
let selectedMemberId;
let page = 'overview';
let detailTab = 'health';
let memberData = emptyMemberData();
let reportRangeIndex = -1;
let compareRangeIndex = -1;
let reportMonth = today().slice(0, 7);
let channel;
let saving = false;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function today() { const date = new Date(); return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-'); }
function emptyMemberData() { return { health: [], workouts: [], diet: [], water: [], comments: [], attendance: [], measurements: [] }; }
function uuid() { return crypto.randomUUID(); }
function initials(name) { return String(name || '?').split(/\s+/).map((word) => word[0]).join('').slice(0, 2).toUpperCase(); }
function isStaff() { return currentMember && ['admin', 'trainer'].includes(currentMember.role); }
function isAdmin() { return currentMember && currentMember.role === 'admin'; }
function selectedMember() { return members.find((member) => member.id === selectedMemberId) || (isStaff() ? null : currentMember); }
function userFacingError(error) { return error?.message || String(error || 'An unexpected error occurred.'); }
function statusText() {
  const pending = pendingQueue().length;
  if (!navigator.onLine) return 'Offline' + (pending ? ' · ' + pending + ' queued' : '');
  if (saving) return 'Saving…';
  return pending ? 'Syncing ' + pending + ' change' + (pending === 1 ? '' : 's') : 'Saved';
}
function toast(message) {
  const node = $('#toast');
  if (!node) return;
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove('show'), 3000);
}
function setStatus() {
  $$('.syncStatus').forEach((node) => {
    node.textContent = statusText();
    node.className = 'status syncStatus ' + (navigator.onLine ? 'online' : 'offline');
  });
}
function pendingQueue() {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch { return []; }
}
function setPendingQueue(items) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  setStatus();
}
function enqueue(change) {
  const items = pendingQueue();
  const index = items.findIndex((item) => item.table === change.table && item.id === change.id && item.mode !== 'insert');
  if (index >= 0) items[index] = change; else items.push(change);
  setPendingQueue(items);
  toast('Offline: change queued safely for synchronization.');
}
function showSetup(message) {
  $('#app').innerHTML = '<main class="auth"><section class="authcard"><div class="loginmark">TC</div><h1>Cloud setup required</h1><p>' + esc(message) + '</p><div class="notice warn">This app intentionally has no local-data fallback. Configure Supabase before storing member data.</div></section></main>';
}
async function config() {
  if (window.FORMA_GYM_CONFIG?.supabaseUrl) return window.FORMA_GYM_CONFIG;
  const response = await fetch('/api/config', { cache: 'no-store' });
  if (!response.ok) throw new Error('The deployment configuration endpoint is unavailable.');
  return response.json();
}

async function boot() {
  try {
    const settings = await config();
    if (!settings.supabaseUrl || !settings.supabaseAnonKey) {
      showSetup('Set SUPABASE_URL and SUPABASE_ANON_KEY in Vercel, or use an untracked config.js while developing locally.');
      return;
    }
    if (!window.supabase?.createClient) {
      showSetup('The secure database client did not load. Check the internet connection and reload.');
      return;
    }
    db = window.supabase.createClient(settings.supabaseUrl, settings.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    const { data } = await db.auth.getSession();
    if (['recovery', 'invite'].includes(hash.get('type'))) return renderPasswordRecovery();
    if (!data.session) return renderLogin();
    authUser = data.session.user;
    await startApp();
  } catch (error) {
    showSetup(userFacingError(error));
  }
}

function renderLogin(message = '') {
  $('#app').innerHTML = '<main class="auth"><form id="loginForm" class="authcard"><div class="loginmark">TC</div><h1>Trainer sign in</h1><p>Only authorised trainers can access this workspace. Client records are managed by your trainer.</p>' +
    (message ? '<div class="notice error">' + esc(message) + '</div>' : '') +
    '<div class="field"><label>Email</label><input name="email" type="email" autocomplete="email" required></div>' +
    '<div class="field"><label>Password</label><input name="password" type="password" autocomplete="current-password" required></div>' +
    '<button type="submit" class="primary" style="width:100%">Sign in</button><p><button type="button" class="mutedlink" id="forgotPassword">Forgot password?</button></p></form></main>';
  $('#loginForm').onsubmit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('button[type="submit"]', form);
    button.disabled = true;
    button.textContent = 'Signing in…';
    try {
      const { data, error } = await db.auth.signInWithPassword({ email: form.email.value.trim(), password: form.password.value });
      if (error) return renderLogin(error.message);
      if (!data.user) return renderLogin('We could not sign you in. Please try again.');
      authUser = data.user;
      await startApp();
    } catch (error) {
      renderLogin('Sign-in could not be completed. ' + userFacingError(error));
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = 'Sign in';
      }
    }
  };
  $('#forgotPassword').onclick = async () => {
    const email = $('#loginForm').email.value.trim();
    if (!email) return renderLogin('Enter your email address first, then select “Forgot password?”');
    try {
      const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      toast(error ? error.message : 'Password-reset instructions have been sent.');
    } catch (error) {
      toast('Password reset could not be started. ' + userFacingError(error));
    }
  };
}

function renderPasswordRecovery() {
  $('#app').innerHTML = '<main class="auth"><form id="recoveryForm" class="authcard"><div class="loginmark">TC</div><h1>Set a new password</h1><p>Choose a password with at least eight characters.</p><div class="field"><label>New password</label><input name="password" type="password" minlength="8" required></div><button class="primary" style="width:100%">Update password</button></form></main>';
  $('#recoveryForm').onsubmit = async (event) => {
    event.preventDefault();
    const { error } = await db.auth.updateUser({ password: event.currentTarget.password.value });
    if (error) return toast(error.message);
    history.replaceState({}, document.title, location.pathname);
    toast('Password updated. Please sign in.');
    renderLogin();
  };
}

async function startApp() {
  const { data, error } = await db.from('members').select('*').eq('auth_user_id', authUser.id).maybeSingle();
  if (error) return renderLogin(error.message);
  if (!data) return renderLogin('Your account is awaiting administrator setup.');
  if (!data.is_active) {
    await db.auth.signOut();
    return renderLogin('This account has been deactivated. Please contact the gym.');
  }
  currentMember = data;
  if (!isAdmin()) {
    await db.auth.signOut();
    return renderLogin('This portal is for trainer accounts only. Your trainer manages your membership record.');
  }
  await loadMembers();
  await loadBranches();
  if (!selectedMemberId) selectedMemberId = members.find((member) => member.role === 'member')?.id;
  await loadMemberData(selectedMemberId);
  subscribe();
  render();
  flushQueue();
}

async function loadMembers() {
  const { data, error } = await db.from('members').select('*').order('full_name');
  if (error) throw error;
  members = data || [];
}
async function loadBranches() {
  const { data, error } = await db.from('branches').select('*').order('name');
  if (error) throw error;
  branches = data || [];
}
async function loadMemberData(memberId) {
  if (!memberId) {
    memberData = emptyMemberData();
    return;
  }
  const queries = await Promise.all([
    db.from('health_reports').select('*').eq('member_id', memberId).order('report_date', { ascending: false }),
    db.from('workout_records').select('*').eq('member_id', memberId).order('workout_date', { ascending: false }),
    db.from('diet_entries').select('*').eq('member_id', memberId).order('diet_date', { ascending: false }),
    db.from('water_intake').select('*').eq('member_id', memberId).order('intake_date', { ascending: false }),
    db.from('monthly_report_comments').select('*').eq('member_id', memberId).order('report_month', { ascending: false }).order('created_at', { ascending: false }),
    db.from('member_attendance').select('*').eq('member_id', memberId).order('attendance_date', { ascending: false }),
    db.from('body_measurements').select('*').eq('member_id', memberId).order('measured_on', { ascending: false }).order('created_at', { ascending: false })
  ]);
  const error = queries.find((result) => result.error)?.error;
  if (error) throw error;
  memberData = { health: queries[0].data || [], workouts: queries[1].data || [], diet: queries[2].data || [], water: queries[3].data || [], comments: queries[4].data || [], attendance: queries[5].data || [], measurements: queries[6].data || [] };
}
async function refreshCurrent(quiet = false) {
  try {
    if (isStaff()) await loadMembers();
    await loadMemberData(selectedMemberId);
    if (!quiet) render();
    else if (page === 'detail') render();
  } catch (error) { toast(userFacingError(error)); }
}
function subscribe() {
  if (channel) db.removeChannel(channel);
  if (!selectedMemberId) return;
  channel = db.channel('member-sync-' + selectedMemberId)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'health_reports', filter: 'member_id=eq.' + selectedMemberId }, () => refreshCurrent(true))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'workout_records', filter: 'member_id=eq.' + selectedMemberId }, () => refreshCurrent(true))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'diet_entries', filter: 'member_id=eq.' + selectedMemberId }, () => refreshCurrent(true))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'water_intake', filter: 'member_id=eq.' + selectedMemberId }, () => refreshCurrent(true))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'monthly_report_comments', filter: 'member_id=eq.' + selectedMemberId }, () => refreshCurrent(true))
    .subscribe();
}

async function applyChange(change) {
  let query;
  if (change.mode === 'insert') query = db.from(change.table).insert(change.data).select();
  if (change.mode === 'update') {
    query = db.from(change.table).update(change.data).eq('id', change.id);
    if (change.expected) query = query.eq('updated_at', change.expected);
    query = query.select();
  }
  if (change.mode === 'delete') query = db.from(change.table).delete().eq('id', change.id).select();
  const { data, error } = await query;
  if (error) throw error;
  if (change.mode === 'update' && change.expected && !(data || []).length) {
    const conflict = new Error('This record was changed on another device. The latest copy has been loaded; review it before saving again.');
    conflict.code = 'CONFLICT';
    throw conflict;
  }
  return data;
}
async function persist(change) {
  if (!navigator.onLine) return enqueue(change);
  saving = true; setStatus();
  try {
    const result = await applyChange(change);
    await refreshCurrent();
    toast('Saved successfully.');
    return result;
  } catch (error) {
    if (error.code === 'CONFLICT') {
      await refreshCurrent();
      toast(error.message);
      return;
    }
    if (!navigator.onLine || /network|fetch/i.test(userFacingError(error))) {
      enqueue(change);
      return;
    }
    if (error.code === '23505') {
      await refreshCurrent();
      toast('A matching record was saved on another device. The latest data has been loaded.');
      return;
    }
    toast(userFacingError(error));
    throw error;
  } finally {
    saving = false; setStatus();
  }
}
async function flushQueue() {
  if (!navigator.onLine || !db || !pendingQueue().length) return;
  const queue = pendingQueue();
  let remaining = [];
  saving = true; setStatus();
  for (let index = 0; index < queue.length; index++) {
    try { await applyChange(queue[index]); }
    catch (error) {
      remaining = queue.slice(index);
      if (error.code === 'CONFLICT') toast('A queued change conflicted with a newer record. It was kept for review.');
      break;
    }
  }
  setPendingQueue(remaining);
  saving = false; setStatus();
  await refreshCurrent();
}

function shell(title, body, active) {
  const staffNav = '<button data-nav="overview" class="' + (active === 'overview' ? 'active' : '') + '"><span class="ico">▦</span>Members</button>' +
    '<button data-nav="import" class="' + (active === 'import' ? 'active' : '') + '"><span class="ico">⇅</span>Legacy import</button>';
  $('#app').innerHTML = '<div class="app"><aside class="sidebar"><div class="brand"><span class="mark">TC</span>TRANSFORMATION CLUB</div><div class="coachbox"><div class="avatar">' + esc(initials(currentMember.full_name)) + '</div><div><strong>' + esc(currentMember.full_name) + '</strong><small>trainer workspace</small></div></div><div class="caption">TRAINER WORKSPACE</div><nav class="nav">' + staffNav + '</nav><div class="sidefoot"><b>Cloud-synced member records</b><p>Clients do not sign in to this workspace.</p></div></aside><main class="main"><header class="top"><div class="crumb">TRANSFORMATION CLUB <span style="margin:0 7px">/</span><b>' + esc(title) + '</b></div><div class="topright"><span class="status syncStatus"></span><button id="signOut" class="secondary">Log out</button><div class="avatar">' + esc(initials(currentMember.full_name)) + '</div></div></header><section class="content">' + body + '</section></main></div>';
  $$('#app [data-nav]').forEach((button) => button.onclick = () => {
    page = button.dataset.nav;
    render();
  });
  $('#signOut').onclick = async () => { await db.auth.signOut(); location.reload(); };
  setStatus();
}

function render() {
  if (page === 'import') return renderImport();
  if (page === 'overview') return renderOverview();
  return renderDetail();
}

function renderOverview() {
  const clients = members.filter((member) => member.role === 'member');
  const active = clients.filter((member) => member.is_active).length;
  const paymentsDue = clients.filter((member) => member.payment_status !== 'paid').length;
  const rows = clients.map((member) => '<tr><td><div class="membercell"><div class="avatar">' + esc(initials(member.full_name)) + '</div><button class="memberlink" data-open="' + esc(member.id) + '">' + esc(member.full_name) + '</button></div></td><td>' + esc(member.member_code || '—') + '</td><td>' + esc(member.phone || member.email || '—') + '</td><td>' + esc(member.membership_plan || '—') + '</td><td><span class="badge ' + (member.is_active ? '' : 'inactive') + '">' + (member.is_active ? 'active' : 'inactive') + '</span></td><td><button class="secondary" data-open="' + esc(member.id) + '">Open</button></td></tr>').join('');
  shell('Members', '<div class="head"><div><div class="eyebrow">TRAINER-LED MEMBER MANAGEMENT</div><h1>Gym overview</h1><p>Add and manage client records here. Clients do not need a login.</p></div><div class="actions"><button class="primary" id="addMember">＋ Register member</button></div></div><div class="cards"><article class="card stat"><div class="statlabel">Total members <span class="statico">♧</span></div><div class="statnum">' + clients.length + '</div><div class="statfoot">Trainer-managed records</div></article><article class="card stat"><div class="statlabel">Active memberships <span class="statico">✓</span></div><div class="statnum">' + active + '</div><div class="statfoot">Current clients</div></article><article class="card stat"><div class="statlabel">Payments to review <span class="statico">◷</span></div><div class="statnum">' + paymentsDue + '</div><div class="statfoot">Pending or overdue</div></article><article class="card stat"><div class="statlabel">Cloud status <span class="statico">☁</span></div><div class="statnum">Live</div><div class="statfoot">Realtime enabled</div></article></div><article class="card panel"><div class="ph"><h2>Member directory</h2><span class="hint">Only trainers can access these records.</span></div><div class="tablewrap"><table class="table"><thead><tr><th>MEMBER</th><th>MEMBER ID</th><th>CONTACT</th><th>PLAN</th><th>STATUS</th><th></th></tr></thead><tbody>' + (rows || '<tr><td colspan="6" class="empty">No members yet. Select “Register member” to add the first client.</td></tr>') + '</tbody></table></div></article>', 'overview');
  $$('#app [data-open]').forEach((button) => button.onclick = async () => {
    selectedMemberId = button.dataset.open;
    page = 'detail'; detailTab = 'health'; reportRangeIndex = -1; compareRangeIndex = -1;
    await loadMemberData(selectedMemberId); subscribe(); render();
  });
  if ($('#addMember')) $('#addMember').onclick = () => memberForm();
}

function tabButton(id, label) {
  return '<button data-tab="' + id + '" class="' + (detailTab === id ? 'active' : '') + '">' + label + '</button>';
}
function renderDetail() {
  const member = selectedMember();
  if (!member) return renderOverview();
  const membership = isStaff() ? ' · ' + esc(member.membership_plan) + ' · <span class="badge ' + (member.is_active ? '' : 'inactive') + '">' + (member.is_active ? 'active' : 'inactive') + '</span>' : '';
  const tabs = tabButton('health', 'Health reports') + tabButton('attendance', 'Attendance') + tabButton('measurements', 'Measurements') + tabButton('workouts', 'Workouts') + tabButton('diet', 'Diet plan') + tabButton('weekly', 'Weekly report') + tabButton('monthly', 'Monthly reports') + tabButton('profile', isStaff() ? 'Member profile' : 'My profile');
  shell(isStaff() ? member.full_name : 'My dashboard', '<div class="head"><div><div class="eyebrow">' + (isStaff() ? 'INDIVIDUAL MEMBER RECORD' : 'MY MEMBER DASHBOARD') + '</div><h1>' + esc(member.full_name) + '</h1><p>' + esc(member.member_code || 'Member') + membership + '</p></div><div class="actions">' + (isStaff() ? '<button id="backMembers" class="secondary">← Members</button>' : '') + '</div></div><div class="tabs">' + tabs + '</div>' + detailBody(member), 'detail');
  $$('#app [data-tab]').forEach((button) => button.onclick = () => { detailTab = button.dataset.tab; render(); });
  if ($('#backMembers')) $('#backMembers').onclick = () => { page = 'overview'; render(); };
  bindDetail(member);
}

function detailBody(member) {
  if (detailTab === 'health') return healthBody(member);
  if (detailTab === 'attendance') return attendanceBody();
  if (detailTab === 'measurements') return measurementsBody();
  if (detailTab === 'workouts') return workoutBody(member);
  if (detailTab === 'diet') return dietBody(member);
  if (detailTab === 'weekly') return weeklyBody(member);
  if (detailTab === 'monthly') return monthlyBody(member);
  return profileBody(member);
}
function attendanceBody() {
  const rows = memberData.attendance.map((entry) => '<div class="item-row"><div><b>' + esc(entry.attendance_date) + '</b><p class="hint">' + esc(entry.status[0].toUpperCase() + entry.status.slice(1)) + '</p></div><button class="secondary" data-attendance="' + esc(entry.id) + '">Edit</button></div>').join('');
  return '<div class="head"><div><div class="eyebrow">DAILY ATTENDANCE</div><h1>Attendance</h1><p>Mark each member present, absent or late for a date.</p></div><button class="primary" id="newAttendance">＋ Mark attendance</button></div><article class="card panel"><div class="ph"><h2>Attendance history</h2></div>' + (rows || '<div class="empty">No attendance recorded yet.</div>') + '</article>';
}
function measurementsBody() {
  const rows = memberData.measurements.map((entry) => {
    const values = MEASUREMENTS.filter((name) => entry.measurements?.[name] != null && entry.measurements[name] !== '').map((name) => '<span class="tag">' + esc(name) + ': ' + esc(entry.measurements[name]) + ' in</span>').join('');
    return '<div class="item-row"><div><b>' + esc(entry.measured_on) + '</b>' + (entry.weight_kg != null ? '<p class="hint">Weight: ' + esc(entry.weight_kg) + ' kg</p>' : '') + '<div class="tagrow">' + (values || '<span class="hint">No measurements entered</span>') + '</div></div><button class="secondary" data-measurement="' + esc(entry.id) + '">Edit</button></div>';
  }).join('');
  return '<div class="head"><div><div class="eyebrow">BODY MEASUREMENTS</div><h1>Measurements</h1><p>Track body measurements in inches and weight in kilograms.</p></div><button class="primary" id="newMeasurement">＋ Add measurements</button></div><article class="card panel"><div class="ph"><h2>Measurement history</h2></div>' + (rows || '<div class="empty">No measurements recorded yet.</div>') + '</article>';
}
function healthBody(member) {
  const current = memberData.health.filter((entry) => entry.report_date === today());
  const cards = SESSIONS.map((session) => {
    const record = current.find((entry) => entry.session === session);
    return '<article class="session-card"><h3>' + session + '</h3>' + (record ? '<div class="hint">' + esc(record.notes || 'Saved health report') + '</div><div class="tagrow" style="margin-top:8px">' + Object.entries(record.metrics || {}).map(([key, value]) => '<span class="tag">' + esc(key) + ': ' + esc(value) + '</span>').join('') + '</div><button class="secondary" style="margin-top:10px" data-health="' + esc(record.id) + '">Edit</button>' : '<div class="hint">No Data</div><button class="secondary" style="margin-top:10px" data-new-health="' + session + '">Add report</button>') + '</article>';
  }).join('');
  const history = memberData.health.slice(0, 12).map((entry) => '<div class="item-row"><div><b>' + esc(entry.report_date) + ' · ' + esc(entry.session) + '</b><p class="hint">' + esc(entry.notes || 'No notes') + '</p></div><button class="secondary" data-health="' + esc(entry.id) + '">Edit</button></div>').join('');
  return '<div class="head"><div><div class="eyebrow">THREE DAILY SESSIONS</div><h1>Health reports</h1><p>Morning, afternoon, and evening records save automatically to the cloud.</p></div><button class="primary" id="newHealth">＋ Add health report</button></div><div class="session-grid">' + cards + '</div><article class="card panel" style="margin-top:14px"><div class="ph"><h2>Recent health records</h2><span class="hint">All historical reports remain available.</span></div>' + (history || '<div class="empty">No health reports yet.</div>') + '</article>';
}
function workoutBody(member) {
  const rows = memberData.workouts.map((workout) => '<div class="item-row"><div><b>' + esc(workout.workout_date) + ' · ' + esc(workout.session) + ' · ' + esc(workout.title) + '</b><p class="hint">' + esc((workout.muscle_group_names || []).join(', ') || 'No muscle groups') + (workout.notes ? ' · ' + esc(workout.notes) : '') + '</p></div><button class="secondary" data-workout="' + esc(workout.id) + '">Edit</button></div>').join('');
  return '<div class="head"><div><div class="eyebrow">WORKOUT HISTORY</div><h1>Workout records</h1><p>Multi-select muscle groups are stored with the member, date, and session.</p></div><button class="primary" id="newWorkout">＋ Log workout</button></div><article class="card panel"><div class="ph"><h2>Saved workouts</h2><span class="hint">Edits synchronize across devices.</span></div>' + (rows || '<div class="empty">No workouts logged.</div>') + '</article>';
}
function dietBody(member) {
  const dayEntries = memberData.diet.filter((entry) => entry.diet_date === today());
  const meals = MEALS.map((meal) => '<article class="card panel"><div class="ph"><h2>' + meal[0].toUpperCase() + meal.slice(1) + '</h2><button class="secondary" data-diet-meal="' + meal + '">＋ Add</button></div>' + dayEntries.filter((entry) => entry.meal === meal).map(dietRow).join('') + (dayEntries.some((entry) => entry.meal === meal) ? '' : '<div class="hint">No Data</div>') + '</article>').join('');
  const water = memberData.water.find((entry) => entry.intake_date === today());
  const history = memberData.water.slice(0, 8).map((entry) => '<div class="item-row"><b>' + esc(entry.intake_date) + '</b><span>' + (Number(entry.amount_ml) / 1000).toFixed(2) + ' L</span></div>').join('');
  return '<div class="head"><div><div class="eyebrow">DAILY NUTRITION</div><h1>Diet plan</h1><p>Food and water entries are date-based and available on every device.</p></div></div><div class="grid equal">' + meals + '</div><div class="grid" style="margin-top:14px"><article class="card panel"><div class="ph"><h2>Water intake</h2><span class="hint">' + (water ? (Number(water.amount_ml) / 1000).toFixed(2) + ' L saved' : 'No Data') + '</span></div><form id="waterForm" class="inline"><div class="field"><label>Millilitres today</label><input name="amount" type="number" min="0" max="50000" required value="' + esc(water?.amount_ml || '') + '" placeholder="e.g. 2500"></div><button class="primary">Save water intake</button></form></article><article class="card panel"><div class="ph"><h2>Water history</h2></div>' + (history || '<div class="hint">No Data</div>') + '</article></div>';
}
function dietRow(entry) {
  return '<div class="item-row"><div><b>' + esc(entry.food_name) + '</b><p class="hint">' + esc(entry.quantity || 'Quantity not specified') + (entry.calories != null ? ' · ' + esc(entry.calories) + ' kcal' : '') + '</p></div><div class="actions"><button class="secondary" data-diet="' + esc(entry.id) + '">Edit</button><button class="danger" data-delete-diet="' + esc(entry.id) + '">Delete</button></div></div>';
}
function weeklyBody(member) {
  const ranges = weeklyRanges(member.joining_date, today());
  if (!ranges.length) return '<article class="card panel"><div class="empty">No reporting period is available yet.</div></article>';
  if (reportRangeIndex < 0 || reportRangeIndex >= ranges.length) reportRangeIndex = ranges.length - 1;
  const range = ranges[reportRangeIndex];
  const summary = weeklySummary(range, memberData);
  const sessions = summary.health.length ? summary.health.map((entry) => '<li><b>' + esc(entry.report_date) + ' · ' + esc(entry.session) + ':</b> ' + esc(entry.notes || 'Recorded') + '</li>').join('') : '<li>No Data</li>';
  const workout = summary.workouts.length ? summary.workouts.map((item) => '<li>' + esc(item.workout_date) + ' · ' + esc(item.title) + ' · ' + esc((item.muscle_group_names || []).join(', ') || 'No muscle groups') + '</li>').join('') : '<li>No Data</li>';
  const diet = summary.diet.length ? summary.diet.map((item) => '<li>' + esc(item.diet_date) + ' · ' + esc(item.meal) + ': ' + esc(item.food_name) + '</li>').join('') : '<li>No Data</li>';
  const water = summary.water.length ? summary.water.map((item) => '<li>' + esc(item.intake_date) + ': ' + (Number(item.amount_ml) / 1000).toFixed(2) + ' L</li>').join('') : '<li>No Data</li>';
  const attendance = summary.attendance.length ? summary.attendance.map((item) => '<li>' + esc(item.attendance_date) + ': ' + esc(item.status) + '</li>').join('') : '<li>No Data</li>';
  const measurements = summary.measurements.length ? summary.measurements.map((item) => '<li>' + esc(item.measured_on) + ': ' + esc(MEASUREMENTS.filter((name) => item.measurements?.[name] != null).map((name) => name + ' ' + item.measurements[name] + ' in').join(', ') || 'No body measurements') + (item.weight_kg != null ? ' · ' + esc(item.weight_kg) + ' kg' : '') + '</li>').join('') : '<li>No Data</li>';
  const options = ranges.map((item, index) => '<option value="' + index + '" ' + (index === reportRangeIndex ? 'selected' : '') + '>Week ' + (index + 1) + ' · ' + esc(item.start) + ' – ' + esc(item.end) + '</option>').join('');
  return '<article class="card panel"><div class="ph"><h2>Weekly report</h2><button class="secondary no-print" id="printWeekly">Print / PDF</button></div><div class="field" style="max-width:400px"><label>Reporting period</label><select id="weekRange">' + options + '</select></div><div class="notice"><b>' + esc(range.start) + ' – ' + esc(range.end) + '</b><br>Week 1 begins on the joining date. Each week covers seven days.</div><div class="grid equal" style="margin-top:14px"><section class="report-section"><h3>Attendance</h3><ul>' + attendance + '</ul><h3>Health sessions</h3><ul>' + sessions + '</ul><h3>Workouts and muscle groups</h3><ul>' + workout + '</ul></section><section class="report-section"><h3>Measurements</h3><ul>' + measurements + '</ul><h3>Diet plan</h3><ul>' + diet + '</ul><h3>Water intake</h3><ul>' + water + '</ul></section></div>' + weeklyComparison(ranges) + '</article>';
}
function weeklyComparison(ranges) {
  if (ranges.length < 2) return '<section class="week-compare"><h2>Weekly comparison</h2><p class="hint">Comparison becomes available when the member’s second week begins.</p></section>';
  if (compareRangeIndex < 0 || compareRangeIndex >= ranges.length || compareRangeIndex === reportRangeIndex) compareRangeIndex = reportRangeIndex > 0 ? reportRangeIndex - 1 : 1;
  const selected = weekComparisonMetrics(weeklySummary(ranges[reportRangeIndex], memberData), MEASUREMENTS);
  const compared = weekComparisonMetrics(weeklySummary(ranges[compareRangeIndex], memberData), MEASUREMENTS);
  const choices = ranges.map((range, index) => index === reportRangeIndex ? '' : '<option value="' + index + '" ' + (index === compareRangeIndex ? 'selected' : '') + '>Week ' + (index + 1) + ' · ' + esc(range.start) + ' – ' + esc(range.end) + '</option>').join('');
  const group = (label, unit, a, b) => {
    const max = Math.max(a ?? 0, b ?? 0, 1);
    const bar = (value, kind, week) => '<div class="compare-bar-line"><span>Week ' + week + '</span><div class="compare-track"><div class="compare-fill ' + kind + '" style="width:' + (value === null ? 0 : Math.max(0, value) / max * 100) + '%"></div></div><strong>' + (value === null ? 'No data' : esc(value) + (unit ? ' ' + unit : '')) + '</strong></div>';
    return '<div class="compare-metric"><h3>' + esc(label) + '</h3>' + bar(a, 'current', reportRangeIndex + 1) + bar(b, 'previous', compareRangeIndex + 1) + '</div>';
  };
  const measures = MEASUREMENTS.filter((name) => selected.measurements[name] !== null || compared.measurements[name] !== null).map((name) => group(name, 'in', selected.measurements[name], compared.measurements[name])).join('');
  const weight = selected.weight !== null || compared.weight !== null ? group('Weight', 'kg', selected.weight, compared.weight) : '';
  return '<section class="week-compare"><div class="ph"><h2>Weekly comparison</h2></div><div class="field no-print compare-select"><label for="compareWeek">Compare Week ' + (reportRangeIndex + 1) + ' with</label><select id="compareWeek">' + choices + '</select></div><p class="hint">Week ' + (reportRangeIndex + 1) + ' (' + esc(ranges[reportRangeIndex].start) + ' – ' + esc(ranges[reportRangeIndex].end) + ') compared with Week ' + (compareRangeIndex + 1) + ' (' + esc(ranges[compareRangeIndex].start) + ' – ' + esc(ranges[compareRangeIndex].end) + '). Attendance includes present and late days. Measurements show the latest value recorded in each week.</p><div class="compare-grid">' + group('Attendance', 'days', selected.attendance, compared.attendance) + group('Completed workouts', '', selected.workouts, compared.workouts) + weight + measures + '</div>' + (!weight && !measures ? '<p class="hint">Add measurements or weight to see those comparisons.</p>' : '') + '</section>';
}
function monthlyBody(member) {
  const range = monthBounds(reportMonth);
  const health = memberData.health.filter((item) => item.report_date >= range.start && item.report_date <= range.end);
  const workouts = memberData.workouts.filter((item) => item.workout_date >= range.start && item.workout_date <= range.end);
  const diet = memberData.diet.filter((item) => item.diet_date >= range.start && item.diet_date <= range.end);
  const water = memberData.water.filter((item) => item.intake_date >= range.start && item.intake_date <= range.end);
  const comments = memberData.comments.filter((item) => item.report_month === range.start);
  const line = (items, make) => items.length ? '<ul>' + items.map(make).join('') + '</ul>' : '<p class="hint">No Data</p>';
  const commentHtml = comments.length ? comments.map((item) => '<div class="item-row"><div><b>' + esc(item.author_name || 'Trainer') + '</b><p>' + esc(item.comment_text) + '</p><span class="hint">' + esc(item.created_at.slice(0, 10)) + '</span></div>' + (isStaff() ? '<button class="secondary" data-comment="' + esc(item.id) + '">Edit</button>' : '') + '</div>').join('') : '<p class="hint">No trainer comments yet.</p>';
  return '<article class="card panel"><div class="ph"><h2>Monthly fitness report</h2><div class="actions"><button class="secondary no-print" id="printMonthly">Generate PDF / Print</button>' + (isStaff() ? '<button class="primary no-print" id="newComment">＋ Trainer comment</button>' : '') + '</div></div><div class="field no-print" style="max-width:260px"><label>Reporting month</label><input id="reportMonth" type="month" value="' + esc(reportMonth) + '"></div><div id="printableMonthly"><div class="notice"><b>' + esc(member.full_name) + '</b><br>' + esc(new Date(reportMonth + '-01T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })) + '</div><section class="report-section"><h3>Health sessions</h3>' + line(health, (item) => '<li>' + esc(item.report_date) + ' · ' + esc(item.session) + ': ' + esc(item.notes || 'Recorded') + '</li>') + '</section><section class="report-section"><h3>Workout sessions and muscle groups</h3>' + line(workouts, (item) => '<li>' + esc(item.workout_date) + ' · ' + esc(item.session) + ' · ' + esc(item.title) + ': ' + esc((item.muscle_group_names || []).join(', ') || 'No muscle groups') + '</li>') + '</section><section class="report-section"><h3>Diet plan and water</h3>' + line(diet, (item) => '<li>' + esc(item.diet_date) + ' · ' + esc(item.meal) + ': ' + esc(item.food_name) + '</li>') + line(water, (item) => '<li>' + esc(item.intake_date) + ': ' + (Number(item.amount_ml) / 1000).toFixed(2) + ' L</li>') + '</section><section class="report-section"><h3>Trainer/admin comments</h3>' + commentHtml + '</section></div></article>';
}
function profileBody(member) {
  const controls = '<div class="actions"><button class="primary" id="editMember">Edit member</button><button class="' + (member.is_active ? 'danger' : 'primary') + '" id="toggleMember">' + (member.is_active ? 'Deactivate membership' : 'Reactivate membership') + '</button><button class="danger" id="deleteMember">Delete member</button></div>';
  const membershipDetails = '<p class="hint">Joined ' + esc(member.joining_date) + ' · Membership ' + esc(member.membership_start || '—') + ' to ' + esc(member.membership_expiry || '—') + '</p>';
  return '<article class="card panel"><div class="ph"><h2>Member profile</h2>' + controls + '</div><div class="notice"><b>' + esc(member.full_name) + '</b><br>' + esc(member.email || '') + (member.phone ? ' · ' + esc(member.phone) : '') + membershipDetails + '</div></article>';
}

function bindDetail(member) {
  if ($('#newAttendance')) $('#newAttendance').onclick = () => attendanceForm();
  $$('#app [data-attendance]').forEach((button) => button.onclick = () => attendanceForm(memberData.attendance.find((item) => item.id === button.dataset.attendance)));
  if ($('#newMeasurement')) $('#newMeasurement').onclick = () => measurementForm();
  $$('#app [data-measurement]').forEach((button) => button.onclick = () => measurementForm(memberData.measurements.find((item) => item.id === button.dataset.measurement)));
  if ($('#newHealth')) $('#newHealth').onclick = () => healthForm();
  $$('#app [data-new-health]').forEach((button) => button.onclick = () => healthForm(null, button.dataset.newHealth));
  $$('#app [data-health]').forEach((button) => button.onclick = () => healthForm(memberData.health.find((item) => item.id === button.dataset.health)));
  if ($('#newWorkout')) $('#newWorkout').onclick = () => workoutForm();
  $$('#app [data-workout]').forEach((button) => button.onclick = () => workoutForm(memberData.workouts.find((item) => item.id === button.dataset.workout)));
  $$('#app [data-diet-meal]').forEach((button) => button.onclick = () => dietForm(null, button.dataset.dietMeal));
  $$('#app [data-diet]').forEach((button) => button.onclick = () => dietForm(memberData.diet.find((item) => item.id === button.dataset.diet)));
  $$('#app [data-delete-diet]').forEach((button) => button.onclick = async () => {
    if (confirm('Delete this diet entry?')) await persist({ mode: 'delete', table: 'diet_entries', id: button.dataset.deleteDiet });
  });
  if ($('#waterForm')) $('#waterForm').onsubmit = async (event) => {
    event.preventDefault();
    const existing = memberData.water.find((item) => item.intake_date === today());
    const amount = Number(event.currentTarget.amount.value);
    if (!Number.isFinite(amount) || amount < 0) return toast('Enter a valid water amount.');
    const id = uuid();
    await persist(existing ? { mode: 'update', table: 'water_intake', id: existing.id, expected: existing.updated_at, data: { amount_ml: amount } } : { mode: 'insert', table: 'water_intake', id, data: { id, member_id: member.id, intake_date: today(), amount_ml: amount } });
  };
  if ($('#weekRange')) $('#weekRange').onchange = (event) => { reportRangeIndex = Number(event.target.value); render(); };
  if ($('#compareWeek')) $('#compareWeek').onchange = (event) => { compareRangeIndex = Number(event.target.value); render(); };
  if ($('#printWeekly')) $('#printWeekly').onclick = () => window.print();
  if ($('#reportMonth')) $('#reportMonth').onchange = (event) => { reportMonth = event.target.value; render(); };
  if ($('#printMonthly')) $('#printMonthly').onclick = () => window.print();
  if ($('#newComment')) $('#newComment').onclick = () => commentForm();
  $$('#app [data-comment]').forEach((button) => button.onclick = () => commentForm(memberData.comments.find((item) => item.id === button.dataset.comment)));
  if ($('#editMember')) $('#editMember').onclick = () => memberForm(member);
  if ($('#toggleMember')) $('#toggleMember').onclick = () => toggleMember(member);
  if ($('#deleteMember')) $('#deleteMember').onclick = () => deleteMemberForm(member);
}

function modal(title, description, body, submitText) {
  $('#modalHost').innerHTML = '<div class="modalbg" id="modalBg"><form class="modal" id="modalForm"><div class="modalhead"><div><h2>' + esc(title) + '</h2><p>' + esc(description) + '</p></div><button type="button" class="close" id="modalClose">×</button></div>' + body + '<div class="modalfoot"><button type="button" class="secondary" id="modalCancel">Cancel</button><button class="primary">' + esc(submitText || 'Save') + '</button></div></form></div>';
  const close = () => { $('#modalHost').innerHTML = ''; };
  $('#modalClose').onclick = close; $('#modalCancel').onclick = close;
  $('#modalBg').onclick = (event) => { if (event.target.id === 'modalBg') close(); };
  return $('#modalForm');
}
function attendanceForm(record) {
  const form = modal(record ? 'Edit attendance' : 'Mark attendance', 'One attendance status is kept per member per day.', '<div class="formgrid"><div class="field"><label>Date</label><input name="date" type="date" required value="' + esc(record?.attendance_date || today()) + '"></div><div class="field"><label>Status</label><select name="status">' + ['present', 'absent', 'late'].map((status) => '<option value="' + status + '" ' + ((record?.status || 'present') === status ? 'selected' : '') + '>' + status[0].toUpperCase() + status.slice(1) + '</option>').join('') + '</select></div></div>', 'Save attendance');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const date = form.elements.namedItem('date').value;
    const existing = memberData.attendance.find((item) => item.attendance_date === date);
    if (record && existing && existing.id !== record.id) return toast('Attendance already exists for that date. Edit that entry instead.');
    const target = record || existing;
    const id = target?.id || uuid();
    const payload = { member_id: selectedMember().id, attendance_date: date, status: form.elements.namedItem('status').value };
    try {
      await persist(target ? { mode: 'update', table: 'member_attendance', id, expected: target.updated_at, data: payload } : { mode: 'insert', table: 'member_attendance', id, data: { id, ...payload } });
      $('#modalHost').innerHTML = '';
    } catch { /* The error was displayed; leave the form open. */ }
  };
}
function measurementForm(record) {
  const inputs = MEASUREMENTS.map((name) => '<div class="field"><label>' + name + ' (in)</label><input name="measure_' + name + '" type="number" min="0" step="0.01" value="' + esc(record?.measurements?.[name] ?? '') + '"></div>').join('');
  const form = modal(record ? 'Edit measurements' : 'Add measurements', 'Enter the measurements you have in inches. Weight is optional and recorded in kilograms.', '<div class="formgrid"><div class="field"><label>Date</label><input name="date" type="date" required value="' + esc(record?.measured_on || today()) + '"></div><div class="field"><label>Weight (kg)</label><input name="weight" type="number" min="0" step="0.01" value="' + esc(record?.weight_kg ?? '') + '"></div>' + inputs + '</div>', 'Save measurements');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const measurements = { ...(record?.measurements || {}) };
    for (const name of MEASUREMENTS) {
      const value = form.elements.namedItem('measure_' + name).value;
      if (value === '') delete measurements[name]; else measurements[name] = Number(value);
    }
    const weight = form.elements.namedItem('weight').value;
    if (!Object.keys(measurements).length && weight === '') return toast('Enter at least one measurement or weight.');
    const id = record?.id || uuid();
    const payload = { member_id: selectedMember().id, measured_on: form.elements.namedItem('date').value, weight_kg: weight === '' ? null : Number(weight), measurements };
    try {
      await persist(record ? { mode: 'update', table: 'body_measurements', id, data: payload } : { mode: 'insert', table: 'body_measurements', id, data: { id, ...payload } });
      $('#modalHost').innerHTML = '';
    } catch { /* The error was displayed; leave the form open. */ }
  };
}
function healthForm(record, defaultSession) {
  const data = record || {};
  const form = modal(record ? 'Edit health report' : 'Add health report', 'Each session has one record per day.', '<div class="formgrid"><div class="field"><label>Date</label><input name="date" type="date" required value="' + esc(data.report_date || today()) + '"></div><div class="field"><label>Session</label><select name="session">' + SESSIONS.map((session) => '<option value="' + session + '" ' + ((data.session || defaultSession || 'morning') === session ? 'selected' : '') + '>' + session[0].toUpperCase() + session.slice(1) + '</option>').join('') + '</select></div><div class="field"><label>Energy / mood</label><input name="energy" value="' + esc(data.metrics?.energy || '') + '" placeholder="e.g. Good, 8/10"></div><div class="field"><label>Weight (kg)</label><input name="weight" type="number" min="0" step="0.1" value="' + esc(data.metrics?.weight_kg || '') + '"></div><div class="field wide"><label>Health notes</label><textarea name="notes" placeholder="Sleep, soreness, symptoms, or trainer notes">' + esc(data.notes || '') + '</textarea></div></div>', record ? 'Save changes' : 'Save report');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const member = selectedMember();
    const fields = event.currentTarget;
    const metrics = {};
    if (fields.energy.value.trim()) metrics.energy = fields.energy.value.trim();
    if (fields.weight.value !== '') metrics.weight_kg = Number(fields.weight.value);
    const payload = { member_id: member.id, report_date: fields.date.value, session: fields.session.value, metrics, notes: fields.notes.value.trim(), recorded_at: new Date().toISOString() };
    const existing = memberData.health.find((item) => item.member_id === member.id && item.report_date === payload.report_date && item.session === payload.session);
    const change = record || existing ? { mode: 'update', table: 'health_reports', id: (record || existing).id, expected: (record || existing).updated_at, data: payload } : { mode: 'insert', table: 'health_reports', id: uuid(), data: { id: uuid(), ...payload } };
    await persist(change); $('#modalHost').innerHTML = '';
  };
}
function workoutForm(record) {
  const exercise = record?.exercises?.[0] || {};
  const selected = new Set(record?.muscle_group_names || []);
  const checks = MUSCLES.map((muscle) => '<label><input type="checkbox" name="muscles" value="' + muscle + '" ' + (selected.has(muscle) ? 'checked' : '') + '> ' + muscle + '</label>').join('');
  const form = modal(record ? 'Edit workout' : 'Log workout', 'Select every trained muscle group; selections are stored permanently.', '<div class="formgrid"><div class="field"><label>Date</label><input name="date" type="date" required value="' + esc(record?.workout_date || today()) + '"></div><div class="field"><label>Session</label><select name="session">' + SESSIONS.map((session) => '<option value="' + session + '" ' + ((record?.session || 'morning') === session ? 'selected' : '') + '>' + session[0].toUpperCase() + session.slice(1) + '</option>').join('') + '</select></div><div class="field"><label>Workout title</label><input name="title" required value="' + esc(record?.title || '') + '" placeholder="e.g. Upper body"></div><div class="field"><label>Exercise</label><input name="exercise" value="' + esc(exercise.exercise_name || '') + '" placeholder="e.g. Bench press"></div><div class="field"><label>Sets</label><input name="sets" type="number" min="1" value="' + esc(exercise.sets || '') + '"></div><div class="field"><label>Reps</label><input name="reps" type="number" min="1" value="' + esc(exercise.reps || '') + '"></div><div class="field wide"><label>Muscle groups</label><div class="checkgrid">' + checks + '</div></div><div class="field wide"><label>Notes</label><textarea name="notes">' + esc(record?.notes || '') + '</textarea></div></div>', record ? 'Save changes' : 'Save workout');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const fields = event.currentTarget;
    const groups = $$('input[name="muscles"]:checked', fields).map((input) => input.value);
    if (!groups.length) return toast('Select at least one muscle group.');
    const member = selectedMember();
    const exerciseData = fields.exercise.value.trim() ? [{ exercise_name: fields.exercise.value.trim(), sets: fields.sets.value ? Number(fields.sets.value) : null, reps: fields.reps.value ? Number(fields.reps.value) : null }] : [];
    const payload = { member_id: member.id, workout_date: fields.date.value, session: fields.session.value, title: fields.title.value.trim(), notes: fields.notes.value.trim(), exercises: exerciseData, muscle_group_names: groups, completed: true };
    const change = workoutChange(record, payload, record ? null : uuid());
    await persist(change); $('#modalHost').innerHTML = '';
  };
}
function dietForm(record, defaultMeal) {
  const form = modal(record ? 'Edit diet entry' : 'Add diet entry', 'Diet entries are saved by day and meal.', '<div class="formgrid"><div class="field"><label>Date</label><input name="date" type="date" required value="' + esc(record?.diet_date || today()) + '"></div><div class="field"><label>Meal</label><select name="meal">' + MEALS.map((meal) => '<option value="' + meal + '" ' + ((record?.meal || defaultMeal || 'breakfast') === meal ? 'selected' : '') + '>' + meal[0].toUpperCase() + meal.slice(1) + '</option>').join('') + '</select></div><div class="field"><label>Food name</label><input name="food" required value="' + esc(record?.food_name || '') + '"></div><div class="field"><label>Quantity</label><input name="quantity" value="' + esc(record?.quantity || '') + '" placeholder="e.g. 2 eggs"></div><div class="field"><label>Calories (optional)</label><input name="calories" type="number" min="0" step="0.1" value="' + esc(record?.calories ?? '') + '"></div></div>', record ? 'Save changes' : 'Save food');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const fields = event.currentTarget;
    const payload = { member_id: selectedMember().id, diet_date: fields.date.value, meal: fields.meal.value, food_name: fields.food.value.trim(), quantity: fields.quantity.value.trim(), calories: fields.calories.value === '' ? null : Number(fields.calories.value) };
    const change = record ? { mode: 'update', table: 'diet_entries', id: record.id, expected: record.updated_at, data: payload } : { mode: 'insert', table: 'diet_entries', id: uuid(), data: { id: uuid(), ...payload } };
    await persist(change); $('#modalHost').innerHTML = '';
  };
}
function commentForm(record) {
  const monthStart = reportMonth + '-01';
  const form = modal(record ? 'Edit monthly comment' : 'Add trainer comment', 'Official feedback appears in this member’s monthly PDF.', '<div class="field"><label>Comment</label><textarea name="comment" required>' + esc(record?.comment_text || '') + '</textarea></div>', record ? 'Save changes' : 'Save comment');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const payload = { member_id: selectedMember().id, report_month: record?.report_month || monthStart, comment_text: event.currentTarget.comment.value.trim() };
    const change = record ? { mode: 'update', table: 'monthly_report_comments', id: record.id, expected: record.updated_at, data: payload } : { mode: 'insert', table: 'monthly_report_comments', id: uuid(), data: { id: uuid(), ...payload } };
    await persist(change); $('#modalHost').innerHTML = '';
  };
}
function branchOptions(selected) {
  return '<option value="">No branch</option>' + branches.map((branch) => '<option value="' + esc(branch.id) + '" ' + (selected === branch.id ? 'selected' : '') + '>' + esc(branch.name) + '</option>').join('');
}
function memberForm(member) {
  const edit = Boolean(member);
  const form = modal(edit ? 'Edit member' : 'Register member', edit ? 'Update this client’s contact and membership information.' : 'Create a client record. This does not create a client login.', '<div class="formgrid"><div class="field"><label>Full name</label><input name="name" required value="' + esc(member?.full_name || '') + '"></div><div class="field"><label>Email (optional)</label><input name="email" type="email" value="' + esc(member?.email || '') + '"></div><div class="field"><label>Phone</label><input name="phone" value="' + esc(member?.phone || '') + '"></div><div class="field"><label>Joining date</label><input name="joiningDate" type="date" required value="' + esc(member?.joining_date || today()) + '"></div><div class="field"><label>Membership start</label><input name="membershipStart" type="date" value="' + esc(member?.membership_start || '') + '"></div><div class="field"><label>Membership expiry</label><input name="membershipExpiry" type="date" value="' + esc(member?.membership_expiry || '') + '"></div><div class="field"><label>Plan</label><input name="membershipPlan" value="' + esc(member?.membership_plan || 'Monthly') + '"></div><div class="field"><label>Payment</label><select name="paymentStatus">' + ['paid', 'pending', 'overdue'].map((status) => '<option ' + ((member?.payment_status || 'pending') === status ? 'selected' : '') + '>' + status + '</option>').join('') + '</select></div><div class="field"><label>Branch</label><select name="branchId">' + branchOptions(member?.branch_id) + '</select></div><div class="field wide"><label>Trainer notes</label><textarea name="notes">' + esc(member?.profile_notes || '') + '</textarea></div></div>', edit ? 'Save changes' : 'Save member');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const fields = event.currentTarget;
    const values = { fullName: fields.elements.namedItem('name').value.trim(), email: fields.email.value.trim() || null, phone: fields.phone.value.trim(), joiningDate: fields.joiningDate.value, membershipStart: fields.membershipStart.value || null, membershipExpiry: fields.membershipExpiry.value || null, membershipPlan: fields.membershipPlan.value.trim(), paymentStatus: fields.paymentStatus.value, branchId: fields.branchId.value || null, profileNotes: fields.notes.value.trim() };
    if (edit) {
      const { error } = await db.from('members').update({ full_name: values.fullName, email: values.email, phone: values.phone, joining_date: values.joiningDate, membership_start: values.membershipStart, membership_expiry: values.membershipExpiry, membership_plan: values.membershipPlan, payment_status: values.paymentStatus, branch_id: values.branchId, profile_notes: values.profileNotes }).eq('id', member.id);
      if (error) return toast(error.message);
      await refreshCurrent(); $('#modalHost').innerHTML = ''; toast('Member updated.');
    } else {
      const { error } = await db.from('members').insert({ full_name: values.fullName, email: values.email, phone: values.phone, joining_date: values.joiningDate, membership_start: values.membershipStart, membership_expiry: values.membershipExpiry, membership_plan: values.membershipPlan || 'Monthly', payment_status: values.paymentStatus, branch_id: values.branchId, profile_notes: values.profileNotes, role: 'member', is_active: true });
      if (error) return toast(error.message);
      await loadMembers(); $('#modalHost').innerHTML = ''; render(); toast('Member record created.');
    }
  };
}
async function toggleMember(member) {
  const action = member.is_active ? 'deactivate' : 'activate';
  if (!confirm((action === 'deactivate' ? 'Deactivate' : 'Reactivate') + ' this membership?')) return;
  const { error } = await db.from('members').update({ is_active: action === 'activate' }).eq('id', member.id);
  if (error) return toast(error.message);
  await refreshCurrent(); toast('Membership ' + (action === 'activate' ? 'reactivated.' : 'deactivated.'));
}
function deleteMemberForm(member) {
  if (!navigator.onLine || pendingQueue().length) return toast('Connect to the internet and sync pending changes before deleting a member.');
  const form = modal('Delete member', 'This permanently deletes the member and their health, workout, diet and other records. This cannot be undone.', '<div class="notice warn">Member: <b>' + esc(member.full_name) + '</b></div><div class="field" style="margin-top:16px"><label>Type DELETE to confirm</label><input name="confirmation" autocomplete="off" required></div>', 'Delete permanently');
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (form.elements.namedItem('confirmation').value !== 'DELETE') return toast('Type DELETE to confirm.');
    const button = $('button.primary', form);
    button.disabled = true;
    try {
      if (!navigator.onLine || pendingQueue().length) throw new Error('Connect and sync pending changes before deleting a member.');
      const { data, error } = await db.from('members').delete().eq('id', member.id).eq('role', 'member').select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('The member could not be deleted. Refresh and try again.');
      if (channel) { db.removeChannel(channel); channel = null; }
      selectedMemberId = undefined;
      memberData = emptyMemberData();
      await loadMembers();
      page = 'overview';
      $('#modalHost').innerHTML = '';
      render();
      toast('Member and associated records deleted.');
    } catch (error) {
      toast(userFacingError(error));
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  };
}
function renderImport() {
  shell('Legacy import', '<div class="head"><div><div class="eyebrow">PRESERVE EXISTING DATA</div><h1>Import browser records</h1><p>Migrate the prior site’s local backup into trainer-managed cloud records.</p></div></div><div class="grid equal"><article class="card panel"><div class="ph"><h2>Import from this browser</h2></div><p class="hint">Reads the old Forma Gym browser data only when it exists on this device.</p><button class="primary" id="importBrowser">Import browser records</button></article><article class="card panel"><div class="ph"><h2>Import JSON backup</h2></div><p class="hint">Use a backup exported by the earlier site.</p><input id="legacyFile" type="file" accept="application/json"><button class="secondary" style="margin-top:10px" id="importFile">Import selected backup</button></article></div><article class="card panel" style="margin-top:14px"><div class="notice warn"><b>Important:</b> imported records remain trainer-managed. Clients do not receive a login.</div></article>', 'import');
  $('#importBrowser').onclick = () => {
    try {
      const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null');
      if (!legacy) return toast('No prior Forma Gym browser data was found on this device.');
      importLegacy(legacy);
    } catch { toast('The previous browser data could not be read.'); }
  };
  $('#importFile').onclick = () => {
    const file = $('#legacyFile').files[0];
    if (!file) return toast('Choose a JSON backup first.');
    const reader = new FileReader();
    reader.onload = () => { try { importLegacy(JSON.parse(reader.result)); } catch { toast('This is not a valid Forma Gym backup.'); } };
    reader.readAsText(file);
  };
}
async function importLegacy(legacy) {
  if (!Array.isArray(legacy?.members)) return toast('This is not a valid Forma Gym backup.');
  if (!confirm('Import ' + legacy.members.length + ' member records? Existing records with the same member ID are updated without deleting cloud data.')) return;
  saving = true; setStatus();
  try {
    for (const old of legacy.members) {
      const memberCode = old.memberId || old.id || ('LEGACY-' + uuid());
      const profile = { member_code: memberCode, full_name: old.name || 'Unnamed member', phone: old.phone || '', age: old.age || null, gender: old.gender || '', joining_date: old.joiningDate || today(), membership_start: old.membershipStart || null, membership_expiry: old.expiryDate || null, membership_plan: old.membershipPlan || 'Monthly', payment_status: old.paymentStatus || 'pending', is_active: old.status !== 'inactive', profile_notes: old.profileNotes || '', profile_photo_data: old.photo || null, legacy_metadata: old };
      const { data: saved, error } = await db.from('members').upsert(profile, { onConflict: 'member_code' }).select('id').single();
      if (error) throw error;
      const workouts = (old.workoutHistory || []).slice(0, 3 * 365).map((item, index) => ({ id: uuid(), member_id: saved.id, workout_date: item.date || old.joiningDate || today(), session: ['morning', 'afternoon', 'evening'][index % 3], title: item.name || item.exerciseName || 'Workout', notes: item.notes || '', exercises: item.exercises || [], muscle_group_names: item.muscleGroups || [], completed: item.completed !== false }));
      if (workouts.length) {
        const { data: existingWorkouts, error: readError } = await db.from('workout_records').select('workout_date,session,title,notes,exercises,muscle_group_names,completed').eq('member_id', saved.id);
        if (readError) throw readError;
        const missing = missingLegacyWorkouts(existingWorkouts || [], workouts);
        if (missing.length) {
          const { error: workoutError } = await db.from('workout_records').insert(missing);
          if (workoutError) throw workoutError;
        }
      }
      const attendance = (old.attendance || []).map((item) => ({ id: uuid(), member_id: saved.id, attendance_date: item.date, status: item.status || 'present' }));
      if (attendance.length) await db.from('member_attendance').upsert(attendance, { onConflict: 'member_id,attendance_date', ignoreDuplicates: true });
      const measurements = (old.measurementHistory || []).map((item) => ({ id: uuid(), member_id: saved.id, measured_on: item.date, measurements: item.values || {} }));
      if (measurements.length) await db.from('body_measurements').insert(measurements);
      const photos = (old.progressPhotos || []).map((item) => ({ id: uuid(), member_id: saved.id, photo_date: item.date || today(), image_data: item.data, note: item.note || '' }));
      if (photos.length) await db.from('progress_photos').insert(photos);
      const comments = (old.comments || []).map((item) => ({ id: uuid(), member_id: saved.id, report_month: (item.date || old.joiningDate || today()).slice(0, 7) + '-01', comment_text: item.text || '', author_name: item.coach || 'Legacy coach' })).filter((item) => item.comment_text.trim());
      if (comments.length) await db.from('monthly_report_comments').insert(comments);
    }
    await loadMembers(); page = 'overview'; render(); toast('Legacy records imported. They are ready for trainer management.');
  } catch (error) { toast('Import stopped: ' + userFacingError(error)); }
  finally { saving = false; setStatus(); }
}

window.addEventListener('online', () => { setStatus(); flushQueue(); });
window.addEventListener('offline', () => { setStatus(); toast('You are offline. New changes will be queued safely.'); });
window.addEventListener('focus', () => { if (db) refreshCurrent(true); });
boot();
