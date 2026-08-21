# triage.ai

Type a note. It becomes tasks in Notion. If anything has a due date, you can download a calendar file.

No extra screens. No task list. Notion is the only store.

## Setup

1. Create an integration at [notion.so/my-integrations](https://www.notion.so/my-integrations). Copy the secret (`NOTION_API_KEY`).
2. Make a database with these properties, named exactly:

   | Property    | Type      |
   | ----------- | --------- |
   | Task Name   | Title     |
   | Description | Rich text |
   | Due Date    | Date      |
   | Urgency     | Select: Low, Medium, High |

3. Connect that database to the integration (••• → Connections).
4. Copy the database ID from its URL (the 32-character value before `?v=`), or paste the whole URL. That is `NOTION_DATABASE_ID`.
5. Create a Gemini key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey). That is `GEMINI_API_KEY`.
6. Copy env and run:

```bash
cp .env.local.example .env.local
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

The model call lives in `lib/ai.ts`. Swap that file if you want a different provider.
