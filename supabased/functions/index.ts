// supabase/functions/device-scan/index.ts
//
// Single endpoint the ESP32-S3 calls for every card tap.
// Auth: `x-device-secret` header → SHA-256 → matched against devices.secret_hash.
//
// Deploy:
//   supabase login
//   supabase link --project-ref loicsbdylrumreqhiekj
//   supabase functions deploy smart-function --no-verify-jwt
//
// This file is the source for the `smart-function` endpoint configured in
// assets/js/config.js (EDGE_FUNCTION_URL).
// Env (auto-injected by Supabase, no manual setup needed):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// Flow:
//   teacher/dean tap → opens (or reopens) today's attendance session for their schedule
//   student tap      → time-in on first scan, time-out on the next scan
//   no schedules yet → legacy general attendance fallback
//
// Responses the firmware can handle:
//   { status:"OK",                 uid, person_name, record_type, mode, subject, session_id, ... }
//   { status:"SESSION_OPENED",     uid, person_name, mode:"in",  subject, schedule, session_id }
//   { status:"SESSION_REOPENED",   uid, person_name, mode:"in",  subject, schedule, session_id }
//   { status:"SESSION_TIME_OUT",   uid, person_name, mode:"out", subject, schedule, session_id }
//   { status:"SESSION_SAVED",      uid, person_name, mode:"out", subject, schedule, session_id }
//   { status:"NO_SCHEDULE",        uid, person_name }
//   { status:"NO_OPEN_SESSION",    uid, person_name }
//   { status:"ALREADY_IN",         uid, person_name, subject, mode }
//   { status:"ALREADY_OUT",        uid, person_name, subject, mode }
//   { status:"NO_TIME_IN",         uid, person_name, subject, mode }
//   { status:"CAPTURED",           uid }
//   { status:"UNREGISTERED",       uid }
//   { status:"INACTIVE",           uid, person_name }
//   { status:"DUPLICATE",          uid, person_name, last_at }
//   { status:"ERROR",              message }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-device-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const DUPLICATE_WINDOW_SEC = 60; // same person within 60s → DUPLICATE
const CAPTURE_TTL_SEC = 60; // informational, dashboard sets the real one
const MANILA_OFFSET_MIN = 8 * 60; // Asia/Manila (UTC+8)
const EARLY_WINDOW_MIN = 15; // teacher may open 15 minutes before class

type Supabase = ReturnType<typeof createClient>;

type Person = {
  id: string;
  full_name: string;
  active: boolean;
  person_type: string;
};

