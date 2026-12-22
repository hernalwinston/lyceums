import { supabase } from './config.js';
import {
  DAY_LABELS, PERSON_TYPE_LABELS, ROLE_LABELS, ROLE_TONES, normalizeRole,
} from './constants.js';

/* ---------------- small DOM / formatting helpers ---------------- */

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

export function showMsg(el, text, type = 'error', timeout = 5000) {
  if (!el) return;
  el.textContent = text || '';
  el.className = text ? `message is-${type}` : 'message';
  if (text && timeout) {
    window.clearTimeout(el.__msgTimer);
    el.__msgTimer = window.setTimeout(() => {
      el.textContent = '';
      el.className = 'message';
    }, timeout);
  }
}

export function setBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.disabled = true;
    button.textContent = label || 'Working…';
  } else {
    button.disabled = false;
    button.textContent = button.dataset.label || label || button.textContent;
  }
}

function selectOption(option) {
  if (!option || typeof option !== 'object') {
    return { value: String(option ?? ''), label: String(option ?? '') };
  }

  const value = option.value ?? option.id ?? '';

  if (option.label != null) {
    return { value: String(value), label: String(option.label) };
  }

  // Raw database rows: prefer "CODE · Name", then a person/entity name.
  const parts = [option.code, option.name].filter(Boolean);
  const label = parts.length
    ? parts.join(' · ')
    : (option.full_name ?? option.name ?? option.email ?? value);

  return { value: String(value), label: String(label) };
}

export function fillSelect(select, options, { placeholder = '', selected = '' } = {}) {
  if (!select) return;
  const items = (options || []).filter(Boolean).map(selectOption);

  select.innerHTML = [
    placeholder ? `<option value="">${esc(placeholder)}</option>` : '',
    ...items.map((option) => `<option value="${esc(option.value)}">${esc(option.label)}</option>`),
  ].join('');

  if (selected !== undefined && selected !== null && selected !== '') {
    select.value = String(selected);
  }
}

export function dayLabel(day) {
  return DAY_LABELS[Number(day)] || '—';
}

