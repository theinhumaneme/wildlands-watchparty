import { useId } from "react";
import { TUNING } from "../../shared/constants";
import { Icon } from "./Icon";
import { tuned, type OwnTuning, type Tuning } from "../../shared/tracks";

const FIELDS = {
  audioDelay: { label: "Delay", unit: "s", less: "Sound earlier", more: "Sound later" },
  subtitleDelay: { label: "Delay", unit: "s", less: "Subtitles earlier", more: "Subtitles later" },
  subtitleSize: { label: "Size", unit: "%", less: "Smaller subtitles", more: "Larger subtitles" },
  subtitlePosition: { label: "Vertical position", unit: "%", less: "Lower subtitles", more: "Higher subtitles" },
};

interface TuningPanelProps {
  title: string;
  names: (keyof Tuning)[];
  isHost: boolean;
  host: Tuning;
  own: OwnTuning;
  tune: (change: OwnTuning) => void;
}

/** A button that opens some settings. The host sets them for everyone, and guests can change each for themselves. */
export function TuningPanel({ title, names, isHost, host, own, tune }: TuningPanelProps) {
  const id = useId();
  const values = tuned(own, host);
  const isOwn = names.some((name) => own[name] !== undefined);
  return (
    <div className="tuning">
      <button className="icon-button" popoverTarget={id}>
        <Icon name="settings" />
        <span className="tip">{title}</span>
      </button>
      <div id={id} popover="auto" className="panel" role="group" aria-label={title}>
        <h2>{title}</h2>
        {names.map((name) => (
          <Stepper
            key={name}
            {...FIELDS[name]}
            {...TUNING[name]}
            value={values[name]}
            onChange={(value) => tune({ [name]: value })}
          />
        ))}
        {isHost ? (
          <p>For everyone who hasn't set their own.</p>
        ) : isOwn ? (
          <button onClick={() => tune(Object.fromEntries(names.map((name) => [name, undefined])))}>
            Use host's settings
          </button>
        ) : (
          <p>Set by the host. Change it to have your own.</p>
        )}
      </div>
    </div>
  );
}

interface StepperProps {
  label: string;
  unit: string;
  less: string;
  more: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

function Stepper({ label, unit, less, more, value, min, max, step, onChange }: StepperProps) {
  const id = useId();
  const set = (wanted: number) => {
    const allowed = Math.max(min, Math.min(max, Math.round(wanted * 100) / 100));
    if (allowed !== value) {
      onChange(allowed);
    }
    return allowed;
  };
  return (
    <div className="stepper">
      <label htmlFor={id}>
        {label} ({unit})
      </label>
      <button aria-label={less} disabled={value <= min} onClick={() => set(value - step)}>
        −
      </button>
      <input
        key={value} // Shows the new value, and otherwise leaves alone what's being typed
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        defaultValue={value}
        onBlur={({ target }) => {
          target.value = String(set(target.value === "" ? value : target.valueAsNumber));
        }}
        onKeyDown={({ key, currentTarget }) => key === "Enter" && currentTarget.blur()}
      />
      <button aria-label={more} disabled={value >= max} onClick={() => set(value + step)}>
        +
      </button>
    </div>
  );
}
