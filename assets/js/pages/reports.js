import { supabase } from '../config.js';
import { ROLE_LABELS } from '../constants.js';
import {
  $, dateLabel, dateTimeLabel, dayRangeISO, esc, fillSelect, manilaParts,
  setBusy, showMsg, timeLabel,
} from '../ui.js';

const TYPE_LABELS = {
  daily: 'Daily attendance log',
  sessions: 'Session summary',
  students: 'Student attendance summary',
  faculty: 'Faculty load & attendance',
};

/* ---------------- date / text helpers ---------------- */

function addDays(date, delta) {
  const [year, month, day] = String(date).split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + delta));
  return next.toISOString().slice(0, 10);
}

function shortDate(date) {
  if (!date) return '—';
  try {
    return new Date(`${date}T00:00:00+08:00`).toLocaleDateString('en-PH', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return String(date);
  }
}

function periodLabel(from, to) {
  if (from === to) return dateLabel(from);
  return `${shortDate(from)} – ${shortDate(to)}`;
}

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

function dateOnly(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-PH', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return String(iso);
  }
}

function roleLabel(type) {
  if (type === 'teacher') return 'Teacher';
  if (type === 'dean') return 'Dean';
  if (type === 'student') return 'Student';
  return 'Person';
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/* ---------------- report builders ---------------- */

function buildDailyReport(base, logs) {
  const counted = logs.filter((row) => row.status === 'ok');
  const rows = logs.map((row) => ({
    date: dateOnly(row.scanned_at),
    time: timeOnly(row.scanned_at),
    person: row.person?.full_name || 'Unknown',
    idNo: row.person?.student_no || '—',
    role: roleLabel(row.person?.person_type),
    type: row.record_type === 'out' ? 'Time out' : 'Time in',
    subject: row.subject ? `${row.subject.code} · ${row.subject.name}` : 'General',
    status: row.status === 'ok' ? 'Recorded' : 'Duplicate',
  }));

  return {
    ...base,
    title: 'Daily Attendance Report',
    subtitle: 'Chronological record of RFID time-in and time-out scans.',
    sectionTitle: 'Attendance records',
    emptyText: 'No attendance scans were recorded for the selected filters.',
    notes: 'Only scans with a valid status are counted. Duplicate taps inside the 60-second window are shown but excluded from the totals.',
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'time', label: 'Time' },
      { key: 'person', label: 'Name' },
      { key: 'idNo', label: 'School ID' },
      { key: 'role', label: 'Role' },
      { key: 'type', label: 'Scan' },
      { key: 'subject', label: 'Subject' },
      { key: 'status', label: 'Status' },
    ],
    rows,
    stats: [
      { label: 'Total scans', value: logs.length },
      { label: 'People', value: new Set(counted.map((row) => row.person?.id).filter(Boolean)).size },
      { label: 'Time-ins', value: counted.filter((row) => row.record_type === 'in').length, tone: 'success' },
      { label: 'Time-outs', value: counted.filter((row) => row.record_type === 'out').length, tone: 'info' },
      { label: 'Duplicates', value: logs.length - counted.length, tone: 'warning' },
    ],
  };
}

