import {
  Client,
  extractNotionId,
  isFullDatabase,
  isFullPage,
  type CreatePageParameters,
  type PageObjectResponse,
} from "@notionhq/client";
import {
  isUrgency,
  NOTION_PROPERTIES,
  type Task,
  type UpdateFields,
  type Urgency,
} from "./types";

const notion = new Client({
  auth: process.env.NOTION_API_KEY,
});

let cachedDataSourceId: string | null = null;

type PageProperties = NonNullable<CreatePageParameters["properties"]>;

function requireEnv(name: "NOTION_API_KEY" | "NOTION_DATABASE_ID"): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

function resolveDatabaseId(raw: string): string {
  const trimmed = raw.trim().replace(/^["']|["']$/g, "");
  const extracted = extractNotionId(trimmed);
  if (extracted) {
    return extracted;
  }
  throw new Error(
    "NOTION_DATABASE_ID isn't a valid database ID. Paste the 32-character ID from the database URL, or the full database URL.",
  );
}

async function getDataSourceId(): Promise<string> {
  if (cachedDataSourceId) {
    return cachedDataSourceId;
  }

  requireEnv("NOTION_API_KEY");
  const rawDatabaseId = requireEnv("NOTION_DATABASE_ID");
  const databaseId = resolveDatabaseId(rawDatabaseId);
  const database = await notion.databases.retrieve({
    database_id: databaseId,
  });

  if (!isFullDatabase(database) || database.data_sources.length === 0) {
    throw new Error("No data source found for this Notion database");
  }

  cachedDataSourceId = database.data_sources[0].id;
  return cachedDataSourceId;
}

function plainText(
  items: Array<{ plain_text: string }> | undefined,
): string {
  return (items ?? []).map((item) => item.plain_text).join("");
}

function readTaskName(properties: PageObjectResponse["properties"]): string {
  const prop = properties[NOTION_PROPERTIES.taskName];
  if (prop?.type === "title") {
    return plainText(prop.title);
  }
  return "";
}

function readDescription(properties: PageObjectResponse["properties"]): string {
  const prop = properties[NOTION_PROPERTIES.description];
  if (prop?.type === "rich_text") {
    return plainText(prop.rich_text);
  }
  return "";
}

function readDueDate(properties: PageObjectResponse["properties"]): string | null {
  const prop = properties[NOTION_PROPERTIES.dueDate];
  if (prop?.type === "date") {
    return prop.date?.start ?? null;
  }
  return null;
}

function readUrgency(properties: PageObjectResponse["properties"]): Urgency {
  const prop = properties[NOTION_PROPERTIES.urgency];
  if (prop?.type === "select" && isUrgency(prop.select?.name)) {
    return prop.select.name;
  }
  return "Medium";
}

function mapPage(page: PageObjectResponse): Task {
  return {
    id: page.id,
    task_name: readTaskName(page.properties),
    description: readDescription(page.properties),
    due_date: readDueDate(page.properties),
    urgency: readUrgency(page.properties),
  };
}

function textItem(content: string) {
  return { text: { content } };
}

function toNotionProperties(fields: {
  task_name?: string;
  description?: string;
  due_date?: string | null;
  urgency?: Urgency;
}): PageProperties {
  const properties: PageProperties = {};

  if (fields.task_name !== undefined) {
    properties[NOTION_PROPERTIES.taskName] = {
      title: [textItem(fields.task_name)],
    };
  }

  if (fields.description !== undefined) {
    properties[NOTION_PROPERTIES.description] = {
      rich_text: [textItem(fields.description)],
    };
  }

  if (fields.due_date !== undefined) {
    properties[NOTION_PROPERTIES.dueDate] = {
      date: fields.due_date ? { start: fields.due_date } : null,
    };
  }

  if (fields.urgency !== undefined) {
    properties[NOTION_PROPERTIES.urgency] = {
      select: { name: fields.urgency },
    };
  }

  return properties;
}

/**
 * Retrieval seam for the task list the model matches against.
 *
 * Today this paginates the full non-trashed data source. `context.input` is
 * unused; later it can drive a targeted search without changing parseInput()
 * or the UI.
 */
export async function getTasks(context?: {
  input?: string;
}): Promise<Task[]> {
  void context?.input;

  const dataSourceId = await getDataSourceId();
  const tasks: Task[] = [];
  let startCursor: string | undefined;

  do {
    const response = await notion.dataSources.query({
      data_source_id: dataSourceId,
      start_cursor: startCursor,
      page_size: 100,
      result_type: "page",
    });

    for (const result of response.results) {
      if (isFullPage(result)) {
        tasks.push(mapPage(result));
      }
    }

    startCursor = response.has_more
      ? (response.next_cursor ?? undefined)
      : undefined;
  } while (startCursor);

  return tasks;
}

export async function createTask(input: {
  task_name: string;
  description: string;
  due_date: string | null;
  urgency: Urgency;
}): Promise<Task> {
  const dataSourceId = await getDataSourceId();
  const page = await notion.pages.create({
    parent: {
      type: "data_source_id",
      data_source_id: dataSourceId,
    },
    properties: toNotionProperties(input),
  });

  if (isFullPage(page)) {
    return mapPage(page);
  }

  return { id: page.id, ...input };
}

export async function updateTask(
  pageId: string,
  fields: UpdateFields,
): Promise<void> {
  const properties = toNotionProperties(fields);
  if (Object.keys(properties).length === 0) {
    return;
  }

  await notion.pages.update({
    page_id: pageId,
    properties,
  });
}

export async function archiveTask(pageId: string): Promise<void> {
  await notion.pages.update({
    page_id: pageId,
    in_trash: true,
  });
}
