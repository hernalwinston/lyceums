/* Shared option lists for the admin UI. */

export const DEPARTMENTS = [
  'None',
  'CICS',
  'Commerce',
  'Education',
  'Criminology',
  'Health',
  'Engineering',
  'Basic Education',
  'AB',
];

export const PERSON_TYPES = [
  { value: 'student', label: 'Student' },
  { value: 'teacher', label: 'Teacher' },
  { value: 'dean', label: 'Dean' },
];

export const YEAR_LEVELS = ['1st Year', '2nd Year', '3rd Year', '4th Year'];

export const COURSES = [
  'BS Information Technology',
  'BS Computer Science',
  'BS Information Systems',
  'BS Business Administration',
  'BS Accountancy',
  'BS Entrepreneurship',
  'Bachelor of Elementary Education',
  'Bachelor of Secondary Education',
  'BS Criminology',
  'BS Nursing',
  'BS Medical Technology',
  'BS Pharmacy',
  'BS Civil Engineering',
  'BS Computer Engineering',
  'BS Electrical Engineering',
  'BS Hospitality Management',
  'AB Communication',
  'AB Political Science',
  'AB Psychology',
];

/* 0 = Sunday (matches JS getDay() and Postgres day_of_week). */
export const DAYS = [
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
  { value: 0, label: 'Sunday' },
];

export const DAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const PERSON_TYPE_LABELS = {
  student: 'Student',
  teacher: 'Teacher',
  dean: 'Dean',
};

/* ---------------- account roles (three access levels) ---------------- */

export const ACCOUNT_ROLES = [
  { value: 'admin', label: 'Administrator' },
  { value: 'dean', label: 'Dean' },
  { value: 'teacher', label: 'Teacher' },
];

export const ROLE_LABELS = {
  admin: 'Administrator',
  dean: 'Dean',
  teacher: 'Teacher',
  user: 'Unassigned',
};

export const ROLE_LABEL_PLURALS = {
  admin: 'Administrators',
  dean: 'Deans',
  teacher: 'Teachers',
  user: 'Unassigned',
};

export const ROLE_TONES = {
  admin: 'warn',
  dean: 'info',
  teacher: 'success',
  user: 'neutral',
};

export const STAFF_ROLES = ['admin', 'dean', 'teacher', 'user'];

export function normalizeRole(value) {
  return STAFF_ROLES.includes(value) ? value : 'user';
}