function buildSessionReport(base, { logs, sessions, rosters }) {
  const rows = [];
  let totalEnrolled = 0;
  let totalPresent = 0;
  let totalAbsent = 0;
  let totalRate = 0;

  sessions.forEach((session) => {
    const schedule = session.schedule || {};
    const subject = schedule.subject || {};
    const roster = rosters.get(subject.id) || [];
    const counted = logs.filter((row) => (
      row.session_id === session.id
      && row.status === 'ok'
      && row.person?.person_type !== 'teacher'
      && row.person?.person_type !== 'dean'
    ));

    const inIds = new Set(counted.filter((row) => row.record_type === 'in').map((row) => row.person?.id).filter(Boolean));
    const outIds = new Set(counted.filter((row) => row.record_type === 'out').map((row) => row.person?.id).filter(Boolean));
    const enrolled = roster.length || inIds.size;
    const present = inIds.size;
    const absent = Math.max(enrolled - present, 0);
    const rate = enrolled ? Math.round((present / enrolled) * 100) : 0;

    totalEnrolled += enrolled;
    totalPresent += present;
    totalAbsent += absent;
    totalRate += rate;

    rows.push({
      date: shortDate(session.session_date),
      subject: subject.code ? `${subject.code} · ${subject.name}` : '—',
      teacher: schedule.teacher?.full_name || '—',
      room: schedule.room || '—',
      schedule: `${timeLabel(schedule.time_in)} – ${timeLabel(schedule.time_out)}`,
      enrolled: String(enrolled),
      in: String(present),
      out: String(outIds.size),
      absent: String(absent),
      rate: `${rate}%`,
    });
  });

  return {
    ...base,
    title: 'Class Session Summary',
    subtitle: 'Attendance completion for each class session in the selected period.',
    sectionTitle: 'Session breakdown',
    emptyText: 'No class sessions were opened during the selected period.',
    notes: 'A student is counted as present after a valid time-in. Sessions without an enrolled roster use the number of students who timed in.',
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'subject', label: 'Subject' },
      { key: 'teacher', label: 'Teacher' },
      { key: 'room', label: 'Room' },
      { key: 'schedule', label: 'Schedule' },
      { key: 'enrolled', label: 'Enrolled', align: 'right' },
      { key: 'in', label: 'Timed in', align: 'right' },
      { key: 'out', label: 'Timed out', align: 'right' },
      { key: 'absent', label: 'Absent', align: 'right' },
      { key: 'rate', label: 'Completion', align: 'right' },
    ],
    rows,
    stats: [
      { label: 'Sessions', value: sessions.length },
      { label: 'Enrollment slots', value: totalEnrolled, tone: 'info' },
      { label: 'Students present', value: totalPresent, tone: 'success' },
      { label: 'Absences', value: totalAbsent, tone: 'warning' },
      { label: 'Average completion', value: `${sessions.length ? Math.round(totalRate / sessions.length) : 0}%` },
    ],
  };
}

function buildStudentReport(base, { logs, sessions, rosters }) {
  const tracked = new Map();

  const ensure = (person) => {
    if (!person?.id) return null;
    if (!tracked.has(person.id)) {
      tracked.set(person.id, { person, expected: new Set(), present: new Set() });
    }
    return tracked.get(person.id);
  };

  sessions.forEach((session) => {
    const subject = session.schedule?.subject;
    if (!subject?.id) return;
    (rosters.get(subject.id) || []).forEach((person) => {
      ensure(person)?.expected.add(session.id);
    });
  });

  logs
    .filter((row) => (
      row.status === 'ok'
      && row.record_type === 'in'
      && row.person?.person_type === 'student'
    ))
    .forEach((row) => {
      ensure(row.person)?.present.add(row.session_id || 'general');
    });

  let totalAbsent = 0;
  let totalRate = 0;
  let perfect = 0;

  const rows = [...tracked.values()].map(({ person, expected, present }) => {
    const total = expected.size || present.size;
    const attended = expected.size
      ? [...present].filter((id) => expected.has(id)).length
      : present.size;
    const absent = Math.max(total - attended, 0);
    const rate = total ? Math.round((attended / total) * 100) : 0;

    totalAbsent += absent;
    totalRate += rate;
    if (rate === 100 && total > 0) perfect += 1;

    return {
      student: person.full_name || 'Unknown',
      idNo: person.student_no || '—',
      department: person.department || '—',
      course: person.course || '—',
      sessions: String(total),
      present: String(attended),
      absent: String(absent),
      rate: `${rate}%`,
    };
  }).sort((a, b) => a.student.localeCompare(b.student));

  return {
    ...base,
    title: 'Student Attendance Summary',
    subtitle: 'Per-student attendance record across the selected period.',
    sectionTitle: 'Student records',
    emptyText: 'No enrolled students or attendance records matched the selected filters.',
    notes: 'Attendance rate is based on the sessions where the student is enrolled. Only valid time-in scans are counted as present.',
    columns: [
      { key: 'student', label: 'Student' },
      { key: 'idNo', label: 'School ID' },
      { key: 'department', label: 'Department' },
      { key: 'course', label: 'Course' },
      { key: 'sessions', label: 'Sessions', align: 'right' },
      { key: 'present', label: 'Present', align: 'right' },
      { key: 'absent', label: 'Absent', align: 'right' },
      { key: 'rate', label: 'Rate', align: 'right' },
    ],
    rows,
    stats: [
      { label: 'Students tracked', value: rows.length },
      { label: 'Perfect attendance', value: perfect, tone: 'success' },
      { label: 'Total absences', value: totalAbsent, tone: 'warning' },
      { label: 'Average rate', value: `${rows.length ? Math.round(totalRate / rows.length) : 0}%`, tone: 'info' },
    ],
  };
}

