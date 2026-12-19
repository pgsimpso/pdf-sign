import React from 'react';
import { Check } from 'lucide-react';
import type { InkColorPreset } from '../types';

export const DRAW_INK_OPTIONS: ReadonlyArray<{
  id: Exclude<InkColorPreset, 'original'>;
  label: string;
  hex: string;
}> = [
  { id: 'navy', label: 'Navy', hex: '#142454' },
  { id: 'black', label: 'Black', hex: '#0f172a' },
  { id: 'blue', label: 'Blue', hex: '#183ea8' },
];

export const DRAW_INK_HEX: Record<Exclude<InkColorPreset, 'original'>, string> = {
  black: '#0f172a',
  blue: '#183ea8',
  navy: '#142454',
};

interface InkSwatchPickerProps {
  value: InkColorPreset;
  onChange: (next: Exclude<InkColorPreset, 'original'>) => void;
}

export const InkSwatchPicker: React.FC<InkSwatchPickerProps> = ({ value, onChange }) => (
  <div className="flex items-center gap-2">
    {DRAW_INK_OPTIONS.map((c) => {
      const active = value === c.id;
      return (
        <button
          key={c.id}
          type="button"
          onClick={() => onChange(c.id)}
          title={c.label}
          aria-label={c.label}
          aria-pressed={active}
          style={{ backgroundColor: c.hex }}
          className={`w-5 h-5 rounded-full flex items-center justify-center transition ${
            active ? 'ring-2 ring-offset-2 ring-sign-navy' : 'hover:scale-110'
          }`}
        >
          {active && <Check className="w-3 h-3 text-white stroke-[3]" />}
        </button>
      );
    })}
  </div>
);
