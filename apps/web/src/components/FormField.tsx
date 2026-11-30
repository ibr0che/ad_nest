import { useId, type ComponentProps } from 'react';
import { CircleAlertIcon, CircleCheckIcon } from '@/components/icons';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** Labelled input with an inline validation message. Spread react-hook-form's register() into it. */
export function FormField({
  label,
  error,
  ...input
}: { label: string; error?: string } & ComponentProps<typeof Input>) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        {...input}
      />
      {error ? (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert variant="destructive">
      <CircleAlertIcon className="warning-icon" aria-hidden />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

export function FormSuccess({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert>
      <CircleCheckIcon aria-hidden />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
