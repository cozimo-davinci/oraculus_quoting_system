import { Bot } from 'lucide-react';

interface AiSuggestionsProps {
  suggestions: Array<{ label: string; prompt: string }>;
  onSelect: (prompt: string) => void;
  disabled?: boolean;
}

export function AiSuggestions({ suggestions, onSelect, disabled }: AiSuggestionsProps) {
  return (
    <div className="flex flex-wrap gap-2 justify-center">
      {suggestions.map((item) => (
        <button
          key={item.label}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(item.prompt)}
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/90 hover:bg-accent hover:border-primary/40 px-3.5 py-2 text-xs font-medium text-foreground shadow-2xs transition-all cursor-pointer disabled:opacity-50"
        >
          <Bot className="w-3.5 h-3.5 text-primary shrink-0" />
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
