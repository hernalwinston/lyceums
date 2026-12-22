import { supabase } from '../config.js';
import { COURSES, DEPARTMENTS, PERSON_TYPES, YEAR_LEVELS } from '../constants.js';
import {
  $, bindRfidCapture, emptyState, esc, fillSelect,
  personTypeBadge, showMsg,
} from '../ui.js';

export function initPeople(shell) {
  const canManage = Boolean(shell?.isAdmin);
  const msg = $('#page-message');
  const form = $('#person-form');
  const formCard = $('#person-form-card');
  const saveBtn = $('#person-save');
  const cancelBtn = $('#person-cancel');
  const formTitle = $('#person-form-title');
  const typeSelect = $('#person-type');
  const deptSelect = $('#person-department');
  const courseSelect = $('#person-course');
  const yearSelect = $('#person-year');
  const uidInput = $('#person-uid');
  const tableEl = $('#people-table');
  const searchInput = $('#people-search');
  const typeFilter = $('#people-type-filter');

  let people = [];
  let editingId = null;

  // Deans get a read-only, department-scoped directory. RLS enforces the
  // same boundary on the server.
  if (!canManage) {
    formCard?.setAttribute('hidden', '');
    const title = $('#people-page-title');
    const lead = $('#people-page-lead');
    const badge = $('#people-scope-badge');
    if (title) title.textContent = 'People directory';
    if (lead) {
      lead.textContent = shell?.isDean
        ? 'Read-only view of the teachers, deans and students within your department.'
        : 'Read-only view of the people you can access.';
    }
    if (badge) badge.textContent = shell?.isDean ? 'Dean · read only' : 'Read only';
  }

  fillSelect(typeSelect, PERSON_TYPES);
  fillSelect(deptSelect, DEPARTMENTS, { selected: 'None' });
  fillSelect(courseSelect, COURSES, { placeholder: 'None' });
  fillSelect(yearSelect, YEAR_LEVELS, { selected: '1st Year' });
  fillSelect(typeFilter, PERSON_TYPES, { placeholder: 'All types' });

  bindRfidCapture({
    button: $('#person-tap'),
    input: uidInput,
    message: msg,
    label: 'Tap card',
  });

  function syncStudentFields() {
    const isStudent = typeSelect.value === 'student';
    document.querySelectorAll('[data-student-only]').forEach((field) => {
      field.hidden = !isStudent;
    });
  }

  typeSelect.addEventListener('change', syncStudentFields);
  syncStudentFields();

  function resetForm() {
    editingId = null;
    form.reset();
    typeSelect.value = 'student';
    deptSelect.value = 'None';
    courseSelect.value = '';
    yearSelect.value = '1st Year';
    uidInput.value = '';
    formTitle.textContent = 'Register a person';
    saveBtn.textContent = 'Save person';
    cancelBtn.hidden = true;
    syncStudentFields();
  }

  cancelBtn?.addEventListener('click', resetForm);

  function cardFor(person) {
    const cards = person.rfid_cards || [];
    return cards.find((card) => card.active) || cards[0] || null;
  }

  function startEdit(person) {
    editingId = person.id;
    $('#person-name').value = person.full_name || '';
    typeSelect.value = person.person_type || 'student';
    deptSelect.value = DEPARTMENTS.includes(person.department) ? person.department : 'None';
    courseSelect.value = person.course || '';
    yearSelect.value = person.year_level || '1st Year';
    $('#person-no').value = person.student_no || '';
    uidInput.value = cardFor(person)?.card_uid || '';
    formTitle.textContent = 'Edit person';
    saveBtn.textContent = 'Update person';
    cancelBtn.hidden = false;
    syncStudentFields();
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function render() {
    const term = searchInput.value.trim().toLowerCase();
    const type = typeFilter.value;
    const totalEl = $('#people-total');
    if (totalEl) totalEl.textContent = `${people.length} ${people.length === 1 ? 'person' : 'people'}`;

    const rows = people.filter((person) => {
      if (type && person.person_type !== type) return false;
      if (!term) return true;
      const card = cardFor(person);
      return [
        person.full_name,
        person.department,
        person.course,
        person.year_level,
        person.student_no,
        card?.card_uid,
      ].some((value) => String(value || '').toLowerCase().includes(term));
    });

    if (!people.length) {
      tableEl.innerHTML = emptyState(
        'No people yet',
        canManage
          ? 'Register your first student, teacher or dean using the form.'
          : 'No people are visible for your account yet.',
      );
      return;
    }

    if (!rows.length) {
      tableEl.innerHTML = emptyState('No matching people', 'Try a different search term or type filter.');
      return;
    }

    tableEl.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Person</th>
              <th>Type</th>
              <th>Department</th>
              <th>Course / Year</th>
              <th>RFID</th>
              <th>Status</th>
              <th class="align-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((person) => {
              const card = cardFor(person);
              return `
                <tr class="${person.active ? '' : 'is-inactive'}">
                  <td>
                    <div class="person-cell">
                      <div>
                        <strong>${esc(person.full_name)}</strong>
                        <span class="muted small">${esc(person.student_no || 'No school ID')}</span>
                      </div>
                    </div>
                  </td>
                  <td>${personTypeBadge(person.person_type)}</td>
                  <td>${esc(person.department || 'None')}</td>
                  <td>${person.person_type === 'student'
                    ? `${esc(person.course || 'No course')}<div class="muted small">${esc(person.year_level || '—')}</div>`
                    : '<span class="muted">—</span>'}</td>
                  <td>${card?.card_uid ? `<code>${esc(card.card_uid)}</code>` : '<span class="muted">Not issued</span>'}</td>
                  <td>${person.active
                    ? '<span class="badge badge-success">Active</span>'
                    : '<span class="badge badge-neutral">Inactive</span>'}</td>
                  <td class="align-right row-actions">
                    ${canManage ? `
                      <button class="btn btn-ghost btn-sm" type="button" data-action="edit" data-id="${person.id}">Edit</button>
                      <button class="btn btn-ghost btn-sm" type="button" data-action="toggle" data-id="${person.id}">
                        ${person.active ? 'Deactivate' : 'Activate'}
                      </button>` : '<span class="muted small">View only</span>'}
                  </td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  }

  async function loadPeople() {
    const { data, error } = await supabase
      .from('people')
      .select('id, full_name, person_type, department, course, year_level, student_no, active, created_at, rfid_cards(id, card_uid, active)')
      .order('created_at', { ascending: false });

    if (error) {
      showMsg(msg, `Could not load people: ${error.message}`, 'error', 9000);
      return;
    }

    people = data || [];
    render();
  }

  async function toggleActive(person) {
    const next = !person.active;
    const { error } = await supabase.from('people').update({ active: next }).eq('id', person.id);
    if (error) {
      showMsg(msg, error.message, 'error');
      return;
    }
    showMsg(msg, `${person.full_name} is now ${next ? 'active' : 'inactive'}.`, 'success');
    await loadPeople();
  }

  tableEl.addEventListener('click', async (event) => {
    if (!canManage) return;
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const person = people.find((item) => item.id === button.dataset.id);
    if (!person) return;

    if (button.dataset.action === 'edit') startEdit(person);
    if (button.dataset.action === 'toggle') await toggleActive(person);
  });

  searchInput.addEventListener('input', render);
  typeFilter.addEventListener('change', render);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!canManage) return;

    const fullName = $('#person-name').value.trim();
    if (!fullName) {
      showMsg(msg, 'Full name is required.', 'error');
      return;
    }

    const personType = typeSelect.value;
    const departmentValue = deptSelect.value;
    const department = !departmentValue || departmentValue === 'None' ? null : departmentValue;
    const course = personType === 'student' ? (courseSelect.value || null) : null;
    const yearLevel = personType === 'student' ? (yearSelect.value || null) : null;
    const studentNo = $('#person-no').value.trim() || null;
    const uid = uidInput.value.trim().toUpperCase();

    const payload = {
      full_name: fullName,
      person_type: personType,
      department,
      course,
      year_level: yearLevel,
      student_no: studentNo,
    };

    saveBtn.disabled = true;
    saveBtn.textContent = editingId ? 'Updating…' : 'Saving…';

    let personId = editingId;

    if (editingId) {
      const { error } = await supabase.from('people').update(payload).eq('id', editingId);
      if (error) {
        showMsg(msg, error.message, 'error');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Update person';
        return;
      }
    } else {
      const { data, error } = await supabase
        .from('people')
        .insert(payload)
        .select('id')
        .single();

      if (error) {
        showMsg(msg, error.message, 'error');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save person';
        return;
      }
      personId = data.id;
    }

    if (uid) {
      const { data: existingCard, error: cardLookupError } = await supabase
        .from('rfid_cards')
        .select('id')
        .eq('person_id', personId)
        .limit(1)
        .maybeSingle();

      if (cardLookupError) {
        showMsg(msg, cardLookupError.message, 'error');
        saveBtn.disabled = false;
        saveBtn.textContent = editingId ? 'Update person' : 'Save person';
        return;
      }

      const cardResult = existingCard
        ? await supabase.from('rfid_cards').update({ card_uid: uid, active: true }).eq('id', existingCard.id)
        : await supabase.from('rfid_cards').insert({ card_uid: uid, person_id: personId });

      if (cardResult.error) {
        if (!editingId) {
          await supabase.from('people').delete().eq('id', personId);
        }
        const message = cardResult.error.code === '23505'
          ? `RFID card "${uid}" is already linked to another person.`
          : `RFID card error: ${cardResult.error.message}`;
        showMsg(msg, message, 'error', 9000);
        saveBtn.disabled = false;
        saveBtn.textContent = editingId ? 'Update person' : 'Save person';
        return;
      }

      if (existingCard) {
        await supabase
          .from('rfid_cards')
          .update({ active: false })
          .eq('person_id', personId)
          .neq('id', existingCard.id);
      }
    }

    showMsg(msg, editingId ? 'Person updated successfully.' : 'Person registered successfully.', 'success');
    resetForm();
    await loadPeople();
  });

  loadPeople();
}
