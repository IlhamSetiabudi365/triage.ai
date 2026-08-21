import { GoogleGenAI } from "@google/genai";
import {
  isUrgency,
  type Action,
  type Task,
  type UpdateFields,
  type Urgency,
} from "./types";

// Swap this file to use OpenAI, Anthropic, or xAI instead of Gemini —
// parseInput() is the only LLM entry point the rest of the app depends on.
// GEMINI_API_KEY would become OPENAI_API_KEY, ANTHROPIC_API_KEY, or XAI_API_KEY.

const SYSTEM_PROMPT = `You are TriageAI's task parser. You convert a user's freeform note into structured actions against their task database.

You will receive: today's date, the user's current tasks as JSON (id, task_name, description, due_date, urgency), and the user's new input.

Return ONLY a JSON array of action objects — no prose, no markdown fences, nothing else. Each object is one of:

{"type": "create", "task_name": string, "description": string, "due_date": "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm:ss" or null, "urgency": "Low" | "Medium" | "High"}

{"type": "update", "target_id": string, "fields": {only the properties that should change, same keys as above}}

{"type": "delete", "target_id": string}

{"type": "unclear", "message": string} — use this when you can't confidently tell which existing task is meant, or the instruction is genuinely ambiguous. Never guess on an update or delete.

Rules:
- target_id must be an id that exists in the provided task list — never invent one.
- Resolve relative dates ("tomorrow", "next Friday") against today's date.
- A single input can produce several actions at once — return all of them in the array.
- If urgency isn't mentioned for a new task, default to "Medium".
- If description isn't mentioned, use an empty string. If no due date is mentioned, use null.`;

export class ParseError extends Error {
  constructor(message = "Could not parse that note.") {
    super(message);
    this.name = "ParseError";
  }
}

function client() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new ParseError("GEMINI_API_KEY is not set");
  }
  return new GoogleGenAI({ apiKey });
}

function asDueDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    return null;
  }
  return value;
}

function asUrgency(value: unknown, fallback: Urgency = "Medium"): Urgency {
  return isUrgency(value) ? value : fallback;
}

function asUpdateFields(value: unknown): UpdateFields | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const raw = value as Record<string, unknown>;
  const fields: UpdateFields = {};

  if ("task_name" in raw && typeof raw.task_name === "string") {
    fields.task_name = raw.task_name;
  }
  if ("description" in raw && typeof raw.description === "string") {
    fields.description = raw.description;
  }
  if ("due_date" in raw) {
    fields.due_date = asDueDate(raw.due_date);
  }
  if ("urgency" in raw) {
    if (!isUrgency(raw.urgency)) {
      return null;
    }
    fields.urgency = raw.urgency;
  }

  return fields;
}

function normalizeAction(raw: unknown): Action | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const item = raw as Record<string, unknown>;

  switch (item.type) {
    case "create": {
      if (typeof item.task_name !== "string" || !item.task_name.trim()) {
        return null;
      }
      return {
        type: "create",
        task_name: item.task_name.trim(),
        description:
          typeof item.description === "string" ? item.description : "",
        due_date: asDueDate(item.due_date),
        urgency: asUrgency(item.urgency),
      };
    }
    case "update": {
      if (typeof item.target_id !== "string" || !item.target_id) {
        return null;
      }
      const fields = asUpdateFields(item.fields);
      if (!fields) {
        return null;
      }
      return { type: "update", target_id: item.target_id, fields };
    }
    case "delete": {
      if (typeof item.target_id !== "string" || !item.target_id) {
        return null;
      }
      return { type: "delete", target_id: item.target_id };
    }
    case "unclear": {
      if (typeof item.message !== "string" || !item.message.trim()) {
        return null;
      }
      return { type: "unclear", message: item.message.trim() };
    }
    default:
      return null;
  }
}

function extractActions(parsed: unknown): Action[] {
  let list: unknown[] | null = null;

  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (
    parsed &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { actions?: unknown }).actions)
  ) {
    list = (parsed as { actions: unknown[] }).actions;
  }

  if (!list) {
    throw new ParseError();
  }

  const actions = list
    .map(normalizeAction)
    .filter((action): action is Action => action !== null);

  if (actions.length === 0) {
    throw new ParseError();
  }

  return actions;
}

function userPayload(input: string, tasks: Task[], today: string): string {
  return `Return a JSON object of the form {"actions":[...]} with the action array described in the system instructions.

Today's date: ${today}

Current tasks:
${JSON.stringify(tasks)}

User input:
${input}`;
}

async function callModel(
  ai: GoogleGenAI,
  input: string,
  tasks: Task[],
  today: string,
): Promise<string> {
  const response = await ai.models.generateContent({
    model: "gemini-3.6-flash",
    contents: userPayload(input, tasks, today),
    config: {
      systemInstruction: SYSTEM_PROMPT,
      temperature: 0,
      responseMimeType: "application/json",
    },
  });

  const content = response.text;
  if (!content) {
    throw new ParseError("Gemini returned an empty reply.");
  }
  return content;
}

function geminiErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed.error?.message?.includes("no longer available")) {
      return "The Gemini model is unavailable for this API key.";
    }
    if (parsed.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // not JSON
  }
  return raw.slice(0, 180) || "Could not parse that note.";
}

function parseJsonPayload(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(trimmed) as unknown;
}

export async function parseInput(
  input: string,
  tasks: Task[],
  today: string,
): Promise<Action[]> {
  const ai = client();

  const attempt = async () => {
    const content = await callModel(ai, input, tasks, today);
    return extractActions(parseJsonPayload(content));
  };

  try {
    return await attempt();
  } catch (error) {
    if (error instanceof ParseError && error.message.includes("GEMINI_API_KEY")) {
      throw error;
    }
    const status =
      error && typeof error === "object" && "status" in error
        ? Number((error as { status?: unknown }).status)
        : 0;
    if (status === 401 || status === 403 || status === 404) {
      throw new ParseError(geminiErrorMessage(error));
    }
    try {
      return await attempt();
    } catch (retryError) {
      throw new ParseError(
        retryError instanceof ParseError
          ? retryError.message
          : geminiErrorMessage(retryError),
      );
    }
  }
}
