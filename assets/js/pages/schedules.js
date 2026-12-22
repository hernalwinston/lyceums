import { supabase } from '../config.js';
import { DAY_ORDER, DAYS } from '../constants.js';
import {
  $, badge, dayLabel, emptyState, esc, fillSelect, setBusy, showMsg, timeLabel,
} from '../ui.js';

export function initSchedules(shell) {
  const canManage = Boolean(shell?.canManageSchedules);
  const msg = $('#page-message');
  const form = $('#schedule-form');
  const saveBtn = $('#schedule-save');
  const subjectSelect = $('#schedule-subject');
  const teacherField = $('#schedule-teacher');
  const hint = $('#schedule-hint');
  const listEl = $('#schedules-list');
  const dayFilter = $('#schedule-day-filter');

  let subjects = [];
  let schedules = [];

  if (!canManage) {
    $('#schedule-form-card')?.setAttribute('hidden', '');
    const title = $('#schedules-page-title');
    const lead = $('#schedules-page-lead');
    const badge = $('#schedules-scope-badge');
    if (title) title.textContent = 'My class schedule';
    if (lead) {
      lead.textContent = 'Your weekly classes. A dean or administrator creates schedules; your RFID card opens attendance during each class.';
    }
    if (badge) badge.textContent = 'Teacher · read only';
  }

  fillSelect($('#schedule-day'), DAYS);
  fillSelect(dayFilter, DAYS, { placeholder: 'All days' });

  $('#schedule-time-in').value = '08:00';
  $('#schedule-time-out').value = '09:00';

  function toMinutes(value) {
    const [hours, minutes] = String(value || '').split(':').map(Number);
    return (hours || 0) * 60 + (minutes || 0);
  }

  function teacherOf(subject) {
    if (!subject) return null;
    return (subject.subject_enrollments || []).find((row) => row.role === 'teacher') || null;
  }

  function selectedSubject() {
    return subjects.find((subject) => subject.id === subjectSelect.value) || null;
  }

  function selectedTeacher() {
    return teacherOf(selectedSubject())?.people || null;
  }

  function syncTeacher() {
    const subject = selectedSubject();
    const teacher = selectedTeacher();

    teacherField.value = teacher?.full_name || '';
    if (!subject) {
      hint.textContent = 'Choose a subject to load its enrolled teacher.';
      hint.className = 'hint';
    } else if (!teacher) {
      hint.textContent = 'No teacher is enrolled for this subject. Open Subjects & Enroll first.';
      hint.className = 'hint is-error';
    } else if (!teacher.active) {
      hint.textContent = `${teacher.full_name} is inactive. Enroll an active teacher first.`;
      hint.className = 'hint is-error';
    } else {
      hint.textContent = `Auto-filled from enrollment: ${teacher.full_name}`;
      hint.className = 'hint is-success';
    }
    saveBtn.disabled = !teacher || !teacher.active;
  }

  subjectSelect.addEventListener('change', syncTeacher);

  function subjectOf(schedule) {
    return subjects.find((subject) => subject.id === schedule.subject_id) || null;
  }

  function teacherOfSchedule(schedule) {
    const subject = subjectOf(schedule);
    return subject ? teacherOf(subject)?.people || null : null;
  }

  function dayNumber(value) {
    return Number(value);
  }

  function render() {
    const filter = dayFilter.value;
    const visible = filter === ''
      ? schedules
      : schedules.filter((schedule) => String(dayNumber(schedule.day_of_week)) === filter);

    if (!schedules.length) {
      listEl.innerHTML = emptyState('No schedules yet', 'Create a schedule after enrolling a teacher in a subject.');
      return;
    }

    if (!visible.length) {
      listEl.innerHTML = emptyState('No schedules for this day', 'Pick another day or create a new schedule.');
      return;
    }

    const groups = DAY_ORDER
      .map((day) => ({
        day,
        rows: visible.filter((schedule) => dayNumber(schedule.day_of_week) === day),
      }))
      .filter((group) => group.rows.length);

    if (!groups.length) {
      // Defensive: never leave the list blank if the stored day value is unusual.
      groups.push({ day: null, rows: visible });
    }

    listEl.innerHTML = groups.map((group) => `
      <section class="day-group">
        <header class="day-head">
          <h3>${group.day === null ? 'Other' : dayLabel(group.day)}</h3>
          <span class="badge badge-neutral">${group.rows.length} class${group.rows.length === 1 ? '' : 'es'}</span>
        </header>
        <div class="schedule-list">
          ${group.rows.map((schedule) => {
            const subject = subjectOf(schedule);
            const teacher = teacherOfSchedule(schedule);
            return `
            <article class="schedule-card ${schedule.active ? '' : 'is-inactive'}">
              <div class="time-stack">
                <strong>${timeLabel(schedule.time_in)}</strong>
                <span>to ${timeLabel(schedule.time_out)}</span>
              </div>
              <div class="schedule-main">
                <strong>${esc(subject?.code || 'Subject')} · ${esc(subject?.name || '')}</strong>
                <span class="muted">
                  ${esc(teacher?.full_name || 'No teacher')}
                  ${schedule.room ? ` · ${esc(schedule.room)}` : ''}
                </span>
              </div>
              <div class="schedule-actions">
                ${schedule.active ? badge('Active', 'success') : badge('Inactive', 'neutral')}
                ${canManage ? `
                  <button class="btn btn-ghost btn-sm" type="button" data-action="toggle" data-id="${schedule.id}">
                    ${schedule.active ? 'Deactivate' : 'Activate'}
                  </button>
                  <button class="btn btn-ghost btn-sm" type="button" data-action="delete" data-id="${schedule.id}">Delete</button>`
                  : ''}
              </div>
            </article>`;
          }).join('')}
        </div>
      </section>`).join('');
  }

  let degraded = false;
  let loadSeq = 0;

  async function fetchSchedules() {
    const full = await supabase
      .from('schedules')
      .select('id, subject_id, teacher_id, day_of_week, time_in, time_out, room, active')
      .order('time_in');

    if (!full.error) return full.data || [];

    // Older/partial table: retry with only the columns needed to display the list.
    const minimal = await supabase
      .from('schedules')
      .select('id, subject_id, day_of_week, time_in, time_out')
      .order('time_in');

    if (minimal.error) {
      showMsg(msg, `Could not load schedules: ${full.error.message}`, 'error', 12000);
      return null;
    }

    degraded = true;
    return (minimal.data || []).map((row) => ({
      ...row,
      teacher_id: null,
      room: null,
      active: true,
    }));
  }

  async function loadAll() {
    const seq = ++loadSeq;

    const [subjectRes, scheduleRows] = await Promise.all([
      supabase
        .from('subjects')
        .select('id, code, name, department, active, subject_enrollments(role, person_id, people(id, full_name, active))')
        .order('code'),
      fetchSchedules(),
    ]);

    if (subjectRes.error) {
      showMsg(msg, `Could not load schedules: ${subjectRes.error.message}. Did you run the updated schema.sql?`, 'error', 9000);
      return;
    }

    if (scheduleRows === null) return;

    // A newer load started while this one was in flight — ignore stale results.
    if (seq !== loadSeq) return;

    subjects = subjectRes.data || [];
    schedules = scheduleRows;

    const previous = subjectSelect.value;
    fillSelect(subjectSelect, subjects.map((subject) => ({
      value: subject.id,
      label: `${subject.code} · ${subject.name}${subject.active === false ? ' (inactive)' : ''}`,
    })), { placeholder: 'Select a subject' });
    if (previous) subjectSelect.value = previous;
    if (!subjects.length) {
      showMsg(msg, 'No subjects yet. Create one on Subjects & Enroll, then enroll a teacher.', 'error', 9000);
    } else if (degraded) {
      showMsg(msg, 'Schedules loaded with limited columns. Re-run supabased/schema.sql to add the missing columns.', 'error', 12000);
    }

    syncTeacher();
    render();
  }

  listEl.addEventListener('click', async (event) => {
    if (!canManage) return;
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const schedule = schedules.find((item) => item.id === button.dataset.id);
    if (!schedule) return;

    if (button.dataset.action === 'toggle') {
      const { error } = await supabase
        .from('schedules')
        .update({ active: !schedule.active })
        .eq('id', schedule.id);
      if (error) {
        showMsg(msg, error.message, 'error');
        return;
      }
      showMsg(msg, `Schedule ${schedule.active ? 'deactivated' : 'activated'}.`, 'success');
      await loadAll();
    }

    if (button.dataset.action === 'delete') {
      if (!window.confirm(`Delete the ${dayLabel(schedule.day_of_week)} ${timeLabel(schedule.time_in)} schedule?`)) return;
      const { error } = await supabase.from('schedules').delete().eq('id', schedule.id);
      if (error) {
        showMsg(msg, error.message, 'error');
        return;
      }
      showMsg(msg, 'Schedule deleted.', 'success');
      await loadAll();
    }
  });

  dayFilter.addEventListener('change', render);

  $('#schedules-refresh')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Loading…';
    await loadAll();
    button.disabled = false;
    button.textContent = 'Refresh';
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!canManage) return;

    const subject = selectedSubject();
    const teacher = selectedTeacher();
    const day = Number($('#schedule-day').value);
    const timeIn = $('#schedule-time-in').value;
    const timeOut = $('#schedule-time-out').value;
    const room = $('#schedule-room').value.trim() || null;

    if (!subject) {
      showMsg(msg, 'Choose a subject.', 'error');
      return;
    }
    if (!teacher) {
      showMsg(msg, 'This subject has no enrolled teacher. Enroll a teacher first.', 'error');
      return;
    }
    if (!teacher.active) {
      showMsg(msg, 'The enrolled teacher is inactive. Enroll an active teacher first.', 'error');
      return;
    }
    if (!timeIn || !timeOut) {
      showMsg(msg, 'Time-in and time-out are required.', 'error');
      return;
    }
    if (toMinutes(timeOut) <= toMinutes(timeIn)) {
      showMsg(msg, 'Time-out must be later than time-in.', 'error');
      return;
    }

    setBusy(saveBtn, true, 'Checking conflicts…');

    const { data: sameDay, error: conflictError } = await supabase
      .from('schedules')
      .select('id, time_in, time_out, room, teacher_id, subject_id')
      .eq('day_of_week', day)
      .eq('active', true)
      .lt('time_in', timeOut)
      .gt('time_out', timeIn);

    if (conflictError) {
      setBusy(saveBtn, false, 'Create schedule');
      showMsg(msg, conflictError.message, 'error');
      return;
    }

    const teacherConflict = (sameDay || []).find((row) => row.teacher_id === teacher.id);
    if (teacherConflict) {
      setBusy(saveBtn, false, 'Create schedule');
      const code = subjectOf({ subject_id: teacherConflict.subject_id })?.code;
      showMsg(msg, `${teacher.full_name} is already booked on ${dayLabel(day)} from ${timeLabel(teacherConflict.time_in)} to ${timeLabel(teacherConflict.time_out)}${code ? ` (${code})` : ''}.`, 'error', 9000);
      return;
    }

    const roomConflict = room
      ? (sameDay || []).find((row) => row.room && row.room.toLowerCase() === room.toLowerCase())
      : null;
    if (roomConflict) {
      setBusy(saveBtn, false, 'Create schedule');
      showMsg(msg, `${room} is already used on ${dayLabel(day)} from ${timeLabel(roomConflict.time_in)} to ${timeLabel(roomConflict.time_out)}.`, 'error', 9000);
      return;
    }

    saveBtn.textContent = 'Saving…';
    const { error } = await supabase.from('schedules').insert({
      subject_id: subject.id,
      teacher_id: teacher.id,
      day_of_week: day,
      time_in: timeIn,
      time_out: timeOut,
      room,
    });

    setBusy(saveBtn, false, 'Create schedule');

    if (error) {
      showMsg(msg, error.message, 'error', 9000);
      return;
    }

    showMsg(msg, 'Schedule created. The teacher can now tap their RFID card during this window to open attendance.', 'success', 8000);
    form.reset();
    $('#schedule-time-in').value = '08:00';
    $('#schedule-time-out').value = '09:00';
    fillSelect($('#schedule-day'), DAYS);
    dayFilter.value = ''; // make sure the new class is visible in the weekly list
    await loadAll();
  });

  loadAll();
}
