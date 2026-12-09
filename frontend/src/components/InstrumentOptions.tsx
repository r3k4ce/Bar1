import type { InstrumentCategory, InstrumentOption } from "../types/music";

const INSTRUMENT_CATEGORIES: readonly InstrumentCategory[] = [
  "Keys",
  "Bass",
  "Guitar",
  "Orchestral",
  "Synth",
];

interface InstrumentOptionsProps {
  instruments: readonly InstrumentOption[];
  optgroupClassName?: string;
  optionClassName?: string;
}

export function InstrumentOptions({
  instruments,
  optgroupClassName,
  optionClassName,
}: InstrumentOptionsProps) {
  return (
    <>
      {INSTRUMENT_CATEGORIES.map((category) => {
        const items = instruments.filter((item) => item.category === category);
        if (items.length === 0) {
          return null;
        }
        return (
          <optgroup key={category} label={category} className={optgroupClassName}>
            {items.map((item) => (
              <option key={item.id} value={item.id} className={optionClassName}>
                {item.label}
              </option>
            ))}
          </optgroup>
        );
      })}
    </>
  );
}