function buildFacultyReport(base, { logs, sessions, rosters, schedules }) {
  const faculty = new Map();

  const ensure = (id, person) => {
    const key = id || 'unassigned';
    if (!faculty.has(key)) {
      faculty.set(key, {
        teacher: person || { full_name: 'Unassigned' },
        classes: 0,
        subjects: new Set(),
        sessions: 0,
        expected: 0,
        present: 0,
        timedOut: 0,
      });
    }
    return faculty.get(key);
  };

  (schedules || []).forEach((schedule) => {
    const subject = schedule.subject || {};
    const entry = ensure(schedule.teacher_id, schedule.teacher);
    entry.classes += 1;
    if (subject.code) entry.subjects.add(subject.code);
  });

  sessions.forEach((session) => {
    const schedule = session.schedule || {};
    const subject = schedule.subject || {};
    const entry = ensure(schedule.teacher_id, schedule.teacher);
    entry.sessions += 1;
    if (subject.code) entry.subjects.add(subject.code);

    const roster = rosters.get(subject.id) || [];
    const counted = logs.filter((row) => (
      row.session_id === session.id
      && row.status === 'ok'
      && row.person?.person_type === 'student'
    ));
    const inIds = new Set(counted.filter((row) => row.record_type === 'in').map((row) => row.person?.id).filter(Boolean));
    const outIds = new Set(counted.filter((row) => row.record_type === 'out').map((row) => row.person?.id).filter(Boolean));

    entry.expected += roster.length;
    entry.present += inIds.size;
    entry.timedOut += outIds.size;
  });

  let totalExpected = 0;
  let totalPresent = 0;
  let totalRate = 0;

  const rows = [...faculty.values()].map((entry) => {
    const rate = entry.expected ? Math.round((entry.present / entry.expected) * 100) : 0;
    totalExpected += entry.expected;
    totalPresent += entry.present;
    totalRate += rate;

    return {
      teacher: entry.teacher?.full_name || 'Unassigned',
      department: entry.teacher?.department || '—',
      classes: String(entry.classes),
      subjects: String(entry.subjects.size),
      sessions: String(entry.sessions),
      expected: String(entry.expected),
      present: String(entry.present),
      timedOut: String(entry.timedOut),
      rate: `${rate}%`,
    };
  }).sort((a, b) => a.teacher.localeCompare(b.teacher));

  return {
    ...base,
    title: 'Faculty Load & Attendance Summary',
    subtitle: 'Teaching load and student attendance completion for each faculty member.',
    sectionTitle: 'Faculty records',
    emptyText: 'No faculty load or class sessions matched the selected filters.',
    notes: 'Classes are active weekly schedules when the report was generated. Completion is valid student time-ins divided by enrollment slots for the sessions in this period.',
    columns: [
      { key: 'teacher', label: 'Faculty' },
      { key: 'department', label: 'Department' },
      { key: 'classes', label: 'Classes', align: 'right' },
      { key: 'subjects', label: 'Subjects', align: 'right' },
      { key: 'sessions', label: 'Sessions', align: 'right' },
      { key: 'expected', label: 'Enrollment slots', align: 'right' },
      { key: 'present', label: 'Present', align: 'right' },
      { key: 'timedOut', label: 'Timed out', align: 'right' },
      { key: 'rate', label: 'Completion', align: 'right' },
    ],
    rows,
    stats: [
      { label: 'Faculty', value: rows.length },
      { label: 'Sessions', value: sessions.length },
      { label: 'Enrollment slots', value: totalExpected, tone: 'info' },
      { label: 'Students present', value: totalPresent, tone: 'success' },
      { label: 'Average completion', value: `${rows.length ? Math.round(totalRate / rows.length) : 0}%` },
    ],
  };
}

