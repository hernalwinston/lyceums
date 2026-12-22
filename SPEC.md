# Smart RFID Attendance System — Refined Specification

> This document is both the **improved prompt** (copy the “Refined prompt” section) and the implementation contract used by the code in this repository.

---

## 1. Refined prompt (ready to reuse)

> Build a role-aware RFID attendance system for a school using the existing static HTML + Supabase project.
>
> **Accounts and roles**
> - One email + password sign-in form for everyone. The dashboard, navigation and data access change to match the signed-in account's role.
> - Roles: **Administrator**, **Dean**, **Teacher**. A legacy `user` role is treated as an unassigned teacher until an administrator assigns a real role.
> - Only an administrator can create accounts, reset passwords, link a staff record, change a role/department or disable an account. Account creation runs through Supabase RPCs because the browser only holds the publishable key.
> - A dean's scope comes from their profile department. A dean with a blank department monitors the whole school.
> - A teacher's scope comes from the staff record (`profiles.person_id`) linked to their account.
>
> **People**
> - Register a person with: full name, person type (`Student`, `Teacher`, `Dean`), department, course, year level, student/employee number, and RFID card UID.
> - Department is a dropdown with: `None` (default), `CICS`, `Commerce`, `Education`, `Criminology`, `Health`, `Engineering`, `Basic Education`, `AB`.
> - Course and year level only appear for students. Year level is a dropdown: `1st Year`, `2nd Year`, `3rd Year`, `4th Year`.
> - UID can be typed or captured by pressing “Tap card” and tapping the physical reader.
> - Allow searching, filtering by type, editing, and activating/deactivating people.
> - Administrators manage people. Deans get a read-only, department-scoped directory.
>
> **Subjects and enrollment**
> - Admin can create subjects with a code, title, and department.
> - For each subject, admin opens **Enroll**:
>   - Choose the subject.
>   - Choose exactly one teacher/dean using a **searchable dropdown**.
>   - Choose any number of students using a **searchable checklist**.
>   - Save the enrollment. The teacher choice becomes the single source of truth for that subject.
> - A person cannot be both the teacher and a student of the same subject.
> - Deans see a read-only view of subjects and enrollments in their department. Teachers see only the subjects they teach.
>
> **Schedules**
> - Admin and deans create schedules with: subject, day of week, class time-in, class time-out, and optional room.
> - The teacher is automatically filled from the subject enrollment. If no teacher is enrolled, schedule creation is blocked.
> - Validate that time-out is after time-in and that the teacher/room is not double-booked on the same day.
> - Show schedules grouped by day (Monday first), with activate/deactivate and delete actions.
> - Teachers have a read-only view of their own weekly schedule and cannot create or edit it.
>
> **Attendance flow**
> - On the scheduled day, the **teacher taps their RFID card** to control the class session. Each tap advances one step:
>   1. **Open / time-in** — the session opens in `in` mode and enrolled students may time in.
>   2. **Time-out** — the session switches to `out` mode and students who timed in may time out.
>   3. **Save & close** — the session is saved, locked, and no longer accepts student taps.
> - A fourth tap reopens a saved session in time-in mode.
> - Student taps are gated by the current mode: `in` mode records time-in, `out` mode records time-out only after a real time-in.
> - A student scan within 60 seconds of their previous scan is a duplicate and is not counted.
> - Students who are not enrolled, or taps outside an open session/window, are rejected with a clear device status.
> - **Manual class controls:** the Attendance page shows **Today's classes**. Admin, deans and the owning teacher can open time-in, switch to time-out, switch back to time-in, save & close, or reopen a session without waiting for a card tap.
> - Admin/dean can click any session card to open a detail view with the teacher, class time, subject, per-student time-in/time-out, and a full tap timeline. The same view can start time-out, return to time-in, save the session, or reopen it.
> - Sessions past their scheduled end time are automatically closed.
>
> **Class rosters**
> - A dedicated **Class Rosters** page lets every staff member pick a class they can access, search students, check RFID card status, see the weekly schedule, and print the roster.
> - Scoping is enforced by RLS: admin sees every class, a dean sees their department, a teacher sees their own classes.
>
> **Reports**
> - Report types: **daily attendance log**, **session summary**, **student attendance summary**, and **faculty load & attendance**.
> - Preview the branded report, then **Print**, **Export PDF** (print dialog → Save as PDF), **Export Excel**, or **Send**.
> - **Send** opens the user's email app with a text copy of the report; the full formatted copy can be attached from the exported Excel/PDF.
> - Reports are scoped by role: admin = whole school, dean = department, teacher = own classes. The “Prepared by” signature uses the signed-in staff member's name and role.
>
> **UX**
> - Persistent left sidebar: Overview, Accounts (admin), People, Subjects & Enroll, Schedules, Attendance, Class Rosters, Reports. Items outside the account's role are hidden.
> - Responsive layout, accessible labels, inline success/error messages, empty states, and confirmation before destructive actions.
> - Denied pages redirect to the overview with a clear message.
> - All tables protected by Supabase Row Level Security.
>
> **Implementation constraints**
> - Keep the existing static HTML/vanilla JS + Supabase architecture (no build step).
> - Keep ES module imports from the Supabase CDN.
> - Provide an idempotent `supabased/schema.sql` that can be re-run safely.
> - Keep the existing ESP32 device auth (`x-device-secret` + hashed secret).
> - Preserve backward compatibility: if no schedules exist yet, keep recording general attendance so old demo cards still work.

