"use client";

import { useEffect, useRef } from "react";

type InputBoxProps = {
  value: string;
  loading: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
};

export function InputBox({
  value,
  loading,
  onChange,
  onSubmit,
}: InputBoxProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  return (
    <div>
      <textarea
        ref={textareaRef}
        value={value}
        rows={3}
        placeholder="What needs doing?"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (!loading && value.trim()) {
              onSubmit();
            }
          }
        }}
        className={`w-full resize-none overflow-hidden rounded-lg border bg-white px-4 py-3 text-base text-gray-900 placeholder:text-gray-400 outline-none ${
          loading
            ? "border-gray-300 animate-pulse"
            : "border-gray-200 focus:border-gray-400"
        }`}
      />
      <p className="mt-2 text-sm text-gray-400">made by Ilham Setiabudi</p>
    </div>
  );
}
