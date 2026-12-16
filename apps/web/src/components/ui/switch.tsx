import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * An on/off switch. It is a native checkbox drawn as a track and knob, so `checked`,
 * `onChange`, labels, forms and keyboard (Space) work exactly as a checkbox does.
 */
function Switch({ className, ...props }: Omit<React.ComponentProps<'input'>, 'type'>) {
  return (
    <input
      type="checkbox"
      role="switch"
      data-slot="switch"
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-[2px] border border-input bg-muted transition-colors outline-none',
        'before:absolute before:top-0.5 before:left-0.5 before:size-3.5 before:rounded-[1px] before:bg-muted-foreground before:transition-transform',
        'checked:border-primary checked:bg-primary checked:before:translate-x-4 checked:before:bg-primary-foreground',
        'focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60',
        className,
      )}
      {...props}
    />
  );
}

export { Switch };