---

## 2. Roles and access matrix

| Capability | Administrator | Dean | Teacher |
|---|---|---|---|
| Sign-in | ✅ | ✅ | ✅ |
| Overview / stats | Whole school | Department | Own classes |
| Accounts (create, password, role, disable) | ✅ | — | — |
| People directory | Manage all | Read-only, department | Own students (via rosters) |
| Subjects & enrollment | Manage all | Read-only, department | Own subjects |
| Schedules | Manage all | Manage department | Read-only own |
| Attendance sessions / Today's classes | All | Department | Own |
| Class rosters | All | Department | Own |
| Reports | All types, whole school | All types, department | All types, own classes |
| Print / Send / PDF / Excel | ✅ | ✅ | ✅ |

**Scope rules**

- `admin`: unrestricted.
- `dean`: `profiles.department` must match the subject/people department. Blank department = school-wide dean.
- `teacher`: `profiles.person_id` links to a `people` row. They see subjects where they are the enrolled teacher or a schedule teacher.
- Legacy `user`: same data access as a teacher, with an on-screen warning asking an administrator to assign a role.

---

## 3. Product flow

```
Administrator creates accounts (admin / dean / teacher)
   │  optionally links an existing people row or auto-creates one
   ▼
Add People
   │  student / teacher / dean
   ▼
Add Subject ──► Enroll
   │             ├─ 1 teacher (searchable dropdown)
   │             └─ N students (searchable checklist)
   ▼
Add Schedule (admin or dean)
   │  day + time-in + time-out + room
   │  teacher = auto-filled from enrollment
   ▼
Attendance — Today's classes
   │
   ├─ Teacher taps RFID → open → time-out → save → reopen
   └─ Manual controls  → open → time-out → back to time-in → save/reopen
   ▼
Students enrolled in that subject tap RFID
   │
   ├─ in `in` mode   → time-in
   └─ in `out` mode  → time-out (only after a real time-in)
   ▼
Class Rosters · Reports · Print / Send / PDF / Excel
```

---

## 4. Data model

### `profiles` (staff accounts)
| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK → `auth.users.id` |
| `email` | text | sign-in email |
| `full_name` | text | display name / report signature |
| `role` | text | `admin`, `dean`, `teacher`, or legacy `user` |
| `department` | text | dean scope; blank = school-wide |
| `person_id` | uuid | staff link for teacher/dean scoping |
| `active` | boolean | disabled accounts are signed out |
| `created_at` / `updated_at` | timestamptz | |

### `people`
| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `full_name` | text | required |
| `person_type` | text | `student`, `teacher`, `dean` |
| `department` | text | one of the department list, nullable = “None” |
| `course` | text | students only |
| `year_level` | text | students only |
| `student_no` | text | student/employee number |
| `active` | boolean | soft delete / disable |
| `created_at` | timestamptz | |

### `subjects`
| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `code` | text | unique, e.g. `IT101` |
| `name` | text | subject title |
| `department` | text | dean scope |
| `active` | boolean | |

### `subject_enrollments`
| Column | Type | Notes |
|---|---|---|
| `subject_id` | uuid | FK → subjects |
| `person_id` | uuid | FK → people |
| `role` | text | `teacher` or `student` |
| unique | `(subject_id, person_id)` | one row per person per subject |
| partial unique index | `subject_id where role = 'teacher'` | exactly one teacher per subject |

### `schedules`
| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `subject_id` | uuid | FK → subjects |
| `teacher_id` | uuid | copied from enrollment |
| `day_of_week` | smallint | 0 = Sunday … 6 = Saturday |
| `time_in` | time | class start / attendance opens |
| `time_out` | time | class end / attendance closes |
| `room` | text | optional |
| `active` | boolean | |

### `attendance_sessions`
| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `schedule_id` | uuid | FK → schedules |
| `session_date` | date | Manila date |
| `opened_by` | uuid | staff person id (nullable for admins) |
| `opened_at` | timestamptz | |
| `closed_at` | timestamptz | |
| `status` | text | `open` / `closed` — `closed` means saved |
| `mode` | text | `in` / `out` — which student scan is accepted now |
| `mode_changed_at` | timestamptz | last mode switch |
| `mode_changed_by` | uuid | staff person id |
| `closed_by` | uuid | staff who saved the session |
| unique | `(schedule_id, session_date)` | one session per schedule per day |

