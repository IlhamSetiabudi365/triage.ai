import { createEvents, type DateArray, type EventAttributes } from "ics";
import type { Task, Urgency } from "./types";

const PRIORITY: Record<Urgency, number> = {
  High: 1,
  Medium: 5,
  Low: 7,
};

function nextDay(year: number, month: number, day: number): DateArray {
  const date = new Date(year, month - 1, day + 1);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()];
}

function parseDue(due: string): {
  start: DateArray;
  end?: DateArray;
  duration?: { hours: number };
} {
  const hasTime = due.includes("T");
  const datePart = due.slice(0, 10);
  const [year, month, day] = datePart.split("-").map(Number);

  if (!hasTime) {
    return {
      start: [year, month, day],
      end: nextDay(year, month, day),
    };
  }

  const timePart = due.slice(11).replace("Z", "").split(/[+-]/)[0];
  const [hour, minute] = timePart.split(":").map(Number);

  return {
    start: [year, month, day, hour || 0, minute || 0],
    duration: { hours: 1 },
  };
}

function injectPriority(ics: string, priorities: number[]): string {
  let index = 0;
  return ics.replace(/BEGIN:VEVENT/g, (match) => {
    const priority = priorities[index] ?? PRIORITY.Medium;
    index += 1;
    return `${match}\r\nPRIORITY:${priority}`;
  });
}

export function buildCalendarFile(tasks: Task[]): string {
  const dated = tasks.filter((task) => task.due_date);

  if (dated.length === 0) {
    return "";
  }

  const events: EventAttributes[] = dated.map((task) => {
    const when = parseDue(task.due_date as string);
    return {
      title: task.task_name,
      description: `Urgency: ${task.urgency}\n\n${task.description}`,
      start: when.start,
      ...(when.end ? { end: when.end } : { duration: when.duration! }),
      startInputType: "local",
      startOutputType: "local",
      productId: "triage.ai",
    };
  });

  const { error, value } = createEvents(events);
  if (error || !value) {
    throw error ?? new Error("Could not build calendar file");
  }

  return injectPriority(
    value,
    dated.map((task) => PRIORITY[task.urgency]),
  );
}