function buildReport({ type, from, to, subjectLabel, preparedBy, preparedRole, logs, sessions, rosters, schedules }) {
  const base = {
    type,
    from,
    to,
    periodLabel: periodLabel(from, to),
    subjectLabel,
    preparedBy,
    preparedRole,
    generatedLabel: dateTimeLabel(new Date().toISOString()),
  };

  if (type === 'faculty') return buildFacultyReport(base, { logs, sessions, rosters, schedules });
  if (type === 'sessions') return buildSessionReport(base, { logs, sessions, rosters });
  if (type === 'students') return buildStudentReport(base, { logs, sessions, rosters });
  return buildDailyReport(base, logs);
}

/* ---------------- preview rendering ---------------- */

function reportHeaderHtml(report) {
  return `
    <header class="report-brand">
      <img class="report-logo" src="assets/images/LA.png" alt="Lyceum of Aparri seal" />
      <div class="report-school">
        <h2>Lyceum of Aparri</h2>
        <p class="report-office">Smart RFID Attendance System</p>
        <p>Aparri, Cagayan, Philippines</p>
      </div>
      <div class="report-stamp">
        <span>Official report</span>
        <strong>${esc(TYPE_LABELS[report.type])}</strong>
      </div>
    </header>

    <div class="report-heading">
      <h1>${esc(report.title)}</h1>
      <p>${esc(report.subtitle)}</p>
    </div>

    <div class="report-meta">
      <span><strong>Report period</strong>${esc(report.periodLabel)}</span>
      <span><strong>Subject filter</strong>${esc(report.subjectLabel)}</span>
      <span><strong>Generated</strong>${esc(report.generatedLabel)}</span>
      <span><strong>Prepared by</strong>${esc(report.preparedBy)}</span>
    </div>

    <div class="report-stats">
      ${report.stats.map((stat) => `
        <div class="report-stat ${stat.tone ? `is-${stat.tone}` : ''}">
          <span>${esc(stat.label)}</span>
          <strong>${esc(stat.value)}</strong>
        </div>`).join('')}
    </div>

    <h3 class="report-section-title">${esc(report.sectionTitle)}</h3>`;
}

