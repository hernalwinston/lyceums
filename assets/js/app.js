import { supabase } from './config.js';
import { canAccessPage, mountShell } from './ui.js';
import { initOverview } from './pages/overview.js';
import { initAccounts } from './pages/accounts.js';
import { initPeople } from './pages/people.js';
import { initSubjects } from './pages/subjects.js';
import { initSchedules } from './pages/schedules.js';
import { initAttendance } from './pages/attendance.js';
import { initRosters } from './pages/rosters.js';
import { initReports } from './pages/reports.js';

/* ================= AUTHENTICATION (index.html) ================= */
function initAuth() {
  const msg = document.querySelector('#auth-message');
  const form = document.querySelector('#login-form');
  const emailInput = document.querySelector('#login-email');
  const button = document.querySelector('#login-btn');

  const params = new URLSearchParams(window.location.search);
  if (params.get('inactive') === '1') {
    msg.textContent = 'That account has been disabled. Ask an administrator to re-enable it.';
    msg.className = 'message is-error';
  } else if (params.get('setup') === '1') {
    msg.textContent = 'Account created. Sign in with the email and password your administrator gave you.';
    msg.className = 'message is-success';
  }

  supabase.auth.getSession().then(({ data: { session } }) => {
    if (session) window.location.replace('dashboard.html');
  });

  // Remember the last email used on this device (never the password).
  try {
    const savedEmail = localStorage.getItem('lyceum.rfid.lastEmail');
    if (savedEmail && emailInput) emailInput.value = savedEmail;
  } catch {
    /* storage can be unavailable in private mode */
  }

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!emailInput || !emailInput.value.trim()) {
      msg.textContent = 'Enter your email address.';
      msg.className = 'message is-error';
      emailInput?.focus();
      return;
    }

    button.textContent = 'Signing in…';
    button.disabled = true;

    const email = emailInput.value.trim();
    const password = document.querySelector('#login-password').value;
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      msg.textContent = error.message === 'Invalid login credentials'
        ? 'Incorrect email or password. Please try again.'
        : error.message;
      msg.className = 'message is-error';
      button.textContent = 'Sign in';
      button.disabled = false;
      return;
    }

    // Verify the account is active before letting it into the dashboard.
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, active')
      .eq('id', data.user.id)
      .maybeSingle();

    if (profile && profile.active === false) {
      await supabase.auth.signOut();
      msg.textContent = 'That account has been disabled. Ask an administrator to re-enable it.';
      msg.className = 'message is-error';
      button.textContent = 'Sign in';
      button.disabled = false;
      return;
    }

    try {
      localStorage.setItem('lyceum.rfid.lastEmail', email);
    } catch {
      /* ignore */
    }

    window.location.replace('dashboard.html');
  });

  document.querySelectorAll('[data-toggle-password]').forEach((toggle) => {
    toggle.addEventListener('click', () => {
      const input = document.getElementById(toggle.dataset.togglePassword);
      if (!input) return;

      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', String(show));
      toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      toggle.title = show ? 'Hide password' : 'Show password';
      input.focus({ preventScroll: true });
      input.setSelectionRange?.(input.value.length, input.value.length);
    });
  });
}

/* ================= ROLE-AWARE APP ROUTER ================= */
const PAGES = {
  overview: initOverview,
  accounts: initAccounts,
  people: initPeople,
  subjects: initSubjects,
  schedules: initSchedules,
  attendance: initAttendance,
  rosters: initRosters,
  reports: initReports,
};

async function bootApp() {
  const page = document.body.dataset.page || 'overview';
  const shell = await mountShell(page);
  if (!shell) return;

  if (!canAccessPage(page, shell.role)) {
    try {
      sessionStorage.setItem('lyceum.rfid.flash', 'You do not have access to that page with your account role.');
    } catch {
      /* ignore */
    }
    window.location.replace('dashboard.html?denied=1');
    return;
  }

  const init = PAGES[page];
  if (init) init(shell);
}

if (document.body.classList.contains('auth-body')) {
  initAuth();
} else if (document.body.classList.contains('app-body')) {
  bootApp();
}
