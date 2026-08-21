export const URGENCY_VALUES = ["Low", "Medium", "High"] as const;
export type Urgency = (typeof URGENCY_VALUES)[number];

export const NOTION_PROPERTIES = {
  taskName: "Task Name",
  description: "Description",
  dueDate: "Due Date",
  urgency: "Urgency",
} as const;

export type Task = {
  id: string;
  task_name: string;
  description: string;
  due_date: string | null;
  urgency: Urgency;
};

export type CreateAction = {
  type: "create";
  task_name: string;
  description: string;
  due_date: string | null;
  urgency: Urgency;
};

export type UpdateFields = {
  task_name?: string;
  description?: string;
  due_date?: string | null;
  urgency?: Urgency;
};

export type UpdateAction = {
  type: "update";
  target_id: string;
  fields: UpdateFields;
};

export type DeleteAction = {
  type: "delete";
  target_id: string;
};

export type UnclearAction = {
  type: "unclear";
  message: string;
};

export type Action = CreateAction | UpdateAction | DeleteAction | UnclearAction;

export function isUrgency(value: unknown): value is Urgency {
  return (
    typeof value === "string" &&
    (URGENCY_VALUES as readonly string[]).includes(value)
  );
}
