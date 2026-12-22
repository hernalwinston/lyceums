import { supabase } from '../config.js';
import {
  $, badge, dateTimeLabel, dayLabel, emptyState, esc, fillSelect, manilaParts,
  printDocument, printHeader, printTable, showMsg, timeLabel,
} from '../ui.js';

function cardFor(person) {
  const cards = person?.rfid_cards || [];
  return cards.find((card) => card.active) || cards[0] || null;
}

function minutes(value) {
  const [hours, min] = String(value || '00:00').split(':').map(Number);
  return (hours || 0) * 60 + (min || 0);
}

function scheduleSort(a, b) {
  return Number(a.day_of_week) - Number(b.day_of_week) || minutes(a.time_in) - minutes(b.time_in);
}

export function initRosters(shell) {
  const msg = $('#page-message');
  const subjectSelect = $('#roster-subject');
  const searchInput = $('#roster-search');
  const summaryEl = $('#roster-summary');
  const scheduleEl = $('#roster-schedules');
  const tableEl = $('#roster-table');
  const titleEl = $('#roster-title');
  const captionEl = $('#roster-caption');
  const printBtn = $('#roster-print');
  const teacherParam = new URLSearchParams(window.location.search).get('teacher');

  let subjects = [];
  let schedules = [];
  let selectedId = '';

  const roleHint = shell?.isTeacher
    ? 'You can see the rosters of the subjects you teach.'
    : shell?.isDean
      ? 'Rosters are limited to subjects in your department.'
      : 'Every subject, teacher and student roster in the school.';

  const hintEl = $('#roster-scope');
  if (hintEl) hintEl.textContent = roleHint;

  function selectedSubject() {
    return subjects.find((subject) => subject.id === selectedId) || null;
  }

  function teacherOf(subject) {
    if (!subject) return null;
    return (subject.subject_enrollments || []).find((row) => row.role === 'teacher')?.people || null;
  }

  function rosterOf(subject) {
    if (!subject) return [];
    return (subject.subject_enrollments || [])
      .filter((row) => row.role === 'student' && row.people)
      .map((row) => row.people)
      .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)));
  }

  function schedulesOf(subject) {
    if (!subject) return [];
    return schedules
      .filter((schedule) => schedule.subject_id === subject.id)
      .sort(scheduleSort);
  }

  function visibleRoster(subject) {
    const term = searchInput.value.trim().toLowerCase();
    const roster = rosterOf(subject);
    if (!term) return roster;
    return roster.filter((person) => {
      const card = cardFor(person);
      return [
        person.full_name,
        person.student_no,
        person.course,
        person.year_level,
        person.department,
        card?.card_uid,
      ].some((value) => String(value || '').toLowerCase().includes(term));
    });
  }

  function nextScheduleLabel(subject) {
    const list = schedulesOf(subject).filter((schedule) => schedule.active !== false);
    if (!list.length) return 'No active schedule';
    const now = manilaParts();
    const upcoming = list.find((schedule) => Number(schedule.day_of_week) === now.weekday
      && minutes(schedule.time_out) >= now.minutes);
    const chosen = upcoming || list[0];
    return `${dayLabel(chosen.day_of_week)} · ${timeLabel(chosen.time_in)}–${timeLabel(chosen.time_out)}`;
  }

  function render() {
    const subject = selectedSubject();

    if (!subject) {
      titleEl.textContent = 'Choose a class';
      captionEl.textContent = 'Rosters are loaded from subject enrollment.';
      summaryEl.innerHTML = '';
      scheduleEl.innerHTML = '';
      tableEl.innerHTML = emptyState(
        'No subject selected',
        subjects.length
          ? 'Pick a subject above to see its teacher and student roster.'
          : 'No subjects are available for your account yet. Ask an administrator to enroll you in a subject.',
      );
      printBtn.disabled = true;
      return;
    }

    const teacher = teacherOf(subject);
    const roster = rosterOf(subject);
    const visible = visibleRoster(subject);
    const withCards = roster.filter((person) => cardFor(person)?.card_uid).length;
    const activeCards = roster.filter((person) => {
      const card = cardFor(person);
      return card && card.active !== false && card.card_uid;
    }).length;

    titleEl.textContent = `${subject.code} · ${subject.name}`;
    captionEl.textContent = `${roster.length} enrolled student${roster.length === 1 ? '' : 's'}${searchInput.value.trim() ? ` · ${visible.length} shown` : ''}`;

    summaryEl.innerHTML = `
      <article class="stat-card">
        <div>
          <span class="stat-label">Teacher</span>
          <strong class="stat-value stat-value-sm">${esc(teacher?.full_name || 'Not assigned')}</strong>
          <span class="stat-hint">${esc(subject.department || 'No department')}</span>
        </div>
      </article>
      <article class="stat-card">
        <div>
          <span class="stat-label">Students</span>
          <strong class="stat-value">${roster.length}</strong>
          <span class="stat-hint">${withCards} with an RFID card</span>
        </div>
      </article>
      <article class="stat-card">
        <div>
          <span class="stat-label">Active cards</span>
          <strong class="stat-value">${activeCards}</strong>
          <span class="stat-hint">ready to tap for attendance</span>
        </div>
      </article>
      <article class="stat-card">
        <div>
          <span class="stat-label">Next class</span>
          <strong class="stat-value stat-value-sm">${esc(nextScheduleLabel(subject))}</strong>
          <span class="stat-hint">${schedulesOf(subject).length} schedule${schedulesOf(subject).length === 1 ? '' : 's'} this week</span>
        </div>
      </article>`;

    const list = schedulesOf(subject);
    scheduleEl.innerHTML = list.length
      ? list.map((schedule) => `
          <div class="schedule-row">
            <div class="time-stack">
              <strong>${timeLabel(schedule.time_in)}</strong>
              <span>to ${timeLabel(schedule.time_out)}</span>
            </div>
            <div class="schedule-main">
              <strong>${esc(dayLabel(schedule.day_of_week))}</strong>
              <span class="muted">
                ${esc(schedule.teacher?.full_name || teacher?.full_name || 'No teacher')}
                ${schedule.room ? ` · ${esc(schedule.room)}` : ''}
              </span>
            </div>
            <div class="schedule-actions">
              ${schedule.active === false ? badge('Inactive', 'neutral') : badge('Active', 'success')}
            </div>
          </div>`).join('')
      : emptyState('No schedule yet', 'A dean or administrator can add a weekly schedule for this subject.');

    if (!roster.length) {
      tableEl.innerHTML = emptyState('No students enrolled', 'Ask an administrator to enroll students in this subject on Subjects & Enroll.');
      printBtn.disabled = true;
      return;
    }

    if (!visible.length) {
      tableEl.innerHTML = emptyState('No matching students', 'Try a different name, school ID, course or RFID UID.');
      printBtn.disabled = true;
      return;
    }

    printBtn.disabled = false;

    tableEl.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Student</th>
              <th>School ID</th>
              <th>Course / Year</th>
              <th>Department</th>
              <th>RFID card</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${visible.map((person, index) => {
              const card = cardFor(person);
              return `
                <tr class="${person.active === false ? 'is-inactive' : ''}">
                  <td class="muted">${index + 1}</td>
                  <td><strong>${esc(person.full_name)}</strong></td>
                  <td>${esc(person.student_no || '—')}</td>
                  <td>${esc(person.course || '—')}<div class="muted small">${esc(person.year_level || '—')}</div></td>
                  <td>${esc(person.department || 'None')}</td>
                  <td>${card?.card_uid ? `<code>${esc(card.card_uid)}</code>` : '<span class="badge badge-warning">Not issued</span>'}</td>
                  <td>${person.active === false
                    ? '<span class="badge badge-neutral">Inactive</span>'
                    : card && card.active !== false
                      ? '<span class="badge badge-success">Active</span>'
                      : '<span class="badge badge-warning">Card inactive</span>'}</td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  }

  function printRoster() {
    const subject = selectedSubject();
    if (!subject) return;
    const teacher = teacherOf(subject);
    const roster = visibleRoster(subject);
    const rows = roster.map((person, index) => ({
      no: String(index + 1),
      student: person.full_name || '—',
      idNo: person.student_no || '—',
      course: person.course || '—',
      year: person.year_level || '—',
      department: person.department || 'None',
      uid: cardFor(person)?.card_uid || '—',
    }));

    const body = `
      ${printHeader({
        title: 'Class Roster',
        subtitle: `${subject.code} · ${subject.name}`,
        meta: [
          { label: 'Teacher', value: teacher?.full_name || 'Not assigned' },
          { label: 'Department', value: subject.department || 'None' },
          { label: 'Students', value: String(roster.length) },
          { label: 'School', value: 'Lyceum of Aparri' },
        ],
        generatedLabel: dateTimeLabel(new Date().toISOString()),
      })}
      ${printTable([
        { key: 'no', label: '#' },
        { key: 'student', label: 'Student' },
        { key: 'idNo', label: 'School ID' },
        { key: 'course', label: 'Course' },
        { key: 'year', label: 'Year' },
        { key: 'department', label: 'Department' },
        { key: 'uid', label: 'RFID UID' },
      ], rows)}
      <div class="print-signatures">
        <div><span>Prepared by</span><strong>${esc(shell?.profile?.full_name || 'Staff')}</strong></div>
        <div><span>Verified by</span><strong>&nbsp;</strong></div>
      </div>
      <div class="print-foot">
        <span>Lyceum of Aparri · Smart RFID Attendance System</span>
        <span>${esc(subject.code)} roster · ${esc(captionEl.textContent)}</span>
      </div>`;

    printDocument(`Class-Roster_${subject.code}`, body);
  }

  function fillSubjects() {
    const previous = selectedId;
    fillSelect(subjectSelect, subjects.map((subject) => ({
      value: subject.id,
      label: `${subject.code} · ${subject.name}${subject.active === false ? ' (inactive)' : ''}${subject.department ? ` · ${subject.department}` : ''}`,
    })), { placeholder: 'Select a class' });

    if (previous && subjects.some((subject) => subject.id === previous)) {
      subjectSelect.value = previous;
      selectedId = previous;
    } else if (subjects.length === 1) {
      subjectSelect.value = subjects[0].id;
      selectedId = subjects[0].id;
    } else {
      selectedId = '';
    }
  }

  async function load() {
    const [subjectRes, scheduleRes] = await Promise.all([
      supabase
        .from('subjects')
        .select('id, code, name, department, active, subject_enrollments(role, person_id, people(id, full_name, student_no, person_type, course, year_level, department, active, rfid_cards(card_uid, active)))')
        .order('code'),
      supabase
        .from('schedules')
        .select('id, subject_id, day_of_week, time_in, time_out, room, active, teacher:people(full_name)')
        .order('day_of_week'),
    ]);

    const firstError = [subjectRes.error, scheduleRes.error].find(Boolean);
    if (firstError) {
      showMsg(msg, `Could not load class rosters: ${firstError.message}. Did you run the updated schema.sql?`, 'error', 12000);
      return;
    }

    subjects = subjectRes.data || [];
    schedules = scheduleRes.data || [];

    // Admin/dean can jump here from faculty monitoring to see one teacher's
    // classes. RLS still limits which of those classes are visible.
    if (teacherParam) {
      const matches = subjects.filter((subject) => (subject.subject_enrollments || [])
        .some((row) => row.role === 'teacher' && row.person_id === teacherParam));
      const teacherName = matches
        .flatMap((subject) => subject.subject_enrollments || [])
        .find((row) => row.role === 'teacher' && row.person_id === teacherParam)?.people?.full_name;
      subjects = matches;
      if (hintEl) {
        hintEl.textContent = teacherName
          ? `Classes taught by ${teacherName}.`
          : 'No classes matched that teacher in your access scope.';
      }
    }

    fillSubjects();
    render();

    if (!subjects.length) {
      showMsg(
        msg,
        teacherParam
          ? 'No classes are assigned to that teacher within your access scope.'
          : 'No subjects are visible for your account. Ask an administrator to enroll you in a subject or check your department.',
        'info',
        10000,
      );
    }
  }

  subjectSelect.addEventListener('change', () => {
    selectedId = subjectSelect.value;
    searchInput.value = '';
    render();
  });

  searchInput.addEventListener('input', render);
  printBtn.addEventListener('click', printRoster);

  $('#roster-refresh')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Loading…';
    await load();
    button.disabled = false;
    button.textContent = 'Refresh';
  });

  load();
}
