import { Field, FieldControl, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import type { ReactNode } from "react";
import { ui } from "./styles";

interface TextFieldProps {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: ReactNode;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  autoComplete?: string;
}

/** Labelled text control. The label, hint and server error are wired to the
 *  control by the UI SDK Field, so screen readers read all three. */
export function TextField(p: TextFieldProps) {
  return (
    <Field name={p.name} invalid={p.error ? true : undefined}>
      <FieldLabel className={ui.label}>{p.label}</FieldLabel>
      {p.multiline ? (
        <Textarea
          rows={p.rows ?? 3}
          value={p.value}
          placeholder={p.placeholder}
          onValueChange={p.onChange}
          className={ui.input}
        />
      ) : (
        <Input
          value={p.value}
          placeholder={p.placeholder}
          autoComplete={p.autoComplete ?? "off"}
          onValueChange={p.onChange}
          className={ui.input}
        />
      )}
      {p.hint ? <FieldDescription className={ui.hint}>{p.hint}</FieldDescription> : null}
      {p.error ? <FieldError match className={ui.error}>{p.error}</FieldError> : null}
    </Field>
  );
}

export interface SelectOption { value: string; label: string; disabled?: boolean }
interface SelectGroup { label: string; options: SelectOption[] }

function option(o: SelectOption) {
  return <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>;
}

interface SelectFieldProps {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  groups?: SelectGroup[];
  error?: string;
  hint?: ReactNode;
}

/** A native select in a Field (the SDK's Select is a popup; a native list is the
 *  most reliable keyboard and screen-reader path for a short choice). */
export function SelectField(p: SelectFieldProps) {
  return (
    <Field name={p.name} invalid={p.error ? true : undefined}>
      <FieldLabel className={ui.label}>{p.label}</FieldLabel>
      <FieldControl
        render={<select />}
        value={p.value}
        onChange={e => p.onChange((e.target as unknown as HTMLSelectElement).value)}
        className={ui.select}
      >
        {p.options.map(option)}
        {p.groups?.map(group => (
          <optgroup key={group.label} label={group.label}>{group.options.map(option)}</optgroup>
        ))}
      </FieldControl>
      {p.hint ? <FieldDescription className={ui.hint}>{p.hint}</FieldDescription> : null}
      {p.error ? <FieldError match className={ui.error}>{p.error}</FieldError> : null}
    </Field>
  );
}

/** Reads one key of an Inertia errors bag (typed by the form's data keys). */
export function errorOf(errors: object, key: string): string | undefined {
  return (errors as Record<string, string | undefined>)[key];
}

/** A form-level or field-less error, announced when it appears. */
export function FormError({ message }: { message?: string }) {
  return message ? <p role="alert" className={ui.error}>{message}</p> : null;
}
