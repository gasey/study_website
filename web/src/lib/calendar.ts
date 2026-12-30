import { deviceId } from "./device";
import { downloadOrShareFile } from "./nativeBridge";
import { reviewRequest } from "./review";
export const EVENT_KINDS = {
  notification: "Notification",
  deadline: "Last date",
  admit_card: "Admit card",
  exam: "Exam",
  answer_key: "Answer key",
  result: "Result",
} as const;
export type EventKind = keyof typeof EVENT_KINDS;
export type DatePrecision = "exact" | "month" | "quarter" | "tba";
export interface CalendarEvent {
  id: string;
  collection_id: string | null;
  exam_title: string | null;
  title: string;
  kind: EventKind;
  starts_on: string | null;
  ends_on: string | null;
  date_precision?: DatePrecision;
  tentative?: boolean;
  date_label?: string;
  vacancies?: string;
  pinned?: boolean;
  summary: string;
  source_url: string;
  source_reference: string;
  verification_note: string;
  verified_on: string;
  version: number;
  published_at: string | null;
  updated_at: string;
  state: "draft" | "published" | "archived";
}
export function formatEventSchedule(
  e: Pick<CalendarEvent, "starts_on" | "ends_on" | "date_precision" | "date_label">,
): string {
  if (e.date_label && e.date_label.trim()) return e.date_label.trim();
  const precision = e.date_precision || "exact";
  if (precision === "tba" || !e.starts_on) return "Date TBA";
  if (precision === "month") {
    return new Date(e.starts_on + "T12:00:00Z").toLocaleDateString("en-IN", {
      month: "short",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    });
  }
  if (precision === "quarter") {
    const dt = new Date(e.starts_on + "T12:00:00Z");
    const q = Math.floor(dt.getUTCMonth() / 3) + 1;
    return `Q${q} ${dt.getUTCFullYear()}`;
  }
  const start = dateLabel(e.starts_on);
  if (e.ends_on && e.ends_on !== e.starts_on) {
    return `${start} – ${dateLabel(e.ends_on)}`;
  }
  return start;
}
export interface CalendarPersonal {
  registered: boolean;
  following: string[];
  saved: string[];
  reminders: boolean;
  upcoming: CalendarEvent | null;
}
export async function calendarRead<T>(path: string): Promise<T> {
  const r = await fetch("/api" + path, {
    credentials: "include",
    headers: { "x-device-id": deviceId() },
  });
  if (!r.ok) {
    let m = "Calendar could not load";
    try {
      m = (await r.json()).detail || m;
    } catch {}
    throw new Error(m);
  }
  return r.json();
}
export const calendarPersonal = () =>
  calendarRead<CalendarPersonal>("/me/calendar");
export const calendarUpcoming = (kind?: EventKind, limit = 20) =>
  calendarRead<{ items: CalendarEvent[]; total: number }>(
    `/calendar/upcoming?limit=${limit}${kind ? `&kind=${encodeURIComponent(kind)}` : ""}`,
  );
export const calendarChange = (
  kind: "reminders" | "follow" | "save",
  body: unknown,
) => reviewRequest("/me/calendar/" + kind, body);
export const indiaToday = () => {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => p.find((x) => x.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
};
export const dayNumber = (s: string) => Date.parse(s + "T00:00:00Z") / 86400000;
export const dateLabel = (s: string) =>
  new Date(s + "T12:00:00Z").toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
const addDay = (s: string) =>
  new Date((dayNumber(s) + 1) * 86400000).toISOString().slice(0, 10);
const icsText = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");

export interface PersonalExamCalendarInput {
  examId: string;
  examTitle: string;
  examDate: string; // YYYY-MM-DD
  dailyGoal?: number;
  milestones?: number[];
  note?: string;
}

function foldIcsLines(lines: string[]): string {
  const enc = new TextEncoder();
  return (
    lines
      .map((line) => {
        let part = "",
          bytes = 0,
          out = "";
        for (const c of line) {
          const n = enc.encode(c).length;
          if (bytes + n > 75) {
            out += part + "\r\n";
            part = " ";
            bytes = 1;
          }
          part += c;
          bytes += n;
        }
        return out + part;
      })
      .join("\r\n") + "\r\n"
  );
}

function buildAlarmBlocks(title: string, milestones?: number[]): string[] {
  const daySet = new Set<number>([7, 1]);
  for (const d of milestones || []) {
    if (Number.isInteger(d) && d > 0 && d <= 365) daySet.add(d);
  }
  const orderedDays = Array.from(daySet).sort((a, b) => b - a);
  const blocks: string[] = [];
  for (const days of orderedDays) {
    blocks.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `TRIGGER:-P${days}D`,
      `DESCRIPTION:${icsText(`${title} is in ${days} ${days === 1 ? "day" : "days"} — open Finna to revise.`)}`,
      "END:VALARM",
    );
  }
  blocks.push(
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "TRIGGER:-PT2H",
    `DESCRIPTION:${icsText(`${title} starts soon — stay calm and double-check your admit card.`)}`,
    "END:VALARM",
  );
  return blocks;
}

