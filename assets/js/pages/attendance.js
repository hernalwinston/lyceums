import { EDGE_FUNCTION_URL, supabase } from '../config.js';
import {
  $, badge, dateLabel, dateTimeLabel, dayLabel, dayRangeISO, emptyState, esc,
  fillSelect, manilaParts, personTypeBadge, printDocument, printHeader, printTable,
  recordTypeBadge, setBusy, showMsg, timeLabel,
} from '../ui.js';

const TABS = [
  { id: 'students', label: 'Students' },
  { id: 'timeline', label: 'Tap timeline' },
];

function timeOnly(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString('en-PH', {
      timeZone: 'Asia/Manila',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return String(iso);
  }
}

function toMinutes(value) {
  const [hours, mins] = String(value || '00:00').split(':').map(Number);
  return (hours || 0) * 60 + (mins || 0);
}

function minutesBetween(startIso, endIso) {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round((end - start) / 60000);
}

function durationLabel(minutes) {
  if (minutes == null) return '—';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function byScan(a, b) {
  return new Date(a.scanned_at) - new Date(b.scanned_at);
}

export function initAttendance(shell) {
  const msg = $('#page-message');
  const dateInput = $('#attendance-date');
  const subjectFilter = $('#attendance-subject');
  const autoRefresh = $('#attendance-auto');
  const summaryEl = $('#attendance-summary');
  const sessionsEl = $('#sessions-list');
  const logsEl = $('#attendance-list');
  const todayEl = $('#today-classes');
  const todayCaption = $('#today-classes-caption');

  const dialog = $('#session-dialog');
  const dialogTitle = $('#session-dialog-title');
  const dialogMeta = $('#session-dialog-meta');
  const dialogPhase = $('#session-dialog-phase');
  const dialogFacts = $('#session-dialog-facts');
  const dialogTabs = $('#session-dialog-tabs');
  const dialogPanel = $('#session-dialog-panel');
  const dialogActions = $('#session-dialog-actions');

  const preparedBy = shell?.profile?.full_name || 'Staff';

  let timer = null;
  let loading = false;
  let sessions = [];
  let logs = [];
  let counted = [];
  let todaySchedules = [];
  let todaySessions = [];
  let openId = null;
  let activeTab = 'students';
  const rosters = new Map();

  dateInput.value = manilaParts().date;

  /* ---------------- data ---------------- */

  async function loadSubjects() {
    const { data, error } = await supabase
      .from('subjects')
      .select('id, code, name')
      .order('code');

    if (error) {
      showMsg(msg, error.message, 'error');
      return;
    }

    const previous = subjectFilter.value;
    fillSelect(subjectFilter, (data || []).map((subject) => ({
      value: subject.id,
      label: `${subject.code} · ${subject.name}`,
    })), {
      placeholder: 'All subjects',
      selected: previous,
    });
  }

  async function ensureRoster(subjectId) {
    if (!subjectId) return [];
    if (rosters.has(subjectId)) return rosters.get(subjectId);

    const { data, error } = await supabase
      .from('subject_enrollments')
      .select('person_id, people(id, full_name, student_no, person_type, course, year_level, department, active)')
      .eq('subject_id', subjectId)
      .eq('role', 'student');

    if (error) {
      showMsg(msg, `Could not load the class list: ${error.message}`, 'error', 9000);
      return [];
    }

    const list = (data || [])
      .map((row) => row.people)
      .filter(Boolean)
      .filter((person) => person.active !== false)
      .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)));

    rosters.set(subjectId, list);
    return list;
  }

  /* ---------------- today's classes (manual session controls) ---------------- */

  async function loadToday() {
    if (!todayEl) return;

    const now = manilaParts();
    const [scheduleRes, sessionRes] = await Promise.all([
      supabase
        .from('schedules')
        .select('id, time_in, time_out, room, active, subject:subjects(id, code, name), teacher:people(full_name)')
        .eq('day_of_week', now.weekday)
        .eq('active', true)
        .order('time_in'),
      supabase
        .from('attendance_sessions')
        .select('id, schedule_id, status, mode, opened_at, closed_at')
        .eq('session_date', now.date),
    ]);

    const firstError = [scheduleRes.error, sessionRes.error].find(Boolean);
    if (firstError) {
      todayEl.innerHTML = emptyState('Could not load today’s classes', firstError.message);
      return;
    }

    todaySchedules = scheduleRes.data || [];
    todaySessions = sessionRes.data || [];

    if (todayCaption) {
      todayCaption.textContent = `${dateLabel(now.date)} · ${todaySchedules.length} class${todaySchedules.length === 1 ? '' : 'es'} · tap to control attendance`;
    }

    if (!todaySchedules.length) {
      todayEl.innerHTML = emptyState(
        'No classes scheduled today',
        'Schedules are created by an administrator or dean. Attendance can still be reviewed in the session list below.',
      );
      return;
    }

    todayEl.innerHTML = todaySchedules.map((schedule) => {
      const subject = schedule.subject || {};
      const session = todaySessions.find((row) => row.schedule_id === schedule.id) || null;
      const phase = !session
        ? { label: 'Not opened', tone: 'neutral' }
        : session.status === 'closed'
          ? { label: 'Saved', tone: 'neutral' }
          : session.mode === 'out'
            ? { label: 'Time-out open', tone: 'info' }
            : { label: 'Time-in open', tone: 'success' };

      let controls = '';
      if (!session || session.status === 'closed') {
        controls = `<button class="btn btn-primary btn-sm" type="button" data-today-action="open" data-schedule-id="${schedule.id}">${session ? 'Reopen time-in' : 'Open time-in'}</button>`;
      } else if (session.mode === 'out') {
        controls = `
          <button class="btn btn-ghost btn-sm" type="button" data-today-action="in" data-schedule-id="${schedule.id}">Back to time-in</button>
          <button class="btn btn-primary btn-sm" type="button" data-today-action="save" data-schedule-id="${schedule.id}">Save &amp; close</button>`;
      } else {
        controls = `
          <button class="btn btn-ghost btn-sm" type="button" data-today-action="out" data-schedule-id="${schedule.id}">Start time-out</button>
          <button class="btn btn-ghost btn-sm" type="button" data-today-action="save" data-schedule-id="${schedule.id}">Save &amp; close</button>`;
      }

      return `
        <article class="today-class ${session && session.status === 'open' ? 'is-open' : ''}">
          <div class="today-class-head">
            <div class="time-stack">
              <strong>${timeLabel(schedule.time_in)}</strong>
              <span>to ${timeLabel(schedule.time_out)}</span>
            </div>
            <div class="today-class-main">
              <strong>${esc(subject.code || 'Subject')} · ${esc(subject.name || '')}</strong>
              <span class="muted">
                ${esc(schedule.teacher?.full_name || 'No teacher')}
                ${schedule.room ? ` · ${esc(schedule.room)}` : ''}
                ${session?.opened_at ? ` · opened ${esc(dateTimeLabel(session.opened_at))}` : ''}
              </span>
            </div>
            ${badge(phase.label, phase.tone)}
          </div>
          <div class="today-class-actions">
            ${session ? `<button class="btn btn-ghost btn-sm" type="button" data-today-details="${session.id}">Details &amp; print</button>` : ''}
            ${controls}
          </div>
        </article>`;
    }).join('');
  }

  async function load() {
    if (loading) return;
    loading = true;

    const date = dateInput.value || manilaParts().date;
    const now = manilaParts();
    const { start, end } = dayRangeISO(date);
    const subjectId = subjectFilter.value;

    if (date === now.date) {
      await supabase.rpc('close_stale_sessions', { p_date: now.date, p_time: now.time });
    }

    const sessionsQuery = supabase
      .from('attendance_sessions')
      .select('id, schedule_id, session_date, opened_at, closed_at, status, mode, mode_changed_at, opened_by, closed_by, schedule:schedules(id, day_of_week, time_in, time_out, room, subject:subjects(id, code, name), teacher:people(full_name))')
      .eq('session_date', date)
      .order('opened_at', { ascending: false });

    let logsQuery = supabase
      .from('attendance')
      .select('id, scanned_at, record_type, status, session_id, person:people(id, full_name, person_type), subject:subjects(id, code, name), schedule:schedules(day_of_week, time_in, time_out)')
      .gte('scanned_at', start)
      .lt('scanned_at', end)
      .order('scanned_at', { ascending: false })
      .limit(300);

    if (subjectId) logsQuery = logsQuery.eq('subject_id', subjectId);

    const [sessionRes, logRes] = await Promise.all([sessionsQuery, logsQuery]);
    const firstError = [sessionRes.error, logRes.error].find(Boolean);

    if (firstError) {
      showMsg(msg, `Could not load attendance: ${firstError.message}. Did you run the updated schema.sql?`, 'error', 9000);
      loading = false;
      return;
    }

    sessions = sessionRes.data || [];
    logs = logRes.data || [];
    // Duplicate taps (within the 60s window) are kept in the table but not counted.
    counted = logs.filter((row) => row.status === 'ok');

    renderSummary();
    renderSessions();
    renderLogs();

    if (openId && !sessions.some((session) => session.id === openId)) {
      closeDialog();
    } else if (openId) {
      await renderDialog();
    }

    await loadToday();
    loading = false;
  }

  /* ---------------- summary / list ---------------- */

  function renderSummary() {
    const openCount = sessions.filter((session) => session.status === 'open').length;
    const timeInCount = counted.filter((row) => row.record_type === 'in').length;
    const timeOutCount = counted.filter((row) => row.record_type === 'out').length;

    summaryEl.innerHTML = `
      <div class="summary-pill"><strong>${sessions.length}</strong><span>Sessions</span></div>
      <div class="summary-pill is-success"><strong>${openCount}</strong><span>Open now</span></div>
      <div class="summary-pill"><strong>${timeInCount}</strong><span>Time-ins</span></div>
      <div class="summary-pill is-info"><strong>${timeOutCount}</strong><span>Time-outs</span></div>
      <div class="summary-pill"><strong>${counted.length}</strong><span>Total taps</span></div>`;
  }

  function phaseOf(session) {
    if (session.status === 'closed') return { label: 'Session saved', tone: 'neutral', key: 'saved' };
    if (session.mode === 'out') return { label: 'Time-out open', tone: 'info', key: 'out' };
    return { label: 'Time-in open', tone: 'success', key: 'in' };
  }

  function renderSessions() {
    sessionsEl.innerHTML = sessions.length
      ? sessions.map((session) => {
        const schedule = session.schedule || {};
        const subject = schedule.subject || {};
        const phase = phaseOf(session);
        const taps = counted.filter((row) => row.session_id === session.id).length;

        return `
          <article class="session-card ${session.status === 'open' ? 'is-open' : ''} is-clickable"
                   role="button" tabindex="0" data-open-session="${session.id}"
                   aria-label="Open ${esc(subject.code || 'session')} details">
            <div class="session-top">
              <div>
                <strong>${esc(subject.code || 'Subject')} · ${esc(subject.name || '')}</strong>
                <span class="muted">
                  ${esc(schedule.teacher?.full_name || 'Teacher')}
                  · ${timeLabel(schedule.time_in)}–${timeLabel(schedule.time_out)}
                  ${schedule.room ? ` · ${esc(schedule.room)}` : ''}
                </span>
              </div>
              ${badge(phase.label, phase.tone)}
            </div>
            <div class="session-foot">
              <span class="muted small">
                Opened ${esc(dateTimeLabel(session.opened_at))}
                ${session.closed_at ? ` · Saved ${esc(dateTimeLabel(session.closed_at))}` : ''}
                · ${taps} tap${taps === 1 ? '' : 's'}
              </span>
              <span class="session-open-hint">View details</span>
            </div>
          </article>`;
      }).join('')
      : emptyState(
        'No sessions on this date',
        logs.length
          ? 'Taps were received but no session matched them. Tap the teacher card during a scheduled class window (up to 15 minutes early), or re-run supabased/schema.sql so sessions can be opened automatically.'
          : 'The teacher must tap their RFID card during a scheduled class to open a session.',
      );
  }

  function renderLogs() {
    logsEl.innerHTML = logs.length
      ? `<div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Type</th>
                <th>Subject</th>
                <th>Schedule</th>
                <th>Scan</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              ${logs.map((row) => `
                <tr>
                  <td><strong>${esc(row.person?.full_name || 'Unknown')}</strong></td>
                  <td>${personTypeBadge(row.person?.person_type)}</td>
                  <td>${row.subject ? `${esc(row.subject.code)}<div class="muted small">${esc(row.subject.name)}</div>` : '<span class="muted">General</span>'}</td>
                  <td>${row.schedule
                    ? `${dayLabel(row.schedule.day_of_week)}<div class="muted small">${timeLabel(row.schedule.time_in)}–${timeLabel(row.schedule.time_out)}</div>`
                    : '<span class="muted">—</span>'}</td>
                  <td>${recordTypeBadge(row.record_type)}${row.status === 'duplicate' ? ` ${badge('Duplicate', 'neutral')}` : ''}</td>
                  <td>${esc(dateTimeLabel(row.scanned_at))}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>`
      : emptyState('No attendance logs', 'Scans inside an open session will appear here.');

    $('#attendance-caption').textContent = `${dateLabel(dateInput.value)} · ${logs.length} tap${logs.length === 1 ? '' : 's'}`;
  }

  /* ---------------- session detail dialog ---------------- */

  function openSession(id) {
    openId = id;
    activeTab = 'students';
    if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
    renderDialog();
  }

  function closeDialog() {
    openId = null;
    if (dialog.open) dialog.close();
  }

  async function renderDialog() {
    const session = sessions.find((row) => row.id === openId);
    if (!session) { closeDialog(); return; }

    const schedule = session.schedule || {};
    const subject = schedule.subject || {};
    const phase = phaseOf(session);
    const roster = await ensureRoster(subject.id);

    const rows = logs.filter((row) => row.session_id === session.id);
    const countedRows = rows.filter((row) => row.status === 'ok');
    const studentRows = roster.map((person) => {
      const mine = countedRows.filter((row) => row.person?.id === person.id);
      const ins = mine.filter((row) => row.record_type === 'in').sort(byScan);
      const outs = mine.filter((row) => row.record_type === 'out').sort(byScan);
      // Use the latest cycle so a reopened session shows the current time-in/out.
      const inRow = ins.length ? ins[ins.length - 1] : null;
      const outRow = inRow
        ? [...outs].reverse().find((row) => new Date(row.scanned_at) > new Date(inRow.scanned_at)) || null
        : null;
      return { person, inRow, outRow };
    });
    const timedIn = studentRows.filter((row) => row.inRow).length;
    const timedOut = studentRows.filter((row) => row.outRow).length;

    dialogTitle.textContent = `${subject.code || 'Subject'}${subject.name ? ` · ${subject.name}` : ''}`;
    dialogMeta.textContent = `${dateLabel(session.session_date)} · ${timeLabel(schedule.time_in)}–${timeLabel(schedule.time_out)}`;
    dialogPhase.innerHTML = `${badge(phase.label, phase.tone)}
      <span class="muted"> Teacher ${esc(schedule.teacher?.full_name || '—')} · session opened ${esc(dateTimeLabel(session.opened_at))}</span>`;

    dialogFacts.innerHTML = `
      <div class="fact"><span>Teacher</span><strong>${esc(schedule.teacher?.full_name || '—')}</strong></div>
      <div class="fact"><span>Subject</span><strong>${esc(subject.code || '—')}</strong></div>
      <div class="fact"><span>Room</span><strong>${esc(schedule.room || '—')}</strong></div>
      <div class="fact"><span>Students timed in</span><strong>${timedIn} / ${roster.length}</strong></div>
      <div class="fact"><span>Students timed out</span><strong>${timedOut} / ${roster.length}</strong></div>
      <div class="fact"><span>${session.closed_at ? 'Saved' : 'Last mode change'}</span><strong>${esc(dateTimeLabel(session.closed_at || session.mode_changed_at))}</strong></div>`;

    dialogTabs.innerHTML = TABS.map((tab) => `
      <button class="tab-btn ${activeTab === tab.id ? 'is-active' : ''}" type="button"
              role="tab" aria-selected="${activeTab === tab.id}" data-tab="${tab.id}">
        ${esc(tab.label)}${tab.id === 'students' ? ` <span class="muted">(${roster.length})</span>` : ''}
      </button>`).join('');

    dialogPanel.innerHTML = activeTab === 'timeline'
      ? renderTimeline(rows)
      : renderStudents(session, studentRows);

    dialogActions.innerHTML = renderActions(session);
  }

  function renderStudents(session, rows) {
    if (!rows.length) {
      return emptyState('No students enrolled', 'Enroll students on Subjects & Enroll to track their attendance here.');
    }

    return `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Student</th>
            <th>Time in</th>
            <th>Time out</th>
            <th>Duration</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(({ person, inRow, outRow }) => {
            const status = inRow && outRow
              ? badge('Completed', 'success')
              : inRow
                ? (session.status === 'closed' ? badge('No time-out', 'warn') : badge('Timed in', 'info'))
                : (session.status === 'closed' ? badge('Absent', 'danger') : badge('Waiting', 'neutral'));

            return `<tr>
              <td><strong>${esc(person.full_name)}</strong><div class="muted small">${personTypeBadge(person.person_type)}</div></td>
              <td>${inRow ? esc(timeOnly(inRow.scanned_at)) : '<span class="muted">—</span>'}</td>
              <td>${outRow ? esc(timeOnly(outRow.scanned_at)) : '<span class="muted">—</span>'}</td>
              <td>${inRow && outRow ? esc(durationLabel(minutesBetween(inRow.scanned_at, outRow.scanned_at))) : '<span class="muted">—</span>'}</td>
              <td>${status}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  }

  function scanBadges(row) {
    if (row.person?.person_type === 'teacher' || row.person?.person_type === 'dean') {
      return row.status === 'ok'
        ? badge('Opened session', 'success')
        : badge('Teacher tap', 'neutral');
    }
    return `${recordTypeBadge(row.record_type)}${row.status === 'duplicate' ? ` ${badge('Duplicate', 'neutral')}` : ''}`;
  }

  function renderTimeline(rows) {
    if (!rows.length) {
      return emptyState('No taps yet', 'Taps for this session will appear here as they happen.');
    }

    return `<div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Person</th>
            <th>Role</th>
            <th>Scan</th>
          </tr>
        </thead>
        <tbody>
          ${[...rows].sort(byScan).map((row) => `
            <tr>
              <td>${esc(timeOnly(row.scanned_at))}</td>
              <td><strong>${esc(row.person?.full_name || 'Unknown')}</strong></td>
              <td>${personTypeBadge(row.person?.person_type)}</td>
              <td>
                ${scanBadges(row)}
              </td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
  }

  function renderActions(session) {
    const print = '<button class="btn btn-ghost" type="button" data-session-print>Print roster</button>';
    // staff_session_action always works on today's session, so never offer
    // controls for a session opened on another date.
    if (session.session_date !== manilaParts().date) {
      return `${print}<span class="muted small">Session controls are only available for today’s classes.</span>`;
    }
    if (session.status === 'closed') {
      return `${print}<button class="btn btn-ghost" type="button" data-session-action="reopen">Reopen (time-in)</button>`;
    }
    if (session.mode === 'out') {
      return `${print}<button class="btn btn-ghost" type="button" data-session-action="in">Back to time-in</button><button class="btn btn-primary" type="button" data-session-action="save">Save &amp; close session</button>`;
    }
    return `${print}<button class="btn btn-primary" type="button" data-session-action="out">Start time-out</button>`;
  }

  /* ---------------- manual session actions ---------------- */

  async function runSessionAction(scheduleId, action, button) {
    if (!scheduleId) return false;

    if (button) setBusy(button, true, 'Saving…');
    const { error } = await supabase.rpc('staff_session_action', {
      p_schedule_id: scheduleId,
      p_action: action,
    });
    if (button) setBusy(button, false);

    if (error) {
      const hint = /function|schema cache|does not exist/i.test(error.message)
        ? ' Run the updated supabased/schema.sql to install the class-session controls.'
        : '';
      const text = /[.!?]$/.test(error.message) ? error.message : `${error.message}.`;
      showMsg(msg, `${text}${hint}`, 'error', 12000);
      return false;
    }

    const copy = {
      open: 'Attendance opened for time-in.',
      in: 'Time-in is open again. Students may tap in.',
      out: 'Time-out is now open. Students may tap out.',
      save: 'Session saved and closed.',
      reopen: 'Session reopened for time-in.',
    };

    // Student taps still require the scheduled class window even when a
    // staff member opens the session manually. Say so instead of implying
    // that taps will be accepted at any time.
    let windowNote = '';
    if (['open', 'in', 'reopen'].includes(action)) {
      const schedule = todaySchedules.find((row) => row.id === scheduleId);
      if (schedule) {
        const now = manilaParts();
        const startsAt = Math.max(0, toMinutes(schedule.time_in) - 15);
        const endsAt = toMinutes(schedule.time_out);
        if (now.minutes < startsAt || now.minutes > endsAt) {
          windowNote = ' Student taps are only accepted during the scheduled class window.';
        }
      }
    }

    showMsg(msg, `${copy[action] || 'Session updated.'}${windowNote}`, 'success', windowNote ? 12000 : 5000);
    await load();
    return true;
  }

  /* ---------------- printable session roster ---------------- */

  function sessionStatusText(session, inRow, outRow) {
    if (inRow && outRow) return 'Completed';
    if (inRow) return session.status === 'closed' ? 'No time-out' : 'Timed in';
    return session.status === 'closed' ? 'Absent' : 'Waiting';
  }

  async function printSession(session) {
    if (!session) return;
    const schedule = session.schedule || {};
    const subject = schedule.subject || {};
    const roster = await ensureRoster(subject.id);
    const rows = logs.filter((row) => row.session_id === session.id && row.status === 'ok');
    const tableRows = roster.map((person, index) => {
      const mine = rows.filter((row) => row.person?.id === person.id);
      const ins = mine.filter((row) => row.record_type === 'in').sort(byScan);
      const outs = mine.filter((row) => row.record_type === 'out').sort(byScan);
      const inRow = ins.length ? ins[ins.length - 1] : null;
      const outRow = inRow
        ? [...outs].reverse().find((row) => new Date(row.scanned_at) > new Date(inRow.scanned_at)) || null
        : null;

      return {
        no: String(index + 1),
        student: person.full_name || '—',
        idNo: person.student_no || '—',
        course: person.course || '—',
        year: person.year_level || '—',
        timeIn: inRow ? timeOnly(inRow.scanned_at) : '—',
        timeOut: outRow ? timeOnly(outRow.scanned_at) : '—',
        duration: inRow && outRow ? durationLabel(minutesBetween(inRow.scanned_at, outRow.scanned_at)) : '—',
        status: sessionStatusText(session, inRow, outRow),
      };
    });

    const timedIn = tableRows.filter((row) => row.timeIn !== '—').length;
    const timedOut = tableRows.filter((row) => row.timeOut !== '—').length;
    const phase = phaseOf(session);

    const body = `
      ${printHeader({
        title: 'Attendance Session Report',
        subtitle: `${subject.code || 'Subject'}${subject.name ? ` · ${subject.name}` : ''}`,
        meta: [
          { label: 'Date', value: dateLabel(session.session_date) },
          { label: 'Schedule', value: `${timeLabel(schedule.time_in)}–${timeLabel(schedule.time_out)}` },
          { label: 'Teacher', value: schedule.teacher?.full_name || '—' },
          { label: 'Room', value: schedule.room || '—' },
          { label: 'Status', value: phase.label },
          { label: 'Timed in', value: `${timedIn} / ${tableRows.length}` },
          { label: 'Timed out', value: `${timedOut} / ${tableRows.length}` },
        ],
        generatedLabel: dateTimeLabel(new Date().toISOString()),
      })}
      ${printTable([
        { key: 'no', label: '#' },
        { key: 'student', label: 'Student' },
        { key: 'idNo', label: 'School ID' },
        { key: 'course', label: 'Course' },
        { key: 'year', label: 'Year' },
        { key: 'timeIn', label: 'Time in' },
        { key: 'timeOut', label: 'Time out' },
        { key: 'duration', label: 'Duration' },
        { key: 'status', label: 'Status' },
      ], tableRows)}
      <div class="print-signatures">
        <div><span>Prepared by</span><strong>${esc(preparedBy)}</strong></div>
        <div><span>Teacher / Verified by</span><strong>${schedule.teacher?.full_name ? esc(schedule.teacher.full_name) : '&nbsp;'}</strong></div>
      </div>
      <div class="print-foot">
        <span>Lyceum of Aparri · Smart RFID Attendance System</span>
        <span>Session opened ${esc(dateTimeLabel(session.opened_at))}${session.closed_at ? ` · saved ${esc(dateTimeLabel(session.closed_at))}` : ''}</span>
      </div>`;

    printDocument(`Attendance_${subject.code || 'Session'}_${session.session_date}`, body);
  }

  /* ---------------- events ---------------- */

  sessionsEl.addEventListener('click', (event) => {
    const card = event.target.closest('[data-open-session]');
    if (!card) return;
    openSession(card.dataset.openSession);
  });

  sessionsEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target.closest('[data-open-session]');
    if (!card) return;
    event.preventDefault();
    openSession(card.dataset.openSession);
  });

  dialogTabs.addEventListener('click', (event) => {
    const button = event.target.closest('[data-tab]');
    if (!button) return;
    activeTab = button.dataset.tab;
    renderDialog();
  });

  dialogActions.addEventListener('click', async (event) => {
    const printButton = event.target.closest('[data-session-print]');
    if (printButton) {
      const session = sessions.find((row) => row.id === openId);
      if (session) await printSession(session);
      return;
    }

    const button = event.target.closest('[data-session-action]');
    if (!button) return;

    const session = sessions.find((row) => row.id === openId);
    if (!session) return;

    const scheduleId = session.schedule_id || session.schedule?.id;
    await runSessionAction(scheduleId, button.dataset.sessionAction, button);
  });

  todayEl?.addEventListener('click', async (event) => {
    const details = event.target.closest('[data-today-details]');
    if (details) {
      const session = sessions.find((row) => row.id === details.dataset.todayDetails)
        || todaySessions.find((row) => row.id === details.dataset.todayDetails);
      if (session?.id) {
        // Make sure the session is part of the current list before opening.
        if (!sessions.some((row) => row.id === session.id)) await load();
        openSession(session.id);
      }
      return;
    }

    const button = event.target.closest('[data-today-action]');
    if (!button) return;
    await runSessionAction(button.dataset.scheduleId, button.dataset.todayAction, button);
  });

  dialog.addEventListener('click', (event) => {
    if (event.target.closest('[data-close]')) closeDialog();
  });

  dialog.addEventListener('close', () => { openId = null; });

  function syncTimer() {
    window.clearInterval(timer);
    timer = null;
    if (autoRefresh.checked) timer = window.setInterval(load, 5000);
  }

  dateInput.addEventListener('change', () => load());
  subjectFilter.addEventListener('change', () => load());
  autoRefresh.addEventListener('change', syncTimer);
  $('#attendance-refresh')?.addEventListener('click', () => load());

  async function checkEndpoint() {
    try {
      const response = await fetch(`${EDGE_FUNCTION_URL}?health=1`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const info = await response.json();
      const version = Number(info.version || 0);

      if (version < 3) {
        showMsg(
          msg,
          'The device endpoint is an older build. Sessions still open through the database, but the teacher card cannot switch time-in → time-out → saved until smart-function is redeployed.',
          'error',
          20000,
        );
      }
    } catch {
      showMsg(msg, 'Could not reach the device endpoint. Make sure the smart-function Edge Function is deployed.', 'error', 12000);
    }
  }

  loadSubjects().then(() => {
    load();
    syncTimer();
  });
  checkEndpoint();

  window.addEventListener('beforeunload', () => window.clearInterval(timer));
}
