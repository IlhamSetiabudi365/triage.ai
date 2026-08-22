"use client";

import { useState } from "react";
import { InputBox } from "@/components/InputBox";
import { NeuralBackground } from "@/components/NeuralBackground";
import { ResultsPanel } from "@/components/ResultsPanel";

function localToday(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export default function Home() {
  const [value, setValue] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);
  const [ics, setIcs] = useState<string | null>(null);
  const [typingTick, setTypingTick] = useState(0);

  function handleChange(next: string) {
    setValue(next);
    setTypingTick((tick) => tick + 1);
  }

  async function submit() {
    const input = value.trim();
    if (!input || loading) {
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, today: localToday() }),
      });
      const data = (await response.json()) as {
        messages?: string[];
        ics?: string | null;
        error?: string;
      };

      if (!response.ok) {
        setMessages([data.error ?? "Something went wrong. Try again."]);
        setIcs(null);
        return;
      }

      setMessages(data.messages ?? []);
      setIcs(data.ics ?? null);
    } catch {
      setMessages(["Something went wrong. Try again."]);
      setIcs(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen px-4 py-20">
      <NeuralBackground typingTick={typingTick} processing={loading} />
      <div className="relative z-10 mx-auto w-full max-w-xl">
        <h1 className="mb-12 text-4xl font-light text-gray-900">triage.ai</h1>
        <InputBox
          value={value}
          loading={loading}
          onChange={handleChange}
          onSubmit={submit}
        />
        <ResultsPanel messages={messages} ics={ics} />
      </div>
    </main>
  );
}