export function timeLabel(value) {
  if (!value) return '—';
  const [hours, minutes] = String(value).split(':').map(Number);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return esc(value);
  const suffix = hours >= 12 ? 'PM' : 'AM';
  const hour = hours % 12 || 12;
  return `${hour}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

export function dateTimeLabel(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-PH', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return String(iso);
  }
}

export function dateLabel(date) {
  if (!date) return '—';
  try {
    return new Date(`${date}T00:00:00+08:00`).toLocaleDateString('en-PH', {
      timeZone: 'Asia/Manila',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return String(date);
  }
}

/* Manila time is used everywhere so the device and dashboard agree. */
export function manilaParts(date = new Date()) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const iso = shifted.toISOString();
  return {
    date: iso.slice(0, 10),
    time: iso.slice(11, 19),
    weekday: shifted.getUTCDay(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

export function dayRangeISO(date) {
  const start = new Date(`${date}T00:00:00+08:00`);
  return {
    start: start.toISOString(),
    end: new Date(start.getTime() + 24 * 60 * 60 * 1000).toISOString(),
  };
}

export function badge(text, tone = 'neutral') {
  return `<span class="badge badge-${esc(tone)}">${esc(text)}</span>`;
}

export function personTypeBadge(type) {
  const tone = type === 'teacher' ? 'success' : type === 'dean' ? 'warn' : 'info';
  return badge(PERSON_TYPE_LABELS[type] || type || 'Person', tone);
}

export function roleBadge(role) {
  const key = normalizeRole(role);
  return badge(ROLE_LABELS[key] || key, ROLE_TONES[key] || 'neutral');
}

export function recordTypeBadge(type) {
  return badge(type === 'out' ? 'Time out' : 'Time in', type === 'out' ? 'info' : 'success');
}

export function emptyState(title, text) {
  return `
    <div class="empty-state">
      <strong>${esc(title)}</strong>
      <p class="muted">${esc(text)}</p>
    </div>`;
}

/* ---------------- printable documents ---------------- */

const PRINT_STYLES = `
  @page { size: A4 portrait; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    color: #1b2130;
    font-family: "Segoe UI", Arial, sans-serif;
    font-size: 11pt;
    line-height: 1.5;
  }
  h1, h2, h3 { margin: 0 0 6px; font-family: Georgia, "Times New Roman", serif; }
  h1 { font-size: 18pt; text-align: center; text-transform: uppercase; letter-spacing: .04em; }
  h2 { font-size: 13pt; }
  p { margin: 0 0 8px; }
  .print-brand { display: flex; align-items: center; gap: 14px; padding-bottom: 10px; border-bottom: 3px double #8a1111; }
  .print-brand img { width: 64px; height: 64px; object-fit: contain; }
  .print-brand strong { display: block; color: #8a1111; font-family: Georgia, "Times New Roman", serif; font-size: 17pt; }
  .print-brand span { display: block; color: #566173; font-size: 9pt; }
  .print-heading { margin: 18px 0 12px; text-align: center; }
  .print-heading p { color: #566173; }
  .print-meta { display: flex; flex-wrap: wrap; gap: 6px 22px; margin-bottom: 14px; padding: 9px 12px; border: 1px solid #e1e5ea; border-radius: 6px; background: #fcfcfd; font-size: 9.5pt; }
  .print-meta strong { color: #344054; text-transform: uppercase; letter-spacing: .06em; font-size: 8pt; }
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  th { padding: 7px 8px; border: 1px solid #d9baba; background: #f8eaea; color: #5f2727; text-align: left; text-transform: uppercase; letter-spacing: .05em; font-size: 8pt; }
  td { padding: 7px 8px; border: 1px solid #e4e7ec; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #fdfafa; }
  .print-foot { display: flex; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-top: 18px; padding-top: 8px; border-top: 1px solid #e1e5ea; color: #566173; font-size: 8pt; }
  .print-signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 44px; margin-top: 28px; }
  .print-signatures > div { padding-top: 7px; border-top: 1px solid #344054; text-align: center; font-size: 9pt; }
  .print-signatures span { display: block; color: #566173; text-transform: uppercase; letter-spacing: .08em; font-size: 7.5pt; }
  .print-signatures strong { display: block; margin-top: 2px; }
  .align-right { text-align: right; }
`;

export function printDocument(title, bodyHtml) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
  document.body.appendChild(frame);

  const doc = frame.contentWindow.document;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_STYLES}</style></head><body>${bodyHtml}</body></html>`);
  doc.close();

  let printed = false;
  const run = () => {
    if (printed) return;
    printed = true;
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch {
      window.print();
    }
    window.setTimeout(() => frame.remove(), 1200);
  };

  if (doc.readyState === 'complete') {
    window.setTimeout(run, 150);
  } else {
    frame.onload = () => window.setTimeout(run, 150);
  }
}

export function printHeader({ title, subtitle, meta = [], generatedLabel = '' }) {
  return `
    <header class="print-brand">
      <img src="assets/images/LA.png" alt="Lyceum of Aparri seal" />
      <div>
        <strong>Lyceum of Aparri</strong>
        <span>Smart RFID Attendance System · Aparri, Cagayan, Philippines</span>
      </div>
    </header>
    <div class="print-heading">
      <h1>${esc(title)}</h1>
      ${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
    </div>
    ${meta.length ? `<div class="print-meta">${meta.map((item) => `
      <span><strong>${esc(item.label)}</strong><br />${esc(item.value)}</span>`).join('')}</div>` : ''}
    ${generatedLabel ? `<p style="color:#566173;font-size:8.5pt;text-align:right;">Generated ${esc(generatedLabel)}</p>` : ''}`;
}

export function printTable(columns, rows) {
  if (!rows.length) {
    return '<p style="padding:18px;text-align:center;color:#566173;">No records found for the selected filters.</p>';
  }
  return `
    <table>
      <thead>
        <tr>${columns.map((column) => `<th class="${column.align === 'right' ? 'align-right' : ''}">${esc(column.label)}</th>`).join('')}</tr>
      </thead>
      <tbody>
        ${rows.map((row) => `<tr>${columns.map((column) => `<td class="${column.align === 'right' ? 'align-right' : ''}">${esc(row[column.key] ?? '—')}</td>`).join('')}</tr>`).join('')}
      </tbody>
    </table>`;
}


/* ---------------- app shell ---------------- */

export const NAV = [
  {
    id: 'overview', href: 'dashboard.html', label: 'Overview', section: 'Workspace',
    roles: ['admin', 'dean', 'teacher', 'user'],
  },
  {
    id: 'accounts', href: 'accounts.html', label: 'Accounts', section: 'Administration',
    roles: ['admin'],
  },
  {
    id: 'people', href: 'people.html', label: 'People', section: 'Administration',
    roles: ['admin', 'dean'],
  },
  {
    id: 'subjects', href: 'subjects.html', label: 'Subjects & Enroll', section: 'Administration',
    roles: ['admin', 'dean'],
  },
  {
    id: 'schedules', href: 'schedules.html', label: 'Schedules', section: 'Academics',
    roles: ['admin', 'dean', 'teacher', 'user'],
  },
  {
    id: 'attendance', href: 'attendance.html', label: 'Attendance', section: 'Academics',
    roles: ['admin', 'dean', 'teacher', 'user'],
  },
  {
    id: 'rosters', href: 'rosters.html', label: 'Class Rosters', section: 'Academics',
    roles: ['admin', 'dean', 'teacher', 'user'],
  },
  {
    id: 'reports', href: 'reports.html', label: 'Reports', section: 'Academics',
    roles: ['admin', 'dean', 'teacher', 'user'],
  },
];

export const PAGE_ACCESS = Object.fromEntries(NAV.map((item) => [item.id, item.roles]));

export function navForRole(role) {
  const key = normalizeRole(role);
  return NAV.filter((item) => item.roles.includes(key));
}

export function canAccessPage(page, role) {
  return (PAGE_ACCESS[page] || []).includes(normalizeRole(role));
}

export async function mountShell(active) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    window.location.replace('index.html');
    return null;
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, full_name, role, email, department, person_id, active')
    .eq('id', session.user.id)
    .maybeSingle();

  if (profileError) {
    console.warn('[shell] profile lookup failed', profileError.message);
  }

  // Disabled accounts are signed out before any page renders.
  if (profile && profile.active === false) {
    await supabase.auth.signOut();
    window.location.replace('index.html?inactive=1');
    return null;
  }

  const role = normalizeRole(profile?.role);
  const name = profile?.full_name || session.user.email?.split('@')[0] || 'Account';
  const email = profile?.email || session.user.email || '';
  const department = profile?.department || '';
  const isAdmin = role === 'admin';
  const isDean = role === 'dean';
  const isTeacher = role === 'teacher' || role === 'user';
  const activeItem = NAV.find((item) => item.id === active);
  const visibleNav = navForRole(role);

  const sidebar = document.getElementById('sidebar');
  const topbar = document.getElementById('topbar');

  if (sidebar) {
    let lastSection = '';
    const navMarkup = visibleNav.map((item) => {
      const section = item.section !== lastSection
        ? `<span class="nav-section-label">${esc(item.section)}</span>`
        : '';
      lastSection = item.section;
      return `${section}
        <a class="nav-item ${item.id === active ? 'is-active' : ''}" href="${item.href}"
           ${item.id === active ? 'aria-current="page"' : ''}>
          <span>${esc(item.label)}</span>
        </a>`;
    }).join('');

    sidebar.innerHTML = `
      <div class="sidebar-brand">
        <img class="brand-logo" src="assets/images/LA.png" alt="" />
        <div class="sidebar-brand-text">
          <strong>Lyceum of Aparri</strong>
          <small>RFID Attendance</small>
        </div>
      </div>
      <nav class="sidebar-nav" aria-label="Main navigation">
        ${navMarkup}
      </nav>
      <div class="sidebar-foot">
        <div class="user-chip">
          <div class="user-meta">
            <strong>${esc(name)}</strong>
            <span>${esc(ROLE_LABELS[role])}${department ? ` · ${esc(department)}` : ''}</span>
          </div>
        </div>
        <button id="logout-btn" class="btn btn-ghost btn-block" type="button">Log out</button>
      </div>`;
  }

  if (topbar) {
    topbar.innerHTML = `
      <div class="topbar-left">
        <button id="sidebar-toggle" class="btn btn-ghost btn-sm sidebar-toggle" type="button" aria-label="Open navigation">Menu</button>
        <div class="topbar-title">
          <span>Lyceum of Aparri · RFID</span>
          <strong>${esc(activeItem?.label || 'Dashboard')}</strong>
        </div>
      </div>
      <div class="topbar-right">
        ${roleBadge(role)}
        <span class="pill" title="${esc(email)}">${esc(email)}</span>
      </div>`;
  }

  let backdrop = document.getElementById('sidebar-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'sidebar-backdrop';
    backdrop.className = 'sidebar-backdrop';
    backdrop.hidden = true;
    document.body.appendChild(backdrop);
  }

  const closeSidebar = () => {
    sidebar?.classList.remove('open');
    backdrop.hidden = true;
  };

  document.getElementById('sidebar-toggle')?.addEventListener('click', () => {
    if (!sidebar) return;
    const open = sidebar.classList.toggle('open');
    backdrop.hidden = !open;
  });
  backdrop.addEventListener('click', closeSidebar);

  document.getElementById('logout-btn')?.addEventListener('click', async () => {
    await supabase.auth.signOut();
    window.location.replace('index.html');
  });

  const page = document.querySelector('.page');
  const addNotice = (text, tone = 'warning') => {
    if (!page) return;
    const notice = document.createElement('p');
    notice.className = `message is-${tone}`;
    notice.textContent = text;
    page.prepend(notice);
  };

  if (role === 'user') {
    addNotice('This account has no staff role assigned yet. Ask an administrator to set it to Administrator, Dean, or Teacher in Accounts.');
  } else if (role === 'teacher' && !profile?.person_id) {
    // Deans are scoped by department, so a staff link is optional for them;
    // teachers need the link to see their own classes.
    addNotice('This account is not linked to a staff record. Ask an administrator to link it in Accounts so your classes and attendance appear here.');
  }

  return {
    session,
    profile: {
      ...(profile || {}),
      id: profile?.id || session.user.id,
      full_name: name,
      email,
      department,
      role,
      active: profile?.active !== false,
    },
    role,
    isAdmin,
    isDean,
    isTeacher,
    canManageSchedules: isAdmin || isDean,
    canManagePeople: isAdmin,
    canManageSubjects: isAdmin,
  };
}

/* ---------------- shared RFID capture flow ---------------- */

export function bindRfidCapture({ button, input, message, label = 'Tap card', onCaptured }) {
  if (!button || !input) return;

  let poll = null;
  let elapsed = 0;

  const reset = (text = label) => {
    button.disabled = false;
    button.textContent = text;
  };

  button.addEventListener('click', async () => {
    if (poll) {
      window.clearInterval(poll);
      poll = null;
    }

    input.value = '';
    button.disabled = true;
    button.textContent = 'Waiting…';
    elapsed = 0;

    const expiresAt = new Date(Date.now() + 60000).toISOString();
    const { error } = await supabase
      .from('system_state')
      .update({
        registration_armed: true,
        registration_expires_at: expiresAt,
        registration_uid: null,
      })
      .eq('id', 1);

    if (error) {
      showMsg(message, error.message, 'error');
      reset();
      return;
    }

    showMsg(message, 'Ready — tap the RFID card on the reader now.', 'success', 6000);

    poll = window.setInterval(async () => {
      elapsed += 1500;

      const { data } = await supabase
        .from('system_state')
        .select('registration_uid')
        .eq('id', 1)
        .maybeSingle();

      if (data?.registration_uid) {
        window.clearInterval(poll);
        poll = null;
        input.value = data.registration_uid.toUpperCase();

        await supabase
          .from('system_state')
          .update({
            registration_armed: false,
            registration_uid: null,
            registration_expires_at: null,
          })
          .eq('id', 1);

        reset('Captured');
        onCaptured?.(input.value);
        showMsg(message, `Card captured: ${input.value}`, 'success');
        return;
      }

      if (elapsed >= 60000) {
        window.clearInterval(poll);
        poll = null;
        await supabase.from('system_state').update({ registration_armed: false }).eq('id', 1);
        reset();
        showMsg(message, 'No card detected. Try again.', 'error');
      }
    }, 1500);
  });
}
