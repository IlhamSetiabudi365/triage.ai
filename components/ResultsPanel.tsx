"use client";

type ResultsPanelProps = {
  messages: string[];
  ics: string | null;
};

export function ResultsPanel({ messages, ics }: ResultsPanelProps) {
  if (messages.length === 0 && !ics) {
    return null;
  }

  const downloadHref = ics
    ? `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`
    : null;

  return (
    <div
      key={`${messages.join("\n")}|${ics ?? ""}`}
      className="mt-10 space-y-3 fade-in"
    >
      {messages.map((message, index) => (
        <p key={`${index}-${message}`} className="text-sm text-gray-500">
          {message}
        </p>
      ))}
      {downloadHref ? (
        <a
          href={downloadHref}
          download="triage.ai.ics"
          className="inline-block text-sm text-gray-500 underline underline-offset-2"
        >
          Download calendar file
        </a>
      ) : null}
    </div>
  );
}
