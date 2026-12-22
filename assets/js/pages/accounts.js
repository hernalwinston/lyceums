import { supabase } from '../config.js';
import {
  ACCOUNT_ROLES, DEPARTMENTS, ROLE_LABELS, ROLE_TONES, normalizeRole,
} from '../constants.js';
import {
  $, badge, dateTimeLabel, emptyState, esc, fillSelect, roleBadge, setBusy, showMsg,
} from '../ui.js';

const ROLE_FILTER = [
  ...ACCOUNT_ROLES,
  { value: 'user', label: 'Unassigned (legacy)' },
];

export function initAccounts(shell) {
  const msg = $('#page-message');
  const form = $('#account-form');
  const formCard = $('#account-form-card');
  const formTitle = $('#account-form-title');
  const saveBtn = $('#account-save');
  const cancelBtn = $('#account-cancel');
  const idInput = $('#account-id');
  const nameInput = $('#account-name');
  const emailInput = $('#account-email');
  const passwordInput = $('#account-password');
  const passwordLabel = $('#account-password-label');
  const passwordHint = $('#account-password-hint');
  const roleSelect = $('#account-role');
  const departmentField = $('#account-department-field');
  const departmentSelect = $('#account-department');
  const departmentHint = $('#account-department-hint');
  const personField = $('#account-person-field');
  const personSelect = $('#account-person');
  const personHint = $('#account-person-hint');
  const tableEl = $('#accounts-table');
  const searchInput = $('#accounts-search');
  const roleFilter = $('#accounts-role-filter');
  const statusFilter = $('#accounts-status-filter');

  const selfId = shell?.profile?.id || null;
  let accounts = [];
  let staff = [];
  let editingId = null;

  fillSelect(roleSelect, ACCOUNT_ROLES, { selected: 'teacher' });
  fillSelect(roleFilter, ROLE_FILTER, { placeholder: 'All roles' });
  fillSelect(departmentSelect, DEPARTMENTS, { selected: 'None' });

  function isSelf(account) {
    return Boolean(selfId && account.id === selfId);
  }

  function linkedPerson(account) {
    if (!account.person_id) return null;
    return staff.find((person) => person.id === account.person_id) || null;
  }

  function roleTitle(account) {
    return ROLE_LABELS[normalizeRole(account.role)] || 'Unassigned';
  }

  function syncRoleFields() {
    const role = roleSelect.value;
    const isAdmin = role === 'admin';

    departmentField.hidden = isAdmin;
    personField.hidden = isAdmin;

    if (isAdmin) {
      departmentSelect.value = 'None';
      personSelect.value = '';
      departmentHint.textContent = 'Administrators can monitor the whole school.';
      personHint.textContent = 'Administrator accounts do not need a staff record.';
    } else if (role === 'dean') {
      departmentHint.textContent = 'Deans only see teachers, subjects, schedules and reports in their department. Choose None for school-wide monitoring.';
      personHint.textContent = editingId
        ? 'Keep the linked dean/teacher record, or choose another one. Leaving this blank unlinks the account.'
        : 'Link this dean to an existing dean/teacher record, or leave blank to create one automatically.';
    } else {
      departmentHint.textContent = 'Teachers see only their own classes, rosters and reports.';
      personHint.textContent = editingId
        ? 'Keep the linked teacher record, or choose another one. Leaving this blank unlinks the account.'
        : 'Link this teacher to an existing teacher record, or leave blank to create one automatically.';
    }
  }

  function renderPersonOptions(selectedId = '', role = roleSelect.value) {
    if (!personSelect) return;

    if (role === 'admin') {
      personSelect.innerHTML = '<option value="">No staff record needed</option>';
      return;
    }

    // A person can only be linked to one account.
    const linked = new Map(
      accounts
        .filter((account) => account.person_id && account.id !== editingId)
        .map((account) => [account.person_id, account]),
    );

    const candidates = staff
      .filter((person) => !linked.has(person.id) || person.id === selectedId)
      .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)));

    const options = [
      `<option value="">${editingId ? 'No staff record (unlinks this account)' : 'Create a new staff record automatically'}</option>`,
      ...candidates.map((person) => {
        const type = person.person_type === 'dean' ? 'Dean' : 'Teacher';
        const status = person.active === false ? ' · inactive' : '';
        return `<option value="${esc(person.id)}" ${person.id === selectedId ? 'selected' : ''}>
          ${esc(person.full_name)} — ${type}${person.department ? ` · ${esc(person.department)}` : ''}${status}
        </option>`;
      }),
    ];

    personSelect.innerHTML = options.join('');

    if (selectedId && !candidates.some((person) => person.id === selectedId)) {
      const current = staff.find((person) => person.id === selectedId);
      if (current) {
        personSelect.insertAdjacentHTML(
          'beforeend',
          `<option value="${esc(current.id)}" selected>${esc(current.full_name)} (linked)</option>`,
        );
      }
    }
  }

  function resetForm() {
    editingId = null;
    form.reset();
    idInput.value = '';
    roleSelect.value = 'teacher';
    departmentSelect.value = 'None';
    emailInput.disabled = false;
    passwordInput.required = true;
    passwordInput.placeholder = 'At least 8 characters';
    passwordLabel.textContent = 'Temporary password';
    passwordHint.textContent = 'Share this password privately. The account can change it later.';
    formTitle.textContent = 'Create an account';
    saveBtn.textContent = 'Create account';
    cancelBtn.hidden = true;
    syncRoleFields();
    renderPersonOptions('', 'teacher');
  }

  function startEdit(account) {
    editingId = account.id;
    idInput.value = account.id;
    nameInput.value = account.full_name || '';
    emailInput.value = account.email || '';
    emailInput.disabled = true;
    passwordInput.value = '';
    passwordInput.required = false;
    passwordInput.placeholder = 'Leave blank to keep the current password';
    passwordLabel.textContent = 'Reset password';
    passwordHint.textContent = 'Leave this blank unless you want to set a new password now.';
    roleSelect.value = normalizeRole(account.role) === 'user' ? 'teacher' : normalizeRole(account.role);
    departmentSelect.value = DEPARTMENTS.includes(account.department) ? account.department : 'None';
    formTitle.textContent = `Edit ${account.full_name || account.email}`;
    saveBtn.textContent = 'Update account';
    cancelBtn.hidden = false;
    syncRoleFields();
    renderPersonOptions(account.person_id || '', normalizeRole(account.role));
    formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    nameInput.focus({ preventScroll: true });
  }

  function renderStats() {
    const active = accounts.filter((account) => account.active !== false);
    const admins = accounts.filter((account) => normalizeRole(account.role) === 'admin');
    const deans = accounts.filter((account) => normalizeRole(account.role) === 'dean');
    const teachers = accounts.filter((account) => ['teacher', 'user'].includes(normalizeRole(account.role)));
    const unlinked = accounts.filter((account) => (
      normalizeRole(account.role) !== 'admin' && !account.person_id
    ));

    const stats = [
      { label: 'All accounts', value: accounts.length, hint: 'admin, dean and teacher sign-ins' },
      { label: 'Active', value: active.length, hint: 'can sign in now' },
      { label: 'Administrators', value: admins.length, hint: 'full school access' },
      { label: 'Deans', value: deans.length, hint: 'department monitoring' },
      { label: 'Teachers', value: teachers.length, hint: 'own classes only' },
      { label: 'Not linked', value: unlinked.length, hint: 'need a staff record' },
    ];

    $('#account-stats').innerHTML = stats.map((stat) => `
      <article class="stat-card">
        <div>
          <span class="stat-label">${esc(stat.label)}</span>
          <strong class="stat-value">${esc(stat.value)}</strong>
          <span class="stat-hint">${esc(stat.hint)}</span>
        </div>
      </article>`).join('');
  }

  function renderTable() {
    const term = searchInput.value.trim().toLowerCase();
    const role = roleFilter.value;
    const status = statusFilter.value;

    const rows = accounts.filter((account) => {
      const accountRole = normalizeRole(account.role);
      if (role && accountRole !== role) return false;
      if (status === 'active' && account.active === false) return false;
      if (status === 'inactive' && account.active !== false) return false;
      if (status === 'unlinked' && (accountRole === 'admin' || account.person_id)) return false;
      if (!term) return true;
      return [account.full_name, account.email, account.department, roleTitle(account)]
        .some((value) => String(value || '').toLowerCase().includes(term));
    });

    const totalEl = $('#accounts-total');
    if (totalEl) totalEl.textContent = `${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'}`;

    if (!accounts.length) {
      tableEl.innerHTML = emptyState('No accounts yet', 'Create the first administrator, dean or teacher account using the form above.');
      return;
    }

    if (!rows.length) {
      tableEl.innerHTML = emptyState('No matching accounts', 'Try a different search term, role or status.');
      return;
    }

    tableEl.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Account</th>
              <th>Role</th>
              <th>Department</th>
              <th>Staff record</th>
              <th>Status</th>
              <th>Created</th>
              <th class="align-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((account) => {
              const person = linkedPerson(account);
              const accountRole = normalizeRole(account.role);
              return `
                <tr class="${account.active === false ? 'is-inactive' : ''}">
                  <td>
                    <div class="person-cell">
                      <div>
                        <strong>${esc(account.full_name || 'Unnamed account')}${isSelf(account) ? ' <span class="badge badge-info">You</span>' : ''}</strong>
                        <span class="muted small">${esc(account.email || 'No email')}</span>
                      </div>
                    </div>
                  </td>
                  <td>${roleBadge(account.role)}</td>
                  <td>${esc(account.department || (accountRole === 'admin' ? 'Whole school' : 'None'))}</td>
                  <td>${accountRole === 'admin'
                    ? '<span class="muted">Not required</span>'
                    : person
                      ? `<div class="person-cell compact"><span>${esc(person.full_name)}</span>${badge(person.person_type === 'dean' ? 'Dean' : 'Teacher', person.person_type === 'dean' ? 'warn' : 'success')}</div>`
                      : '<span class="badge badge-warning">Not linked</span>'}</td>
                  <td>${account.active === false
                    ? '<span class="badge badge-neutral">Disabled</span>'
                    : '<span class="badge badge-success">Active</span>'}</td>
                  <td><span class="muted small">${esc(dateTimeLabel(account.created_at))}</span></td>
                  <td class="align-right row-actions">
                    <button class="btn btn-ghost btn-sm" type="button" data-action="edit" data-id="${account.id}">Edit</button>
                    <button class="btn btn-ghost btn-sm" type="button" data-action="password" data-id="${account.id}">Password</button>
                    <button class="btn btn-ghost btn-sm" type="button" data-action="toggle" data-id="${account.id}" ${isSelf(account) ? 'disabled title="You cannot disable your own account"' : ''}>
                      ${account.active === false ? 'Enable' : 'Disable'}
                    </button>
                    <button class="btn btn-danger btn-sm" type="button" data-action="delete" data-id="${account.id}" ${isSelf(account) ? 'disabled title="You cannot delete your own account"' : ''}>Delete</button>
                  </td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  }

  function render() {
    renderStats();
    renderTable();
  }

  async function loadAll() {
    const [profileRes, peopleRes] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, email, role, department, person_id, active, created_at')
        .order('created_at', { ascending: true }),
      supabase
        .from('people')
        .select('id, full_name, person_type, department, active')
        .in('person_type', ['teacher', 'dean'])
        .order('full_name'),
    ]);

    const firstError = [profileRes.error, peopleRes.error].find(Boolean);
    if (firstError) {
      showMsg(msg, `Could not load accounts: ${firstError.message}. Did you run the updated schema.sql?`, 'error', 12000);
      return;
    }

    accounts = profileRes.data || [];
    staff = peopleRes.data || [];

    render();
    renderPersonOptions(personSelect.value, roleSelect.value);
  }

  tableEl.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const account = accounts.find((item) => item.id === button.dataset.id);
    if (!account) return;

    const action = button.dataset.action;

    if (action === 'edit') {
      startEdit(account);
      return;
    }

    if (action === 'password') {
      const next = window.prompt(`Enter a new password for ${account.email}.\nAt least 8 characters.`);
      if (next === null) return;
      if (next.length < 8) {
        showMsg(msg, 'The password must be at least 8 characters long.', 'error');
        return;
      }

      setBusy(button, true, 'Saving…');
      const { error } = await supabase.rpc('admin_set_account_password', {
        p_profile_id: account.id,
        p_password: next,
      });
      setBusy(button, false);

      if (error) {
        showMsg(msg, error.message, 'error', 9000);
        return;
      }
      showMsg(msg, `Password updated for ${account.email}. Share it privately.`, 'success', 8000);
      return;
    }

    if (action === 'toggle') {
      const nextActive = account.active === false;
      if (!nextActive && !window.confirm(`Disable ${account.email}? They will be signed out and cannot sign in until re-enabled.`)) return;

      setBusy(button, true, 'Saving…');
      const { error } = await supabase.rpc('admin_update_account', {
        p_profile_id: account.id,
        p_full_name: account.full_name,
        p_role: normalizeRole(account.role),
        p_department: account.department || null,
        p_person_id: account.person_id || null,
        p_active: nextActive,
      });
      setBusy(button, false);

      if (error) {
        showMsg(msg, error.message, 'error', 9000);
        return;
      }
      showMsg(msg, `${account.email} is now ${nextActive ? 'active' : 'disabled'}.`, 'success');
      await loadAll();
      return;
    }

    if (action === 'delete') {
      if (!window.confirm(`Delete the account ${account.email}?\n\nThe linked teacher/dean record and attendance history are kept.`)) return;

      setBusy(button, true, 'Deleting…');
      const { error } = await supabase.rpc('admin_delete_account', { p_profile_id: account.id });
      setBusy(button, false);

      if (error) {
        showMsg(msg, error.message, 'error', 9000);
        return;
      }
      showMsg(msg, `Account ${account.email} deleted.`, 'success');
      if (editingId === account.id) resetForm();
      await loadAll();
    }
  });

  roleSelect.addEventListener('change', () => {
    syncRoleFields();
    renderPersonOptions('', roleSelect.value);
  });

  searchInput.addEventListener('input', renderTable);
  roleFilter.addEventListener('change', renderTable);
  statusFilter.addEventListener('change', renderTable);
  cancelBtn.addEventListener('click', resetForm);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const fullName = nameInput.value.trim();
    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;
    const role = roleSelect.value;
    const departmentValue = departmentSelect.value;
    const department = role === 'admin' || !departmentValue || departmentValue === 'None'
      ? null
      : departmentValue;
    const personId = role === 'admin' ? null : (personSelect.value || null);

    if (!fullName) {
      showMsg(msg, 'Full name is required.', 'error');
      return;
    }
    if (!email || !email.includes('@')) {
      showMsg(msg, 'A valid email address is required.', 'error');
      return;
    }
    if (!editingId && password.length < 8) {
      showMsg(msg, 'Set a temporary password with at least 8 characters.', 'error');
      return;
    }
    if (editingId && password && password.length < 8) {
      showMsg(msg, 'The new password must be at least 8 characters.', 'error');
      return;
    }

    setBusy(saveBtn, true, editingId ? 'Updating…' : 'Creating…');

    let result;

    if (editingId) {
      const current = accounts.find((account) => account.id === editingId);
      result = await supabase.rpc('admin_update_account', {
        p_profile_id: editingId,
        p_full_name: fullName,
        p_role: role,
        p_department: department,
        p_person_id: personId,
        // Editing details must not silently re-enable a disabled account;
        // enabling is an explicit action from the table.
        p_active: current ? current.active !== false : true,
      });

      if (!result.error && password) {
        const passwordResult = await supabase.rpc('admin_set_account_password', {
          p_profile_id: editingId,
          p_password: password,
        });
        if (passwordResult.error) result = passwordResult;
      }
    } else {
      result = await supabase.rpc('admin_create_account', {
        p_email: email,
        p_password: password,
        p_full_name: fullName,
        p_role: role,
        p_department: department,
        p_person_id: personId,
      });
    }

    setBusy(saveBtn, false);

    if (result.error) {
      showMsg(msg, result.error.message, 'error', 12000);
      return;
    }

    showMsg(
      msg,
      editingId
        ? 'Account updated successfully.'
        : `Account created for ${email}. Share the password with the account owner privately.`,
      'success',
      9000,
    );
    resetForm();
    await loadAll();
  });

  resetForm();
  loadAll();
}