function reportTableHtml(report) {
  if (!report.rows.length) {
    return `
      <div class="empty-state">
        <strong>No records found</strong>
        <p>${esc(report.emptyText)}</p>
      </div>`;
  }

  return `
    <div class="report-table-wrap">
      <table class="report-table">
        <thead>
          <tr>
            ${report.columns.map((column) => `
              <th class="${column.align === 'right' ? 'align-right' : ''}">${esc(column.label)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${report.rows.map((row) => `
            <tr>
              ${report.columns.map((column) => `
                <td class="${column.align === 'right' ? 'align-right' : ''}">${esc(row[column.key] ?? '—')}</td>`).join('')}
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function renderReport(report) {
  return `
    <article class="report-paper" id="report-sheet">
      ${reportHeaderHtml(report)}
      ${reportTableHtml(report)}

      <div class="report-signatures">
        <div>
          <span>Prepared by</span>
          <strong>${esc(report.preparedBy)}</strong>
          <small>${esc(report.preparedRole || 'Staff')}</small>
        </div>
        <div>
          <span>Verified by</span>
          <strong>&nbsp;</strong>
          <small>Dean / Registrar</small>
        </div>
      </div>

      <footer class="report-foot">
        <span>Generated by <strong>Lyceum of Aparri Smart RFID Attendance System</strong></span>
        <span>${esc(report.notes)}</span>
      </footer>
    </article>`;
}

/* ---------------- Excel export ---------------- */

function xmlEsc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  }[character]));
}

function borderXml(color) {
  return `<Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="${color}"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="${color}"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="${color}"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="${color}"/>
  </Borders>`;
}

const EXCEL_STYLES = `
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Alignment ss:Vertical="Center"/>
      <Font ss:FontName="Segoe UI" ss:Size="10" ss:Color="#1F2430"/>
    </Style>
    <Style ss:ID="sSchool">
      <Font ss:FontName="Georgia" ss:Size="18" ss:Bold="1" ss:Color="#8A1111"/>
      <Alignment ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="sSystem">
      <Font ss:FontName="Segoe UI" ss:Size="10" ss:Color="#667085"/>
      <Alignment ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="sTitle">
      <Font ss:FontName="Georgia" ss:Size="14" ss:Bold="1" ss:Color="#1F2430"/>
      <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="sSubtitle">
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Italic="1" ss:Color="#667085"/>
      <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="sLabel">
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#667085"/>
      <Alignment ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="sValue">
      <Font ss:FontName="Segoe UI" ss:Size="10" ss:Color="#1F2430"/>
      <Alignment ss:Vertical="Center"/>
    </Style>
    <Style ss:ID="sSummary">
      <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#680B0B"/>
      <Interior ss:Color="#F8EAEA" ss:Pattern="Solid"/>
      <Alignment ss:Vertical="Center" ss:WrapText="1"/>
      ${borderXml('#E3C6C6')}
    </Style>
    <Style ss:ID="sHeader">
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#8A1111" ss:Pattern="Solid"/>
      <Alignment ss:Horizontal="Left" ss:Vertical="Center" ss:WrapText="1"/>
      ${borderXml('#8A1111')}
    </Style>
    <Style ss:ID="sCell">
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Color="#1F2430"/>
      <Alignment ss:Vertical="Top" ss:WrapText="1"/>
      ${borderXml('#E4E7EC')}
    </Style>
    <Style ss:ID="sCellAlt">
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Color="#1F2430"/>
      <Interior ss:Color="#FDFAFA" ss:Pattern="Solid"/>
      <Alignment ss:Vertical="Top" ss:WrapText="1"/>
      ${borderXml('#E4E7EC')}
    </Style>
    <Style ss:ID="sMuted">
      <Font ss:FontName="Segoe UI" ss:Size="9" ss:Italic="1" ss:Color="#667085"/>
      <Alignment ss:Vertical="Center" ss:WrapText="1"/>
    </Style>
  </Styles>`;

function excelCell(value, style = 'sCell', mergeAcross = 0) {
  const merge = mergeAcross > 0 ? ` ss:MergeAcross="${mergeAcross}"` : '';
  return `<Cell${merge} ss:StyleID="${style}"><Data ss:Type="String">${xmlEsc(value)}</Data></Cell>`;
}

function excelRow(cells, height = 0) {
  return `<Row${height ? ` ss:Height="${height}"` : ''}>${cells}</Row>`;
}

function excelBlankRow(height = 6) {
  return `<Row ss:Height="${height}"/>`;
}

function excelWorkbook(report) {
  const columnCount = report.columns.length;
  const widths = report.columns.map((column) => {
    const samples = report.rows.slice(0, 250).map((row) => String(row[column.key] ?? ''));
    const longest = Math.max(column.label.length, ...samples.map((value) => value.length));
    return Math.min(240, Math.max(80, longest * 7 + 24));
  });

  const rows = [];
  rows.push(excelRow(excelCell('Lyceum of Aparri', 'sSchool', columnCount - 1), 30));
  rows.push(excelRow(excelCell('Smart RFID Attendance System · Aparri, Cagayan, Philippines', 'sSystem', columnCount - 1)));
  rows.push(excelBlankRow());
  rows.push(excelRow(excelCell(report.title, 'sTitle', columnCount - 1), 22));
  rows.push(excelRow(excelCell(report.subtitle, 'sSubtitle', columnCount - 1)));
  rows.push(excelBlankRow());

  [
    ['Report period', report.periodLabel],
    ['Subject filter', report.subjectLabel],
    ['Prepared by', report.preparedBy],
    ['Generated', report.generatedLabel],
  ].forEach(([label, value]) => {
    rows.push(excelRow(
      excelCell(label, 'sLabel') + excelCell(value, 'sValue', columnCount - 2),
    ));
  });

  rows.push(excelBlankRow());
  rows.push(excelRow(
    excelCell(report.stats.map((stat) => `${stat.label}: ${stat.value}`).join('   |   '), 'sSummary', columnCount - 1),
    22,
  ));
  rows.push(excelBlankRow());
  rows.push(excelRow(report.columns.map((column) => excelCell(column.label, 'sHeader')).join(''), 20));

  if (report.rows.length) {
    report.rows.forEach((row, index) => {
      const style = index % 2 === 0 ? 'sCell' : 'sCellAlt';
      rows.push(excelRow(
        report.columns.map((column) => excelCell(row[column.key] ?? '—', style)).join(''),
      ));
    });
  } else {
    rows.push(excelRow(excelCell('No records found for the selected filters.', 'sMuted', columnCount - 1), 20));
  }

  rows.push(excelBlankRow(10));
  rows.push(excelRow(excelCell(report.notes, 'sMuted', columnCount - 1), 20));
  rows.push(excelBlankRow(14));

  const leftSpan = Math.max(0, Math.floor(columnCount / 2) - 1);
  const rightSpan = Math.max(0, columnCount - 1 - leftSpan - 1);
  rows.push(excelRow(
    excelCell(`Prepared by: ${report.preparedBy}`, 'sMuted', leftSpan)
      + excelCell('Verified by: ______________________', 'sMuted', rightSpan),
    22,
  ));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:html="http://www.w3.org/TR/REC-html40">',
    EXCEL_STYLES,
    '<Worksheet ss:Name="Attendance Report"><Table>',
    widths.map((width) => `<Column ss:Width="${width}"/>`).join(''),
    rows.join(''),
    '</Table></Worksheet>',
    '</Workbook>',
  ].join('');
}

function fileNameFor(report) {
  const kind = report.type === 'sessions'
    ? 'Session-Summary'
    : report.type === 'students'
      ? 'Student-Summary'
      : report.type === 'faculty'
        ? 'Faculty-Summary'
        : 'Daily-Attendance';
  return `${kind}_${report.from}_to_${report.to}`;
}

/* ---------------- page ---------------- */

export function initReports(shell) {
  const msg = $('#page-message');
  const form = $('#report-form');
  const typeInput = $('#report-type');
  const fromInput = $('#report-from');
  const toInput = $('#report-to');
  const subjectInput = $('#report-subject');
  const generateBtn = $('#report-generate');
  const resetBtn = $('#report-reset');
  const previewEl = $('#report-preview');
  const captionEl = $('#report-caption');
  const printBtn = $('#report-print');
  const pdfBtn = $('#report-pdf');
  const excelBtn = $('#report-excel');
  const sendBtn = $('#report-send');

  const emptyPreview = previewEl.innerHTML;
  const preparedBy = shell?.profile?.full_name
    || shell?.session?.user?.email
    || 'Staff';
  const preparedRole = ROLE_LABELS[shell?.role] || 'Staff';

  const roleHint = shell?.isTeacher
    ? 'Reports are limited to the classes you teach.'
    : shell?.isDean
      ? 'Reports are limited to your department. Deans can report on their teachers and classes.'
      : 'Every teacher, class and attendance record in the school.';

  const titleEl = $('#reports-title');
  const leadEl = $('#reports-lead');
  const scopeEl = $('#reports-scope');
  if (titleEl) titleEl.textContent = shell?.isTeacher ? 'My class reports' : shell?.isDean ? 'Department reports' : 'Attendance reports';
  if (leadEl) {
    leadEl.textContent = 'Build a school-branded report, preview it, then print, send or export it to PDF and Excel.';
  }
  if (scopeEl) scopeEl.textContent = roleHint;

  const state = { report: null };
  let titleBeforePrint = null;

  const today = manilaParts().date;
  fromInput.value = today;
  toInput.value = today;

  function setExportEnabled(enabled) {
    [printBtn, pdfBtn, excelBtn, sendBtn].forEach((button) => {
      if (button) button.disabled = !enabled;
    });
  }

  function resetPreview() {
    state.report = null;
    previewEl.innerHTML = emptyPreview;
    captionEl.textContent = 'Generate a report to see the preview here.';
    setExportEnabled(false);
  }

  async function loadSubjects() {
    const { data, error } = await supabase
      .from('subjects')
      .select('id, code, name')
      .order('code');

    if (error) {
      showMsg(msg, `Could not load subjects: ${error.message}`, 'error', 9000);
      return;
    }

    fillSelect(subjectInput, (data || []).map((subject) => ({
      value: subject.id,
      label: `${subject.code} · ${subject.name}`,
    })), { placeholder: 'All subjects' });
  }

  function setQuickRange(kind) {
    const base = manilaParts().date;
    if (kind === 'today') {
      fromInput.value = base;
      toInput.value = base;
    } else if (kind === 'week') {
      fromInput.value = addDays(base, -6);
      toInput.value = base;
    } else if (kind === 'month') {
      fromInput.value = `${base.slice(0, 7)}-01`;
      toInput.value = base;
    }
  }

  function resetFilters() {
    typeInput.value = 'daily';
    fromInput.value = manilaParts().date;
    toInput.value = manilaParts().date;
    subjectInput.value = '';
    resetPreview();
    showMsg(msg, '', 'info');
  }

  async function generate(event) {
    event?.preventDefault();

    const type = typeInput.value;
    const from = fromInput.value;
    const to = toInput.value;

    if (!from || !to) {
      showMsg(msg, 'Choose both a from date and a to date.', 'error');
      return;
    }
    if (from > to) {
      showMsg(msg, 'The from date must be on or before the to date.', 'error');
      return;
    }

    const subjectId = subjectInput.value;
    const subjectLabel = subjectInput.options[subjectInput.selectedIndex]?.textContent?.trim() || 'All subjects';

    setBusy(generateBtn, true, 'Generating…');

    try {
      const { start } = dayRangeISO(from);
      const { end } = dayRangeISO(to);

      let logsQuery = supabase
        .from('attendance')
        .select('id, scanned_at, record_type, status, session_id, person:people(id, full_name, student_no, person_type, department, course), subject:subjects(id, code, name)')
        .gte('scanned_at', start)
        .lt('scanned_at', end)
        .order('scanned_at', { ascending: true })
        .limit(5000);

      let enrollmentQuery = supabase
        .from('subject_enrollments')
        .select('subject_id, role, person:people(id, full_name, student_no, department, course, active)')
        .eq('role', 'student');

      let scheduleQuery = supabase
        .from('schedules')
        .select('id, teacher_id, active, day_of_week, time_in, time_out, teacher:people(id, full_name, department), subject:subjects(id, code, name)')
        .eq('active', true);

      if (subjectId) {
        logsQuery = logsQuery.eq('subject_id', subjectId);
        enrollmentQuery = enrollmentQuery.eq('subject_id', subjectId);
        scheduleQuery = scheduleQuery.eq('subject_id', subjectId);
      }

      const [logsRes, sessionsRes, enrollmentRes, scheduleRes] = await Promise.all([
        logsQuery,
        supabase
          .from('attendance_sessions')
          .select('id, session_date, opened_at, closed_at, status, mode, schedule:schedules(id, day_of_week, time_in, time_out, room, teacher_id, subject:subjects(id, code, name), teacher:people(id, full_name, department))')
          .gte('session_date', from)
          .lte('session_date', to)
          .order('session_date', { ascending: true })
          .order('opened_at', { ascending: true }),
        enrollmentQuery,
        scheduleQuery,
      ]);

      const firstError = [logsRes.error, sessionsRes.error, enrollmentRes.error, scheduleRes.error].find(Boolean);
      if (firstError) {
        showMsg(msg, `Could not generate the report: ${firstError.message}`, 'error', 9000);
        return;
      }

      const logs = logsRes.data || [];
      const sessions = (sessionsRes.data || [])
        .filter((session) => !subjectId || session.schedule?.subject?.id === subjectId);
      const schedules = scheduleRes.data || [];

      const rosters = new Map();
      (enrollmentRes.data || []).forEach((row) => {
        const person = row.person;
        if (!person || person.active === false) return;
        if (!rosters.has(row.subject_id)) rosters.set(row.subject_id, []);
        rosters.get(row.subject_id).push(person);
      });
      rosters.forEach((people) => {
        people.sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)));
      });

      const report = buildReport({
        type,
        from,
        to,
        subjectLabel,
        preparedBy,
        preparedRole,
        logs,
        sessions,
        rosters,
        schedules,
      });

      state.report = report;
      previewEl.innerHTML = renderReport(report);
      captionEl.textContent = `${TYPE_LABELS[type]} · ${report.periodLabel} · ${plural(report.rows.length, 'row')}`;
      setExportEnabled(true);
      showMsg(msg, `Report ready — ${plural(report.rows.length, 'row')}.`, 'success', 5000);
    } catch (error) {
      showMsg(msg, `Could not generate the report: ${error.message}`, 'error', 9000);
    } finally {
      setBusy(generateBtn, false);
    }
  }

  function printReport(mode) {
    if (!state.report) return;

    titleBeforePrint = document.title;
    document.title = fileNameFor(state.report);

    if (mode === 'pdf') {
      showMsg(
        msg,
        'In the print dialog choose “Save as PDF” as the destination to download the report.',
        'info',
        9000,
      );
    }

    window.setTimeout(() => {
      window.print();
    }, 80);
  }

  window.addEventListener('afterprint', () => {
    if (titleBeforePrint) {
      document.title = titleBeforePrint;
      titleBeforePrint = null;
    }
  });

  function exportExcel() {
    if (!state.report) return;

    try {
      const xml = excelWorkbook(state.report);
      const blob = new Blob(['\ufeff', xml], {
        type: 'application/vnd.ms-excel;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${fileNameFor(state.report)}.xls`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      showMsg(msg, 'Excel report downloaded.', 'success');
    } catch (error) {
      showMsg(msg, `Could not export Excel: ${error.message}`, 'error', 9000);
    }
  }

  function reportAsText(report) {
    const lines = [
      'LYCEUM OF APARRI',
      'Smart RFID Attendance System',
      '',
      report.title,
      report.subtitle,
      '',
      `Report period: ${report.periodLabel}`,
      `Subject filter: ${report.subjectLabel}`,
      `Prepared by: ${report.preparedBy} (${report.preparedRole || 'Staff'})`,
      `Generated: ${report.generatedLabel}`,
      '',
      ...report.stats.map((stat) => `${stat.label}: ${stat.value}`),
      '',
      report.columns.map((column) => column.label).join('\t'),
    ];

    const maxRows = 120;
    report.rows.slice(0, maxRows).forEach((row) => {
      lines.push(report.columns.map((column) => String(row[column.key] ?? '—')).join('\t'));
    });
    if (report.rows.length > maxRows) {
      lines.push(`… ${report.rows.length - maxRows} more rows. Print or export the full report for the complete list.`);
    }
    if (!report.rows.length) lines.push(report.emptyText);
    lines.push('', report.notes);

    const text = lines.join('\n');
    return text.length > 6000 ? `${text.slice(0, 6000)}\n… report truncated. Send the printed or Excel copy for the full list.` : text;
  }

  function sendReport() {
    const report = state.report;
    if (!report) return;

    const recipient = window.prompt('Send this report to which email address?', '');
    if (recipient === null) return;

    const email = recipient.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showMsg(msg, 'Enter a valid email address to send the report.', 'error');
      return;
    }

    const subject = `${report.title} · ${report.periodLabel}`;
    const body = reportAsText(report);
    // The address itself must stay readable for mail clients; only the
    // subject and body need percent-encoding.
    const url = `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

    try {
      window.location.href = url;
      showMsg(msg, `Opening your email app to send this report to ${email}. Attach the exported Excel or PDF for the full formatted copy.`, 'success', 12000);
    } catch {
      showMsg(msg, 'Could not open your email app. Try Print or Export instead.', 'error');
    }
  }

  form.addEventListener('submit', generate);
  resetBtn.addEventListener('click', resetFilters);
  printBtn.addEventListener('click', () => printReport('print'));
  pdfBtn.addEventListener('click', () => printReport('pdf'));
  excelBtn.addEventListener('click', exportExcel);
  sendBtn?.addEventListener('click', sendReport);

  document.querySelectorAll('[data-range]').forEach((button) => {
    button.addEventListener('click', () => setQuickRange(button.dataset.range));
  });

  loadSubjects();
}
