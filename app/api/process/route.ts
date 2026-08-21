import { NextResponse } from "next/server";
import { ParseError, parseInput } from "@/lib/ai";
import { buildCalendarFile } from "@/lib/ics";
import {
  archiveTask,
  createTask,
  getTasks,
  updateTask,
} from "@/lib/notion";
import {
  isUrgency,
  type Action,
  type Task,
  type UpdateFields,
} from "@/lib/types";

function notionPublicMessage(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code)
      : null;
  const text = error instanceof Error ? error.message : "";

  if (
    code === "invalid_request_url" ||
    text.includes("NOTION_DATABASE_ID isn't a valid")
  ) {
    return "NOTION_DATABASE_ID isn't a valid database ID. Paste the 32-character ID from the database URL, or the full database URL.";
  }
  if (code === "object_not_found") {
    return "Notion couldn't find that database. Open the database as a page, copy its ID, and connect it to the triage.ai integration.";
  }
  if (code === "unauthorized") {
    return "Notion rejected the API key. Check NOTION_API_KEY.";
  }
  if (text.includes("is not set") || text.includes("No data source")) {
    return text;
  }
  return "Something went wrong. Try again.";
}

function weekdayLabel(due: string): string {
  const [year, month, day] = due.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    weekday: "short",
  });
}

function createMessage(task: Task): string {
  const due = task.due_date ? `due ${weekdayLabel(task.due_date)}, ` : "";
  return `Created '${task.task_name}' — ${due}${task.urgency}`;
}

function updateMessage(existing: Task, fields: UpdateFields): string {
  const name = fields.task_name ?? existing.task_name;
  const parts: string[] = [];

  if (fields.due_date !== undefined) {
    parts.push(
      fields.due_date
        ? `due date moved to ${weekdayLabel(fields.due_date)}`
        : "due date cleared",
    );
  }
  if (fields.urgency !== undefined) {
    parts.push(`urgency set to ${fields.urgency}`);
  }
  if (fields.task_name !== undefined) {
    parts.push(`renamed to '${fields.task_name}'`);
  }
  if (fields.description !== undefined) {
    parts.push("description updated");
  }

  return parts.length > 0
    ? `Updated '${name}' — ${parts.join(", ")}`
    : `Updated '${name}'`;
}

function mergeTask(existing: Task, fields: UpdateFields): Task {
  return {
    ...existing,
    ...fields,
    due_date:
      fields.due_date !== undefined ? fields.due_date : existing.due_date,
  };
}

function sanitizeUpdateFields(fields: UpdateFields): UpdateFields | null {
  const next: UpdateFields = {};

  if (fields.task_name !== undefined) {
    next.task_name = fields.task_name;
  }
  if (fields.description !== undefined) {
    next.description = fields.description;
  }
  if (fields.due_date !== undefined) {
    next.due_date = fields.due_date;
  }
  if (fields.urgency !== undefined) {
    if (!isUrgency(fields.urgency)) {
      return null;
    }
    next.urgency = fields.urgency;
  }

  return next;
}

async function executeAction(
  action: Action,
  byId: Map<string, Task>,
): Promise<{ message: string; calendarTask?: Task }> {
  switch (action.type) {
    case "unclear":
      return { message: action.message };

    case "create": {
      const created = await createTask({
        task_name: action.task_name,
        description: action.description,
        due_date: action.due_date,
        urgency: isUrgency(action.urgency) ? action.urgency : "Medium",
      });
      byId.set(created.id, created);
      return {
        message: createMessage(created),
        calendarTask: created.due_date ? created : undefined,
      };
    }

    case "update": {
      const existing = byId.get(action.target_id);
      if (!existing) {
        return {
          message:
            "Couldn't match that task to anything in the list — nothing was changed.",
        };
      }

      const fields = sanitizeUpdateFields(action.fields);
      if (!fields) {
        return {
          message: `Couldn't update '${existing.task_name}' — urgency must be Low, Medium, or High.`,
        };
      }

      await updateTask(action.target_id, fields);
      const merged = mergeTask(existing, fields);
      byId.set(merged.id, merged);
      return {
        message: updateMessage(existing, fields),
        calendarTask: merged.due_date ? merged : undefined,
      };
    }

    case "delete": {
      const existing = byId.get(action.target_id);
      if (!existing) {
        return {
          message:
            "Couldn't match that task to anything in the list — nothing was changed.",
        };
      }

      await archiveTask(action.target_id);
      byId.delete(action.target_id);
      return { message: `Removed '${existing.task_name}'` };
    }
  }
}

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "That request was not valid." },
      { status: 400 },
    );
  }

  const input =
    typeof body === "object" &&
    body !== null &&
    "input" in body &&
    typeof body.input === "string"
      ? body.input.trim()
      : "";
  const today =
    typeof body === "object" &&
    body !== null &&
    "today" in body &&
    typeof body.today === "string" &&
    body.today
      ? body.today
      : new Date().toISOString().slice(0, 10);

  if (!input) {
    return NextResponse.json(
      { error: "Type something first." },
      { status: 400 },
    );
  }

  try {
    const tasks = await getTasks({ input });
    const knownIds = new Set(tasks.map((task) => task.id));
    const byId = new Map(tasks.map((task) => [task.id, task]));

    let actions: Action[];
    try {
      actions = await parseInput(input, tasks, today);
    } catch (error) {
      const message =
        error instanceof ParseError
          ? error.message
          : "Could not parse that note. Try again.";
      return NextResponse.json({ error: message }, { status: 502 });
    }

    const messages: string[] = [];
    const calendarTasks: Task[] = [];

    for (const action of actions) {
      if (
        (action.type === "update" || action.type === "delete") &&
        !knownIds.has(action.target_id)
      ) {
        messages.push(
          "Couldn't match that task to anything in the list — nothing was changed.",
        );
        continue;
      }

      try {
        const result = await executeAction(action, byId);
        messages.push(result.message);
        if (result.calendarTask) {
          calendarTasks.push(result.calendarTask);
        }
      } catch {
        messages.push(
          messages.length > 0
            ? "Notion couldn't apply the rest of that. Earlier changes were saved."
            : "Notion couldn't apply that. Nothing was changed.",
        );
        break;
      }
    }

    let ics: string | null = null;
    if (calendarTasks.length > 0) {
      try {
        const file = buildCalendarFile(calendarTasks);
        ics = file || null;
      } catch {
        ics = null;
      }
    }

    return NextResponse.json({ messages, ics });
  } catch (error) {
    return NextResponse.json(
      { error: notionPublicMessage(error) },
      { status: 500 },
    );
  }
}