/** RFC5545 all-day intervals use an exclusive end; lines fold at UTF-8 octets. */
export function buildCalendarIcs(events: CalendarEvent[]): string {
  const dated = events.filter((e) => e.starts_on && e.state === "published");
  if (!dated.length) return "";
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Finna//Exam Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...dated.flatMap((e) => [
      "BEGIN:VEVENT",
      `UID:${e.id}@study.hawayu.in`,
      `SEQUENCE:${e.version}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${e.starts_on!.replace(/-/g, "")}`,
      `DTEND;VALUE=DATE:${addDay(e.ends_on || e.starts_on!).replace(/-/g, "")}`,
      `SUMMARY:${icsText(e.title)}`,
      `DESCRIPTION:${icsText(e.summary + "\nOfficial source: " + e.source_url + "\n" + e.source_reference + "\nDate only; confirm exact reporting/closing time in the notice.")}`,
      `URL:${e.source_url}`,
      ...buildAlarmBlocks(e.title),
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return foldIcsLines(lines);
}

export function exportCalendar(events: CalendarEvent[]) {
  const folded = buildCalendarIcs(events);
  if (!folded) return;
  void downloadOrShareFile(
    new Blob([folded], { type: "text/calendar;charset=utf-8" }),
    "finna-exams.ics",
  );
}

export function buildPersonalExamIcs(target: PersonalExamCalendarInput): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(target.examDate)) return "";
  const studyUrl = `https://study.hawayu.in/exams/${encodeURIComponent(target.examId)}`;
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const descParts = [
    `Personal exam target set on Finna.`,
    target.dailyGoal ? `Daily pace goal: ${target.dailyGoal} questions/day.` : "",
    target.note?.trim() ? `Note: ${target.note.trim()}` : "",
    `Open study module: ${studyUrl}`,
  ].filter(Boolean);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Finna//Exam Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:exam-target-${target.examId}-${target.examDate}@study.hawayu.in`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${target.examDate.replace(/-/g, "")}`,
    `DTEND;VALUE=DATE:${addDay(target.examDate).replace(/-/g, "")}`,
    `SUMMARY:${icsText(`${target.examTitle} — Exam Day`)}`,
    `DESCRIPTION:${icsText(descParts.join("\n"))}`,
    `URL:${studyUrl}`,
    ...buildAlarmBlocks(target.examTitle, target.milestones),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return foldIcsLines(lines);
}

export function exportPersonalExamIcs(target: PersonalExamCalendarInput): string {
  const folded = buildPersonalExamIcs(target);
  if (!folded) return "";
  if (typeof Blob !== "undefined" && typeof document !== "undefined") {
    const safeSlug = target.examId.replace(/[^a-z0-9-]+/gi, "-").replace(/^-|-$/g, "") || "exam";
    void downloadOrShareFile(
      new Blob([folded], { type: "text/calendar;charset=utf-8" }),
      `finna-${safeSlug}-reminder.ics`,
    );
  }
  return folded;
}

export function googlePersonalExamUrl(target: PersonalExamCalendarInput): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(target.examDate)) return "";
  const studyUrl = `https://study.hawayu.in/exams/${encodeURIComponent(target.examId)}`;
  const details = [
    `Personal exam target on Finna.`,
    target.dailyGoal ? `Daily pace goal: ${target.dailyGoal} questions/day.` : "",
    target.note?.trim() ? `Note: ${target.note.trim()}` : "",
    `Study module: ${studyUrl}`,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    "https://calendar.google.com/calendar/render?" +
    new URLSearchParams({
      action: "TEMPLATE",
      text: `${target.examTitle} — Exam Day`,
      dates:
        target.examDate.replace(/-/g, "") +
        "/" +
        addDay(target.examDate).replace(/-/g, ""),
      details,
      ctz: "Asia/Kolkata",
    })
  );
}
export function googleCalendar(e: CalendarEvent) {
  if (!e.starts_on) return "";
  return (
    "https://calendar.google.com/calendar/render?" +
    new URLSearchParams({
      action: "TEMPLATE",
      text: e.title,
      dates:
        e.starts_on.replace(/-/g, "") +
        "/" +
        addDay(e.ends_on || e.starts_on).replace(/-/g, ""),
      details:
        e.summary +
        "\nOfficial source: " +
        e.source_url +
        "\nConfirm exact times in the official notice.",
      ctz: "Asia/Kolkata",
    })
  );
}

export type OwnedKind = 'personal'|'progress-test'|'exam-target';
export interface OwnedEntry {id:string;date:string;title:string;note:string;kind:OwnedKind;recurrence:7|14|null;collection_id:string|null;desk_id?:string|null;version:number}
export interface OwnedOccurrence {id:string;day:string;title:string;note:string;kind:OwnedKind;collection_id:string|null;version:number}
export interface CalendarFeed {version:number;active:boolean;url?:string}
export const ownedKindLabel:Record<OwnedKind,string>={'personal':'Personal','progress-test':'Progress test','exam-target':'My exam target'};
