import { supabase } from '../config.js';
import { DEPARTMENTS, PERSON_TYPE_LABELS } from '../constants.js';
import {
  $, emptyState, esc, fillSelect, setBusy, showMsg,
} from '../ui.js';

export function initSubjects(shell) {
  const canManage = Boolean(shell?.isAdmin);
  const msg = $('#page-message');
  const subjectForm = $('#subject-form');
  const subjectSave = $('#subject-save');
  const tableEl = $('#subjects-table');
  const searchInput = $('#subjects-search');
  const dialog = $('#enroll-dialog');
  const enrollForm = $('#enroll-form');
  const enrollMessage = $('#enroll-message');
  const enrollSave = $('#enroll-save');
  const teacherSearch = $('#teacher-search');
  const teacherOptions = $('#teacher-options');
  const studentSearch = $('#student-search');
  const studentChecklist = $('#student-checklist');
  const studentCount = $('#student-count');

  let subjects = [];
  let teachers = [];
  let students = [];
  let currentSubjectId = null;
  let selectedTeacherId = null;
  let selectedStudents = new Set();

  if (!canManage) {
    $('#subject-form-card')?.setAttribute('hidden', '');
    const title = $('#subjects-page-title');
    const lead = $('#subjects-page-lead');
    const badge = $('#subjects-scope-badge');
    if (title) title.textContent = 'Subjects & rosters';
    if (lead) {
      lead.textContent = shell?.isDean
        ? 'Read-only view of subjects and enrollments in your department. Deans manage schedules, not subject enrollment.'
        : 'Read-only view of subjects you can access.';
    }
    if (badge) badge.textContent = shell?.isDean ? 'Dean · read only' : 'Read only';
  }

  fillSelect($('#subject-department'), DEPARTMENTS, { selected: 'None' });

  function teacherOf(subject) {
    if (!subject) return null;
    return (subject.subject_enrollments || []).find((row) => row.role === 'teacher') || null;
  }

  function studentCountOf(subject) {
    if (!subject) return 0;
    return (subject.subject_enrollments || []).filter((row) => row.role === 'student').length;
  }

  function renderSubjects() {
    const term = searchInput.value.trim().toLowerCase();
    const rows = subjects.filter((subject) => {
      if (!term) return true;
      const teacher = teacherOf(subject)?.people?.full_name || '';
      return [subject.code, subject.name, subject.department, teacher]
        .some((value) => String(value || '').toLowerCase().includes(term));
    });

    if (!subjects.length) {
      tableEl.innerHTML = emptyState('No subjects yet', 'Create your first subject using the form, then enroll a teacher and students.');
      return;
    }

    if (!rows.length) {
      tableEl.innerHTML = emptyState('No matching subjects', 'Try a different search term.');
      return;
    }

    tableEl.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Subject</th>
              <th>Department</th>
              <th>Teacher</th>
              <th>Students</th>
              <th class="align-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((subject) => {
              const teacher = teacherOf(subject)?.people;
              return `
                <tr>
                  <td>
                    <div class="subject-cell">
                      <span class="code-chip">${esc(subject.code)}</span>
                      <strong>${esc(subject.name)}</strong>
                    </div>
                  </td>
                  <td>${esc(subject.department || 'None')}</td>
                  <td>${teacher
                    ? `<div class="person-cell compact"><span>${esc(teacher.full_name)}</span>${teacher.person_type === 'dean' ? ' <span class="badge badge-warn">Dean</span>' : ''}${teacher.active === false ? ' <span class="badge badge-danger">Inactive</span>' : ''}</div>`
                    : '<span class="badge badge-danger">No teacher</span>'}</td>
                  <td><span class="badge badge-info">${studentCountOf(subject)}</span></td>
                  <td class="align-right row-actions">
                    ${canManage ? `
                      <button class="btn btn-primary btn-sm" type="button" data-action="enroll" data-id="${subject.id}">Enroll</button>
                      <button class="btn btn-ghost btn-sm" type="button" data-action="delete" data-id="${subject.id}">Delete</button>`
                      : '<span class="muted small">View only</span>'}
                  </td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  }

  async function loadAll() {
    const [subjectRes, teacherRes, studentRes] = await Promise.all([
      supabase
        .from('subjects')
        .select('id, code, name, department, active, created_at, subject_enrollments(role, person_id, people(id, full_name, person_type, active))')
        .order('code'),
      supabase
        .from('people')
        .select('id, full_name, person_type, department')
        .in('person_type', ['teacher', 'dean'])
        .eq('active', true)
        .order('full_name'),
      supabase
        .from('people')
        .select('id, full_name, course, year_level, department')
        .eq('person_type', 'student')
        .eq('active', true)
        .order('full_name'),
    ]);

    const firstError = [subjectRes.error, teacherRes.error, studentRes.error].find(Boolean);
    if (firstError) {
      showMsg(msg, `Could not load subjects: ${firstError.message}. Did you run the updated schema.sql?`, 'error', 9000);
      return;
    }

    subjects = subjectRes.data || [];
    teachers = teacherRes.data || [];
    students = studentRes.data || [];
    renderSubjects();
    fillSelect($('#enroll-subject'), subjects.map((subject) => ({
      value: subject.id,
      label: `${subject.code} · ${subject.name}`,
    })), { placeholder: 'Select a subject' });
  }

  /* ---------------- searchable teacher picker ---------------- */

  function renderTeacherOptions(term = '') {
    const needle = term.trim().toLowerCase();
    const matches = teachers.filter((teacher) => (
      !needle
      || teacher.full_name.toLowerCase().includes(needle)
      || String(teacher.department || '').toLowerCase().includes(needle)
    ));

    teacherOptions.innerHTML = matches.length
      ? matches.map((teacher) => `
          <button type="button" class="combo-option ${teacher.id === selectedTeacherId ? 'is-selected' : ''}" data-teacher-id="${teacher.id}">
            <strong>${esc(teacher.full_name)}</strong>
            <span>${esc(PERSON_TYPE_LABELS[teacher.person_type] || teacher.person_type)}${teacher.department ? ` · ${esc(teacher.department)}` : ''}</span>
          </button>`).join('')
      : '<p class="combo-empty">No teacher or dean found.</p>';
  }

  teacherSearch.addEventListener('focus', () => {
    renderTeacherOptions(teacherSearch.value);
    teacherOptions.hidden = false;
  });

  teacherSearch.addEventListener('input', () => {
    selectedTeacherId = null;
    $('#enroll-teacher').value = '';
    renderTeacherOptions(teacherSearch.value);
    teacherOptions.hidden = false;
  });

  teacherSearch.addEventListener('blur', () => {
    window.setTimeout(() => { teacherOptions.hidden = true; }, 160);
  });

  teacherSearch.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') teacherOptions.hidden = true;
  });

  teacherOptions.addEventListener('click', (event) => {
    const option = event.target.closest('[data-teacher-id]');
    if (!option) return;
    const teacher = teachers.find((item) => item.id === option.dataset.teacherId);
    if (!teacher) return;

    selectedTeacherId = teacher.id;
    $('#enroll-teacher').value = teacher.id;
    teacherSearch.value = teacher.full_name;
    teacherOptions.hidden = true;

    if (selectedStudents.has(teacher.id)) {
      selectedStudents.delete(teacher.id);
      renderStudentChecklist();
    }
    updateStudentCount();
  });

  /* ---------------- student checklist ---------------- */

  function visibleStudents() {
    const needle = studentSearch.value.trim().toLowerCase();
    return students.filter((student) => (
      !needle
      || [student.full_name, student.course, student.year_level, student.department]
        .some((value) => String(value || '').toLowerCase().includes(needle))
    ));
  }

  function renderStudentChecklist() {
    const visible = visibleStudents();

    studentChecklist.innerHTML = visible.length
      ? visible.map((student) => `
          <label class="check-row">
            <input type="checkbox" value="${student.id}" ${selectedStudents.has(student.id) ? 'checked' : ''} />
            <span class="check-body">
              <strong>${esc(student.full_name)}</strong>
              <span class="muted small">${esc(student.course || 'No course')}${student.year_level ? ` · ${esc(student.year_level)}` : ''}${student.department ? ` · ${esc(student.department)}` : ''}</span>
            </span>
          </label>`).join('')
      : '<p class="muted panel-pad">No students match your search.</p>';
  }

  function updateStudentCount() {
    const count = [...selectedStudents].filter((id) => id !== selectedTeacherId).length;
    studentCount.textContent = `${count} student${count === 1 ? '' : 's'} selected`;
  }

  studentSearch.addEventListener('input', renderStudentChecklist);

  studentChecklist.addEventListener('change', (event) => {
    const checkbox = event.target.closest('input[type="checkbox"]');
    if (!checkbox) return;
    if (checkbox.checked) selectedStudents.add(checkbox.value);
    else selectedStudents.delete(checkbox.value);
    updateStudentCount();
  });

  $('#enroll-all')?.addEventListener('click', () => {
    visibleStudents().forEach((student) => {
      if (student.id !== selectedTeacherId) selectedStudents.add(student.id);
    });
    renderStudentChecklist();
    updateStudentCount();
  });

  $('#enroll-clear')?.addEventListener('click', () => {
    selectedStudents.clear();
    renderStudentChecklist();
    updateStudentCount();
  });

  /* ---------------- enrollment dialog ---------------- */

  function loadEnrollment(subjectId) {
    const subject = subjects.find((item) => item.id === subjectId);
    const enrollments = subject?.subject_enrollments || [];
    const teacherRow = enrollments.find((row) => row.role === 'teacher');
    const teacher = teacherRow?.people || teachers.find((item) => item.id === teacherRow?.person_id);

    selectedTeacherId = teacherRow?.person_id || teacher?.id || null;
    $('#enroll-teacher').value = selectedTeacherId || '';
    teacherSearch.value = teacher?.full_name || '';

    selectedStudents = new Set(
      enrollments.filter((row) => row.role === 'student').map((row) => row.person_id),
    );

    teacherOptions.hidden = true;
    studentSearch.value = '';
    renderStudentChecklist();
    updateStudentCount();
  }

  function openEnroll(subjectId) {
    if (!subjectId) return;
    currentSubjectId = subjectId;
    fillSelect($('#enroll-subject'), subjects.map((subject) => ({
      value: subject.id,
      label: `${subject.code} · ${subject.name}`,
    })), { selected: subjectId });

    const subject = subjects.find((item) => item.id === subjectId);
    $('#enroll-title').textContent = subject ? `${subject.code} · ${subject.name}` : 'Enrollment';
    showMsg(enrollMessage, '', 'error', 0);
    loadEnrollment(subjectId);
    if (!dialog.open) dialog.showModal();
    window.setTimeout(() => teacherSearch.focus(), 60);
  }

  tableEl.addEventListener('click', async (event) => {
    if (!canManage) return;
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const subject = subjects.find((item) => item.id === button.dataset.id);
    if (!subject) return;

    if (button.dataset.action === 'enroll') openEnroll(subject.id);

    if (button.dataset.action === 'delete') {
      if (!window.confirm(`Delete ${subject.code} · ${subject.name}? Its enrollments and schedules will also be removed.`)) return;
      const { error } = await supabase.from('subjects').delete().eq('id', subject.id);
      if (error) {
        showMsg(msg, error.message, 'error');
        return;
      }
      showMsg(msg, 'Subject deleted.', 'success');
      await loadAll();
    }
  });

  $('#enroll-subject').addEventListener('change', (event) => {
    currentSubjectId = event.target.value;
    const subject = subjects.find((item) => item.id === currentSubjectId);
    $('#enroll-title').textContent = subject ? `${subject.code} · ${subject.name}` : 'Enrollment';
    loadEnrollment(currentSubjectId);
  });

  dialog.querySelectorAll('[data-close]').forEach((button) => {
    button.addEventListener('click', () => dialog.close());
  });

  subjectForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!canManage) return;

    const code = $('#subject-code').value.trim().toUpperCase();
    const name = $('#subject-name').value.trim();
    const department = $('#subject-department').value === 'None'
      ? null
      : $('#subject-department').value;

    if (!code || !name) {
      showMsg(msg, 'Subject code and title are required.', 'error');
      return;
    }

    setBusy(subjectSave, true, 'Saving…');
    const { data, error } = await supabase
      .from('subjects')
      .insert({ code, name, department })
      .select('id')
      .single();
    setBusy(subjectSave, false, 'Save subject');

    if (error) {
      const message = error.code === '23505'
        ? `Subject code "${code}" already exists. Use a different code.`
        : error.message;
      showMsg(msg, message, 'error', 8000);
      return;
    }

    showMsg(msg, 'Subject created. Add its teacher and students now.', 'success');
    subjectForm.reset();
    $('#subject-department').value = 'None';
    await loadAll();
    openEnroll(data.id);
  });

  enrollForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (!currentSubjectId) {
      showMsg(enrollMessage, 'Choose a subject first.', 'error');
      return;
    }
    if (!selectedTeacherId) {
      showMsg(enrollMessage, 'Choose a teacher or dean for this subject.', 'error');
      return;
    }

    const studentIds = [...selectedStudents].filter((id) => id !== selectedTeacherId);

    setBusy(enrollSave, true, 'Saving…');
    const { error } = await supabase.rpc('enroll_subject', {
      p_subject_id: currentSubjectId,
      p_teacher_id: selectedTeacherId,
      p_student_ids: studentIds,
    });
    setBusy(enrollSave, false, 'Save enrollment');

    if (error) {
      showMsg(enrollMessage, error.message, 'error', 9000);
      return;
    }

    showMsg(msg, 'Enrollment saved successfully.', 'success');
    dialog.close();
    await loadAll();
  });

  searchInput.addEventListener('input', renderSubjects);

  loadAll();
}