### `attendance` (extended)
| Column | Type | Notes |
|---|---|---|
| `subject_id` | uuid | nullable, set for scheduled scans |
| `schedule_id` | uuid | nullable |
| `session_id` | uuid | nullable |
| `record_type` | text | existing `in` / `out` |

---

## 5. Business rules

1. Only `teacher` / `dean` people can be assigned as the subject teacher.
2. Only `student` people appear in the student enrollment checklist.
3. A subject must have a teacher before a schedule can be created.
4. `time_out` must be later than `time_in`.
5. Teacher and room conflicts are rejected on the same day/time overlap (client check; RLS limits a dean's view to their own department).
6. Teacher taps control a session only for a schedule assigned to them on the current day, within a 15-minute early window and before `time_out`. Taps cycle: open/time-in → time-out → saved → reopen/time-in.
7. Student taps require:
   - an open session for today,
   - enrollment in that subject,
   - current time inside the schedule window.
8. Student taps follow the session `mode`: `in` records time-in, `out` records time-out only when a real time-in exists. A scan within 60 seconds of the same student's previous scan is a duplicate.
9. If the system has **zero schedules**, the Edge Function falls back to the legacy general attendance behavior.
10. Sessions past `time_out` are auto-closed by `close_stale_sessions`, which only touches sessions the caller can access. A session explicitly opened/reopened by staff after the scheduled end is left open (based on the latest `mode_changed_at`) until they save it.
11. All browser writes are protected by RLS; the Edge Function writes attendance with the service role.
12. A database trigger (`link_attendance_session`) mirrors the mode cycle so the app keeps working if the deployed Edge Function is an older build.
13. Manual session control goes through `staff_session_action(schedule_id, action)`:
    - `open` — create the session for today, or reopen it in time-in mode.
    - `in` — switch an open session back to time-in.
    - `out` — switch an open session to time-out.
    - `save` — close/save the session.
    - `reopen` — reopen a saved session in time-in mode.
    The function checks `can_access_schedule` and ignores the schedule time window, because an authorised staff member explicitly asked for the action.
14. Account RPCs (`admin_create_account`, `admin_update_account`, `admin_set_account_password`, `admin_delete_account`) are `security definer` and verify `is_admin()` first. The school must always keep at least one active administrator.
15. Non-admin profile updates may change the display name only; the `guard_profile_update` trigger blocks role, department, staff link, email and active-status changes.

---

## 6. Acceptance criteria

- [ ] Sidebar shows Overview plus the pages allowed for the signed-in role; Accounts is admin-only.
- [ ] One sign-in form works for admin, dean and teacher accounts.
- [ ] Admin can create, edit, disable, re-enable, reset the password of and delete staff accounts.
- [ ] Creating an account can link an existing teacher/dean record or auto-create one.
- [ ] Person form has type + department + course + year dropdowns and RFID capture.
- [ ] Person list supports search, type filter, edit, and activate/deactivate (admin); deans get a read-only directory.
- [ ] Subject can be created and enrolled with one searchable teacher and many searchable students (admin); deans see read-only scoped subjects.
- [ ] Schedule form auto-fills the teacher from enrollment and blocks missing teacher / time conflicts (admin and dean); teachers see their own schedule read-only.
- [ ] Teacher RFID taps step through open/time-in → time-out → save, and a fourth tap reopens.
- [ ] Today's classes card lets admin, deans and the owning teacher open, switch mode, save and reopen sessions manually.
- [ ] Students can only time in during `in` mode and only time out after a real time-in.
- [ ] Duplicate scans within 60 seconds are ignored.
- [ ] Attendance session cards open a detail view with the teacher, class time, roster time-in/time-out, tap timeline, print, and session actions.
- [ ] Attendance page shows sessions + logs and filters by date/subject.
- [ ] Class Rosters page is scoped by role and can print the roster; faculty monitoring links straight to a teacher's class list.
- [ ] Reports page builds daily, session, student and faculty reports with preview, print, PDF, Excel and Send.
- [ ] `schema.sql` is idempotent and can be run again safely.
- [ ] `SUPABASE_URL` / `SUPABASE_KEY` remain in `assets/js/config.js`.

---

## 7. Setup after pulling changes

1. Open Supabase → SQL Editor → run the updated `supabased/schema.sql` (safe to re-run).
2. Update the existing `smart-function` Edge Function with `supabased/functions/index.ts`
   (paste it in the Supabase dashboard, or deploy with the CLI using your existing function name):
   ```bash
   supabase functions deploy smart-function --no-verify-jwt
   ```
3. Reload `index.html` and sign in with the seeded administrator.
4. Open **Accounts** and create the dean and teacher sign-ins. Link each to a staff record or let the form create one.
5. In **People**, register students (and any remaining staff), then link RFID cards.
6. Create a subject, enroll the teacher and students.
7. Create a schedule (admin or dean), then either tap the teacher card during the window or use **Today's classes** on the Attendance page.
8. Review rosters on **Class Rosters**, then build and print/send reports on **Reports**.
9. Re-flash the ESP32 if you want the new OLED messages
   (`TIME IN MODE`, `TIME OUT MODE`, `SESSION SAVED`, `ALREADY IN`, `ALREADY OUT`, etc.).

### ESP32 Wi-Fi setup (WiFiManager)

The sketch uses **WiFiManager 2.0.17**. Its setup page has a plain **SSID text box** and a
**password text box** — there is no network dropdown. Type the 2.4 GHz network name exactly
as it appears, enter the password, and save.

1. Flash `esp32s3/device.ino` with **Arduino IDE** (board: **ESP32S3**). The only library the
   Wi-Fi setup needs is **WiFiManager** (`WiFiManager by tzapu`).
2. On first boot (or after a Wi-Fi reset) the OLED shows `WI-FI SETUP`, `Connect to:`,
   and `SmartRFID-Setup`.
3. On your phone, join the **`SmartRFID-Setup`** Wi-Fi network (open network).
4. Open **`http://192.168.4.1`** — most phones open the portal automatically.
5. In the **SSID** box type your **2.4 GHz** network name exactly (case-sensitive), then type the
   password and tap **Save**.
6. The device stores the credentials and starts connecting right away. The setup page closes
   after at most 10 seconds even if the router is not up yet — the device then keeps retrying
   on its own. The OLED shows `WIFI CONNECTED` with the network name, `Checking Net...`, then
   `SYSTEM READY`.
7. If the router/hotspot is switched on later, the device joins within a few seconds: it retries
   every couple of seconds and remembers the channel of the last successful connection, so it
   does not need to scan all channels.
8. If the password is rejected twice, the OLED shows `WRONG PASSWORD` and the setup AP reopens
   so the password can be retyped.
9. To change the Wi-Fi later: hold the **BOOT** button for **5 seconds** while the device is
   running, or send `RESETWIFI` over Serial. Holding **BOOT** during power-up also forgets the
   saved network.

Credentials are saved in the ESP32's NVS by WiFiManager, so later boots reconnect automatically.
While the network is missing the OLED shows `WIFI OFFLINE / Retrying...`; the reader keeps
working and joins the network the moment it appears — no reboot needed.

> The ESP32 radio is **2.4 GHz only** — a 5 GHz network name will never connect, even with the
> right password. Check the network name carefully; a `_5G` suffix usually means 5 GHz.
> The password is stored on the device and is never sent anywhere except to your router.
> If you configure the device from a phone that is sharing its own hotspot, joining `SmartRFID-Setup` may turn that hotspot off. Use a second phone/laptop or home Wi-Fi instead.

---

## 8. Why this is better than the original idea

- **One login, three roles.** Administrators, deans and teachers use the same sign-in form; navigation, data and reports change automatically.
- **Administrator-controlled access.** Accounts are created through audited RPCs, passwords can be reset, and disabling an account signs it out immediately.
- **Real scoping.** Deans are limited to their department (or the whole school when no department is set); teachers are limited to their linked staff record and own classes.
- **Teacher auto-fill is enforced, not typed twice.** The schedule reads the teacher from the enrollment record, so it can never drift.
- **Sessions are explicit.** Attendance is tied to a schedule and a day, instead of being one global stream.
- **Teacher controls the class.** The teacher's card is the remote: open/time-in → time-out → save, so students cannot time out early or keep scanning after the class is saved.
- **Manual fallback.** If the card is unavailable, staff can run the same cycle from Today's classes.
- **Session detail view.** Clicking a session shows the teacher, class time, per-student time-in/time-out/duration, and the full tap timeline, with print and session actions.
- **Class rosters on demand.** Every staff member can pull the correct scoped roster with RFID status and print it.
- **Sendable and printable reports.** Daily, session, student and faculty reports can be printed, saved as PDF, exported to Excel or sent by email.
- **Real validation.** Time order, teacher/room conflicts, enrollment membership, role checks, and mode gating are enforced.
- **Searchable pickers.** A school can have hundreds of teachers/students; plain dropdowns do not scale.
- **Backward compatible.** Existing cards still work until the first schedule exists, and legacy `user` accounts keep teacher-level access until reassigned.
- **Auditable.** Attendance history keeps subject/schedule/session references and survives subject/schedule deletion.
