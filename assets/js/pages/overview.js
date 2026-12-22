import { supabase } from '../config.js';
import {
  $, dateLabel, dateTimeLabel, dayRangeISO, esc, manilaParts, recordTypeBadge,
  showMsg, timeLabel,
} from '../ui.js';

function card(stat) {
  return `
    <article class="stat-card">
      <div>
        <span class="stat-label">${esc(stat.label)}</span>
        <strong class="stat-value ${stat.small ? 'stat-value-sm' : ''}">${esc(stat.value)}</strong>
        <span class="stat-hint">${esc(stat.hint || '')}</span>
      </div>
    </article>`;
}

function scheduleChip(schedule) {
  const subject = schedule.subject || {};
  return `
    <div class="list-item">
      <div class="list-main">
        <strong>${esc(subject.code || 'Subject')}${subject.name ? ` · ${esc(subject.name)}` : ''}</strong>
        <span class="muted">${esc(schedule.teacher?.full_name || 'No teacher')}${schedule.room ? ` · ${esc(schedule.room)}` : ''}</span>
      </div>
      <div class="list-side">
        <span class="pill">${timeLabel(schedule.time_in)}–${timeLabel(schedule.time_out)}</span>
      </div>
    </div>`;
}

export function initOverview(shell) {
  const msg = $('#page-message');
  const statsGrid = $('#stats-grid');
  const todayList = $('#today-schedules');
  const recentList = $('#recent-attendance');
  const monitorCard = $('#monitor-card');
  const monitorList = $('#monitor-list');
  const monitorCaption = $('#monitor-caption');
  const quickActions = $('#quick-actions');
  const title = $('#overview-title');
  const lead = $('#overview-lead');

  const role = shell?.role || 'user';
  const isAdmin = Boolean(shell?.isAdmin);
  const isDean = Boolean(shell?.isDean);
  const isTeacher = Boolean(shell?.isTeacher);

  let timer = null;
  let loading = false;

  if (title) {
    title.textContent = isAdmin
      ? 'School overview'
      : isDean
        ? 'Department overview'
        : 'My teaching overview';
  }
  if (lead) {
    lead.textContent = isAdmin
      ? 'Monitor every account, teacher, class and live RFID scan in the school.'
      : isDean
        ? 'Monitor the teachers, classes and attendance inside your department.'
        : 'Your classes, rosters and live attendance in one place.';
  }

  /* ---------------- role-scoped quick actions ---------------- */

  const ACTIONS = {
    admin: [
      { href: 'accounts.html', label: 'Accounts', text: 'Create admin, dean and teacher logins. Reset passwords and disable access.' },
      { href: 'people.html', label: 'People directory', text: 'Register students and faculty, then link RFID cards.' },
      { href: 'subjects.html', label: 'Subjects & enrollment', text: 'Create subjects, assign a teacher and enroll students.' },
      { href: 'schedules.html', label: 'Schedules', text: 'Build the weekly timetable for every department.' },
      { href: 'rosters.html', label: 'Class rosters', text: 'Open any class list, verify RFID cards and print.' },
      { href: 'reports.html', label: 'Attendance reports', text: 'Print or send branded attendance and faculty reports.' },
    ],
    dean: [
      { href: 'schedules.html', label: 'Manage schedules', text: 'Create and edit schedules for subjects in your department.' },
      { href: 'rosters.html', label: 'Class rosters', text: 'Review every class list in your department.' },
      { href: 'reports.html', label: 'Department reports', text: 'Build attendance and faculty reports for your teachers.' },
      { href: 'attendance.html', label: 'Attendance sessions', text: 'Open, close and print today\'s class sessions.' },
      { href: 'people.html', label: 'People directory', text: 'Read-only view of people in your department.' },
    ],
    teacher: [
      { href: 'rosters.html', label: 'My class rosters', text: 'See the students enrolled in the subjects you teach.' },
      { href: 'attendance.html', label: 'My attendance', text: 'Open a class session and watch students time in and out.' },
      { href: 'reports.html', label: 'My reports', text: 'Print or send attendance reports for your own classes.' },
      { href: 'schedules.html', label: 'My schedule', text: 'Check your weekly class times. Schedules are set by a dean.' },
    ],
    user: [
      { href: 'attendance.html', label: 'Attendance', text: 'View the attendance you have access to.' },
    ],
  };

  if (quickActions) {
    quickActions.innerHTML = (ACTIONS[role] || ACTIONS.user).map((action) => `
      <a class="quick-card" href="${esc(action.href)}">
        <strong>${esc(action.label)}</strong>
        <small>${esc(action.text)}</small>
      </a>`).join('');
  }

  /* ---------------- denied-page flash ---------------- */

  try {
    const flash = sessionStorage.getItem('lyceum.rfid.flash');
    if (flash) {
      sessionStorage.removeItem('lyceum.rfid.flash');
      showMsg(msg, flash, 'error', 9000);
    }
  } catch {
    /* storage can be unavailable in private mode */
  }

  /* ---------------- data ---------------- */

  async function load() {
    if (loading) return;
    loading = true;

    const now = manilaParts();
    const { start, end } = dayRangeISO(now.date);

    // Close sessions whose schedule has already ended (role-scoped by RLS).
    await supabase.rpc('close_stale_sessions', { p_date: now.date, p_time: now.time });

    const [
      peopleRes,
      studentRes,
      facultyRes,
      subjectRes,
      scheduleRes,
      scansRes,
      openRes,
      todayRes,
      recentRes,
    ] = await Promise.all([
      supabase.from('people').select('*', { count: 'exact', head: true }),
      supabase.from('people').select('*', { count: 'exact', head: true }).eq('person_type', 'student'),
      supabase.from('people').select('*', { count: 'exact', head: true }).in('person_type', ['teacher', 'dean']),
      supabase.from('subjects').select('*', { count: 'exact', head: true }),
      supabase.from('schedules').select('*', { count: 'exact', head: true }).eq('active', true),
      supabase.from('attendance').select('*', { count: 'exact', head: true }).gte('scanned_at', start).lt('scanned_at', end),
      supabase.from('attendance_sessions').select('*', { count: 'exact', head: true }).eq('status', 'open'),
      supabase.from('schedules')
        .select('id, time_in, time_out, room, subject:subjects(code, name), teacher:people(full_name)')
        .eq('day_of_week', now.weekday)
        .eq('active', true)
        .order('time_in'),
      supabase.from('attendance')
        .select('id, scanned_at, record_type, person:people(full_name, person_type), subject:subjects(code, name)')
        .order('scanned_at', { ascending: false })
        .limit(8),
    ]);

    const firstError = [
      peopleRes.error, studentRes.error, facultyRes.error, subjectRes.error,
      scheduleRes.error, scansRes.error, openRes.error, todayRes.error, recentRes.error,
    ].find(Boolean);

    if (firstError) {
      showMsg(msg, `Could not load overview: ${firstError.message}. Did you run the updated schema.sql?`, 'error', 9000);
      loading = false;
      return;
    }

    const todaySchedules = todayRes.data || [];
    const openCount = openRes.count ?? 0;
    const scans = scansRes.count ?? 0;

    let stats;
    if (isTeacher) {
      stats = [
        { label: 'My subjects', value: subjectRes.count ?? 0, hint: 'classes you can access' },
        { label: 'My students', value: studentRes.count ?? 0, hint: 'enrolled in your classes' },
        { label: 'Classes today', value: todaySchedules.length, hint: dateLabel(now.date) },
        { label: "Today's scans", value: scans, hint: 'time-ins and time-outs' },
        { label: 'Open sessions', value: openCount, hint: openCount ? 'tap to close when done' : 'nothing open now' },
      ];
    } else if (isDean) {
      stats = [
        { label: 'Students', value: studentRes.count ?? 0, hint: 'in your department' },
        { label: 'Faculty', value: facultyRes.count ?? 0, hint: 'teachers and deans' },
        { label: 'Subjects', value: subjectRes.count ?? 0, hint: 'your department' },
        { label: 'Active schedules', value: scheduleRes.count ?? 0, hint: 'across the week' },
        { label: "Today's scans", value: scans, hint: dateLabel(now.date) },
        { label: 'Open sessions', value: openCount, hint: 'attendance currently open' },
      ];
    } else {
      stats = [
        { label: 'People', value: peopleRes.count ?? 0, hint: 'students, teachers, deans' },
        { label: 'Faculty', value: facultyRes.count ?? 0, hint: 'teachers and deans' },
        { label: 'Subjects', value: subjectRes.count ?? 0, hint: 'with enrollment records' },
        { label: 'Active schedules', value: scheduleRes.count ?? 0, hint: 'across the week' },
        { label: "Today's scans", value: scans, hint: dateLabel(now.date) },
        { label: 'Open sessions', value: openCount, hint: 'attendance currently open' },
      ];
    }

    statsGrid.innerHTML = stats.map(card).join('');

    todayList.innerHTML = todaySchedules.length
      ? todaySchedules.map(scheduleChip).join('')
      : `<div class="empty-state">
           <strong>No classes today</strong>
           <p class="muted">${isTeacher
             ? 'You have no scheduled classes today. Check Schedules for the rest of the week.'
             : 'Create a schedule for today or pick another day.'}</p>
         </div>`;

    const recent = recentRes.data || [];
    recentList.innerHTML = recent.length ? recent.map((row) => `
      <div class="list-item">
        <div class="list-main">
          <strong>${esc(row.person?.full_name || 'Unknown')}</strong>
          <span class="muted">${esc(row.subject?.code || 'General attendance')}${row.subject?.name ? ` · ${esc(row.subject.name)}` : ''}</span>
        </div>
        <div class="list-side">
          ${recordTypeBadge(row.record_type)}
          <span class="muted small">${esc(dateTimeLabel(row.scanned_at))}</span>
        </div>
      </div>`).join('') : `
      <div class="empty-state">
        <strong>No scans yet</strong>
        <p class="muted">Attendance will appear here after an RFID tap.</p>
      </div>`;

    await loadMonitor(now);

    loading = false;
  }

  /* ---------------- faculty monitoring (admin + dean) ---------------- */

  async function loadMonitor(now) {
    if (!monitorCard || !monitorList) return;

    if (isTeacher || role === 'user') {
      monitorCard.setAttribute('hidden', '');
      return;
    }

    monitorCard.removeAttribute('hidden');
    monitorList.innerHTML = '<p class="muted">Loading teacher activity…</p>';

    const [staffRes, sessionRes] = await Promise.all([
      supabase
        .from('people')
        .select('id, full_name, department, person_type, schedules(id, active, day_of_week, time_in, time_out, room, subject:subjects(code, name))')
        .in('person_type', ['teacher', 'dean'])
        .order('full_name'),
      supabase
        .from('attendance_sessions')
        .select('id, schedule_id, status, mode, opened_at, schedule:schedules(teacher_id)')
        .eq('session_date', now.date),
    ]);

    const firstError = [staffRes.error, sessionRes.error].find(Boolean);
    if (firstError) {
      monitorList.innerHTML = `<div class="empty-state"><strong>Could not load faculty</strong><p class="muted">${esc(firstError.message)}</p></div>`;
      return;
    }

    const staff = staffRes.data || [];
    const sessions = sessionRes.data || [];

    if (monitorCaption) {
      monitorCaption.textContent = isAdmin ? 'Every teacher and dean' : `Department · ${shell?.profile?.department || 'all departments'}`;
    }

    if (!staff.length) {
      monitorList.innerHTML = `<div class="empty-state"><strong>No faculty found</strong><p class="muted">Add teachers and deans in People, then create their accounts.</p></div>`;
      return;
    }

    monitorList.innerHTML = staff.map((person) => {
      const classes = (person.schedules || []).filter((schedule) => schedule.active !== false);
      const todayClasses = classes.filter((schedule) => Number(schedule.day_of_week) === now.weekday);
      const personSessions = sessions.filter((session) => session.schedule?.teacher_id === person.id);
      const open = personSessions.filter((session) => session.status === 'open').length;
      const next = todayClasses
        .filter((schedule) => {
          const [hours, minutes] = String(schedule.time_out || '00:00').split(':').map(Number);
          return (hours * 60 + minutes) >= now.minutes;
        })
        .sort((a, b) => String(a.time_in).localeCompare(String(b.time_in)))[0] || null;

      return `
        <div class="monitor-row">
          <div class="monitor-main">
            <strong>${esc(person.full_name)}</strong>
            <span class="muted">
              ${person.person_type === 'dean' ? 'Dean' : 'Teacher'}
              ${person.department ? ` · ${esc(person.department)}` : ''}
              · ${classes.length} class${classes.length === 1 ? '' : 'es'}
            </span>
          </div>
          <div class="monitor-side">
            <a class="btn btn-ghost btn-sm" href="rosters.html?teacher=${encodeURIComponent(person.id)}">View students</a>
            ${open
              ? `<span class="badge badge-success">${open} open now</span>`
              : todayClasses.length
                ? `<span class="pill">${todayClasses.length} today${next ? ` · next ${timeLabel(next.time_in)}` : ''}</span>`
                : '<span class="badge badge-neutral">No class today</span>'}
          </div>
        </div>`;
    }).join('');
  }

  /* ---------------- events ---------------- */

  $('#refresh-overview')?.addEventListener('click', () => load());
  load();
  timer = window.setInterval(load, 15000);
  window.addEventListener('beforeunload', () => window.clearInterval(timer));
}