type ScanContext = {
  supabase: Supabase;
  uid: string;
  deviceId: string;
  cardId: string;
  person: Person;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS },
  });
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function manilaNow() {
  const shifted = new Date(Date.now() + MANILA_OFFSET_MIN * 60 * 1000);
  const iso = shifted.toISOString();
  return {
    date: iso.slice(0, 10),
    time: iso.slice(11, 19),
    weekday: shifted.getUTCDay(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

function parseTime(value: unknown): number {
  const [hours, minutes] = String(value ?? '0:0').split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

function inScheduleWindow(timeIn: unknown, timeOut: unknown, currentMinutes: number) {
  return currentMinutes >= parseTime(timeIn) - EARLY_WINDOW_MIN
    && currentMinutes <= parseTime(timeOut);
}

function eventId(deviceId: string, uid: string) {
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${deviceId}:${uid}:${Date.now()}:${suffix}`;
}

async function recordAttendance(
  supabase: Supabase,
  ctx: ScanContext,
  extra: {
    subjectId?: string | null;
    scheduleId?: string | null;
    sessionId?: string | null;
    recordType: 'in' | 'out';
    status?: 'ok' | 'duplicate';
  },
) {
  return supabase
    .from('attendance')
    .insert({
      event_id: eventId(ctx.deviceId, ctx.uid),
      person_id: ctx.person.id,
      card_id: ctx.cardId,
      device_id: ctx.deviceId,
      subject_id: extra.subjectId ?? null,
      schedule_id: extra.scheduleId ?? null,
      session_id: extra.sessionId ?? null,
      status: extra.status ?? 'ok',
      record_type: extra.recordType,
    })
    .select('id, scanned_at')
    .single();
}

async function latestSessionScan(supabase: Supabase, sessionId: string, personId: string) {
  const { data } = await supabase
    .from('attendance')
    .select('id, scanned_at, record_type')
    .eq('session_id', sessionId)
    .eq('person_id', personId)
    .order('scanned_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as { id: string; scanned_at: string; record_type: 'in' | 'out' } | null;
}

/* ---------------- legacy fallback (no schedules configured) ---------------- */

async function handleLegacy(ctx: ScanContext) {
  const { supabase, uid, person } = ctx;

  const cutoff = new Date(Date.now() - DUPLICATE_WINDOW_SEC * 1000).toISOString();
  const { data: recent } = await supabase
    .from('attendance')
    .select('id, scanned_at')
    .eq('person_id', person.id)
    .gte('scanned_at', cutoff)
    .order('scanned_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (recent) {
    return json({
      status: 'DUPLICATE',
      uid,
      person_name: person.full_name,
      last_at: recent.scanned_at,
    });
  }

  const { data: att, error } = await recordAttendance(supabase, ctx, { recordType: 'in' });

  if (error) {
    console.error('[device-scan] legacy attendance insert failed', error);
    return json({ status: 'ERROR', message: error.message }, 500);
  }

  return json({
    status: 'OK',
    uid,
    person_name: person.full_name,
    record_type: 'in',
    attendance_id: att.id,
    timestamp: att.scanned_at,
  });
}

/* ---------------- teacher tap: open attendance ---------------- */

async function handleTeacher(ctx: ScanContext) {
  const { supabase, uid, person } = ctx;
  const now = manilaNow();

  const { data: schedules, error } = await supabase
    .from('schedules')
    .select('id, subject_id, day_of_week, time_in, time_out, room, active, subjects(id, code, name)')
    .eq('teacher_id', person.id)
    .eq('day_of_week', now.weekday)
    .eq('active', true);

  if (error) {
    console.error('[device-scan] teacher schedule lookup failed', error);
    return json({ status: 'ERROR', message: error.message }, 500);
  }

  const eligible = (schedules ?? [])
    .filter((schedule) => inScheduleWindow(schedule.time_in, schedule.time_out, now.minutes))
    .sort((a, b) => (
      Math.abs(now.minutes - parseTime(a.time_in))
      - Math.abs(now.minutes - parseTime(b.time_in))
    ));

  if (!eligible.length) {
    return json({
      status: 'NO_SCHEDULE',
      uid,
      person_name: person.full_name,
      message: 'No active schedule matches the current time.',
    });
  }

  const schedule = eligible[0];

  const { data: existing, error: sessionLookupError } = await supabase
    .from('attendance_sessions')
    .select('id, status, mode, opened_at')
    .eq('schedule_id', schedule.id)
    .eq('session_date', now.date)
    .maybeSingle();

  if (sessionLookupError) {
    console.error('[device-scan] session lookup failed', sessionLookupError);
    return json({ status: 'ERROR', message: sessionLookupError.message }, 500);
  }

  const base = {
    uid,
    person_name: person.full_name,
    subject: schedule.subjects,
    schedule: {
      day_of_week: schedule.day_of_week,
      time_in: schedule.time_in,
      time_out: schedule.time_out,
      room: schedule.room,
    },
  };

  /* One tap = one step of the class:
       1. open  → students time in
       2. again → students time out
       3. again → save & close the session                     */

  let session = existing;
  let result: 'SESSION_OPENED' | 'SESSION_REOPENED' | 'SESSION_TIME_OUT' | 'SESSION_SAVED' = 'SESSION_OPENED';
  let mode: 'in' | 'out' = 'in';

  if (!session) {
    const { data, error: insertError } = await supabase
      .from('attendance_sessions')
      .insert({
        schedule_id: schedule.id,
        session_date: now.date,
        opened_by: person.id,
        opened_at: new Date().toISOString(),
        status: 'open',
        mode: 'in',
        mode_changed_at: new Date().toISOString(),
        mode_changed_by: person.id,
      })
      .select('id, status, mode, opened_at')
      .single();

    if (insertError) {
      console.error('[device-scan] session insert failed', insertError);
      return json({ status: 'ERROR', message: insertError.message }, 500);
    }
    session = data;
    result = 'SESSION_OPENED';
    mode = 'in';
  } else if (session.status === 'closed') {
    const { data, error: reopenError } = await supabase
      .from('attendance_sessions')
      .update({
        status: 'open',
        opened_by: person.id,
        opened_at: new Date().toISOString(),
        closed_at: null,
        closed_by: null,
        mode: 'in',
        mode_changed_at: new Date().toISOString(),
        mode_changed_by: person.id,
      })
      .eq('id', session.id)
      .select('id, status, mode, opened_at')
      .single();

    if (reopenError) {
      console.error('[device-scan] session reopen failed', reopenError);
      return json({ status: 'ERROR', message: reopenError.message }, 500);
    }
    session = data;
    result = 'SESSION_REOPENED';
    mode = 'in';
  } else if (session.mode !== 'out') {
    const { data, error: modeError } = await supabase
      .from('attendance_sessions')
      .update({
        mode: 'out',
        mode_changed_at: new Date().toISOString(),
        mode_changed_by: person.id,
      })
      .eq('id', session.id)
      .select('id, status, mode, opened_at')
      .single();

    if (modeError) {
      console.error('[device-scan] session mode update failed', modeError);
      return json({ status: 'ERROR', message: modeError.message }, 500);
    }
    session = data;
    result = 'SESSION_TIME_OUT';
    mode = 'out';
  } else {
    const nowIso = new Date().toISOString();
    const { data, error: closeError } = await supabase
      .from('attendance_sessions')
      .update({ status: 'closed', closed_at: nowIso, closed_by: person.id })
      .eq('id', session.id)
      .select('id, status, mode, opened_at')
      .single();

    if (closeError) {
      console.error('[device-scan] session close failed', closeError);
      return json({ status: 'ERROR', message: closeError.message }, 500);
    }
    session = data;
    result = 'SESSION_SAVED';
    mode = 'out';
  }

  // Record the teacher once per session so the log shows who opened it.
  if (result === 'SESSION_OPENED' || result === 'SESSION_REOPENED') {
    const { data: teacherScan } = await supabase
      .from('attendance')
      .select('id')
      .eq('session_id', session.id)
      .eq('person_id', person.id)
      .limit(1)
      .maybeSingle();

    if (!teacherScan) {
      const { error: teacherAttError } = await recordAttendance(supabase, ctx, {
        subjectId: schedule.subject_id,
        scheduleId: schedule.id,
        sessionId: session.id,
        recordType: 'in',
      });
      if (teacherAttError) {
        console.warn('[device-scan] teacher attendance insert failed', teacherAttError);
      }
    }
  }

  // Keep the mode-change / save taps in the timeline without counting them.
  if (result === 'SESSION_TIME_OUT' || result === 'SESSION_SAVED') {
    const { error: teacherTapError } = await recordAttendance(supabase, ctx, {
      subjectId: schedule.subject_id,
      scheduleId: schedule.id,
      sessionId: session.id,
      recordType: 'out',
      status: 'duplicate',
    });
    if (teacherTapError) {
      console.warn('[device-scan] teacher mode tap insert failed', teacherTapError);
    }
  }

  return json({
    status: result,
    ...base,
    session_id: session.id,
    mode,
    message: result === 'SESSION_OPENED'
      ? 'Attendance opened. Students may now time in.'
      : result === 'SESSION_REOPENED'
        ? 'Attendance reopened. Students may now time in.'
        : result === 'SESSION_TIME_OUT'
          ? 'Time-out is now open for students.'
          : 'Session saved and closed.',
  });
}

/* ---------------- student tap: time-in / time-out ---------------- */

async function handleStudent(ctx: ScanContext) {
  const { supabase, uid, person } = ctx;
  const now = manilaNow();

  const { data: sessions, error } = await supabase
    .from('attendance_sessions')
    .select('id, session_date, status, mode, schedule_id, schedules(id, subject_id, day_of_week, time_in, time_out, room, subjects(id, code, name))')
    .eq('session_date', now.date)
    .eq('status', 'open');

  if (error) {
    console.error('[device-scan] open session lookup failed', error);
    return json({ status: 'ERROR', message: error.message }, 500);
  }

  const candidates = (sessions ?? []).filter((row) => {
    const schedule = (row as any).schedules;
    return schedule
      && Number(schedule.day_of_week) === now.weekday
      && inScheduleWindow(schedule.time_in, schedule.time_out, now.minutes);
  });

  if (!candidates.length) {
    return json({
      status: 'NO_OPEN_SESSION',
      uid,
      person_name: person.full_name,
      message: 'The teacher has not opened attendance for the current class.',
    });
  }

  const subjectIds = [...new Set(
    candidates
      .map((row) => (row as any).schedules?.subject_id)
      .filter(Boolean),
  )];

  const { data: enrollments } = await supabase
    .from('subject_enrollments')
    .select('subject_id')
    .eq('person_id', person.id)
    .eq('role', 'student')
    .in('subject_id', subjectIds);

  const allowed = new Set((enrollments ?? []).map((row) => row.subject_id));
  const session = candidates.find((row) => allowed.has((row as any).schedules?.subject_id));

  if (!session) {
    return json({
      status: 'NO_OPEN_SESSION',
      uid,
      person_name: person.full_name,
      message: 'Student is not enrolled in an open subject.',
    });
  }

  const schedule = (session as any).schedules;
  const mode: 'in' | 'out' = (session as any).mode === 'out' ? 'out' : 'in';
  const last = await latestSessionScan(supabase, session.id, person.id);

  if (last) {
    const elapsed = Date.now() - new Date(last.scanned_at).getTime();
    if (elapsed < DUPLICATE_WINDOW_SEC * 1000) {
      return json({
        status: 'DUPLICATE',
        uid,
        person_name: person.full_name,
        last_at: last.scanned_at,
        mode,
      });
    }
  }

  // The teacher controls the phase: time-in first, then time-out.
  if (mode === 'in') {
    if (last?.record_type === 'in') {
      return json({
        status: 'ALREADY_IN',
        uid,
        person_name: person.full_name,
        subject: schedule.subjects,
        mode,
        message: 'Already timed in. Wait for the teacher to start time-out.',
      });
    }
  } else if (!last) {
    return json({
      status: 'NO_TIME_IN',
      uid,
      person_name: person.full_name,
      subject: schedule.subjects,
      mode,
      message: 'No time-in record for this session.',
    });
  } else if (last.record_type === 'out') {
    return json({
      status: 'ALREADY_OUT',
      uid,
      person_name: person.full_name,
      subject: schedule.subjects,
      mode,
      message: 'Already timed out.',
    });
  }

  const recordType: 'in' | 'out' = mode;

  const { data: att, error: attError } = await recordAttendance(supabase, ctx, {
    subjectId: schedule.subject_id,
    scheduleId: schedule.id,
    sessionId: session.id,
    recordType,
  });

  if (attError) {
    console.error('[device-scan] attendance insert failed', attError);
    return json({ status: 'ERROR', message: attError.message }, 500);
  }

  return json({
    status: 'OK',
    uid,
    person_name: person.full_name,
    record_type: recordType,
    attendance_id: att.id,
    timestamp: att.scanned_at,
    session_id: session.id,
    schedule_id: schedule.id,
    mode,
    subject: schedule.subjects,
  });
}

/* ---------------- entry point ---------------- */

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const url = new URL(req.url);
  if (url.searchParams.get('health') === '1') {
    return json({ status: 'ok', service: 'device-scan', version: 3, ttl: CAPTURE_TTL_SEC });
  }

  if (req.method !== 'POST') {
    return json({ status: 'ERROR', message: 'method_not_allowed' }, 405);
  }

  /* ---------- device auth ---------- */
  const secret = req.headers.get('x-device-secret') ?? '';
  if (!secret) {
    return json({ status: 'ERROR', message: 'missing_device_secret' }, 401);
  }

  const secretHash = await sha256Hex(secret);
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: device, error: devErr } = await supabase
    .from('devices')
    .select('id, name')
    .eq('secret_hash', secretHash)
    .maybeSingle();

  if (devErr) {
    console.error('[device-scan] device lookup failed', devErr);
    return json({ status: 'ERROR', message: devErr.message }, 500);
  }
  if (!device) {
    return json({ status: 'ERROR', message: 'invalid_device_secret' }, 401);
  }

  // Update last-seen without blocking the scan response.
  supabase
    .from('devices')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', device.id)
    .then(() => {})
    .catch((error) => console.warn('[device-scan] last_seen update failed', error));

  /* ---------- parse UID ---------- */
  let body: { uid?: string } = {};
  try {
    body = await req.json();
  } catch {
    /* allow empty body for non-tap calls */
  }

  const uid = String(body.uid ?? '').trim().toUpperCase();
  if (!uid) {
    return json({ status: 'ERROR', message: 'missing_uid' }, 400);
  }

  console.log(`[device-scan] device=${device.name} uid=${uid}`);

  /* ---------- 1) CAPTURE WINDOW ---------- */
  const { data: state } = await supabase
    .from('system_state')
    .select('registration_armed, registration_expires_at')
    .eq('id', 1)
    .maybeSingle();

  if (state?.registration_armed) {
    const expires = state.registration_expires_at
      ? new Date(state.registration_expires_at as string)
      : null;

    if (expires && expires > new Date()) {
      const { error: capErr } = await supabase
        .from('system_state')
        .update({
          registration_uid: uid,
          registration_armed: false,
          registration_expires_at: null,
        })
        .eq('id', 1);

      if (capErr) {
        console.error('[device-scan] capture update failed', capErr);
        return json({ status: 'ERROR', message: capErr.message }, 500);
      }
      return json({ status: 'CAPTURED', uid });
    }

    await supabase
      .from('system_state')
      .update({ registration_armed: false, registration_expires_at: null })
      .eq('id', 1);
  }

  /* ---------- 2) LOOKUP CARD + PERSON ---------- */
  const { data: card, error: cardErr } = await supabase
    .from('rfid_cards')
    .select(`
      id,
      card_uid,
      active,
      person_id,
      people ( id, full_name, active, person_type )
    `)
    .ilike('card_uid', uid)
    .maybeSingle();

  if (cardErr) {
    console.error('[device-scan] card lookup failed', cardErr);
    return json({ status: 'ERROR', message: cardErr.message }, 500);
  }

  if (!card) {
    return json({ status: 'UNREGISTERED', uid });
  }

  const person = (card as unknown as { people: Person | null }).people;

  if (!card.active || !person?.active) {
    return json({
      status: 'INACTIVE',
      uid,
      person_name: person?.full_name ?? null,
    });
  }

  const ctx: ScanContext = {
    supabase,
    uid,
    deviceId: device.id,
    cardId: card.id,
    person,
  };

  /* ---------- 3) ROUTE BY PERSON TYPE ---------- */
  const { count: scheduleCount } = await supabase
    .from('schedules')
    .select('*', { count: 'exact', head: true });

  const hasSchedules = (scheduleCount ?? 0) > 0;

  // Until the school creates its first schedule, keep the old behavior.
  if (!hasSchedules) {
    return handleLegacy(ctx);
  }

  if (person.person_type === 'teacher' || person.person_type === 'dean') {
    return handleTeacher(ctx);
  }

  if (person.person_type === 'student') {
    return handleStudent(ctx);
  }

  return handleLegacy(ctx);
});
