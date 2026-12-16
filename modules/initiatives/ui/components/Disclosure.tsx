import { useId, type ReactNode } from "react";
import { Button } from "@ui-sdk/react/button";
import { ui } from "../../../organization/ui/components";

/** A button that shows or hides a region. Native keyboard, no animation. */
export function Disclosure(p: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  triggerId?: string;
  children: ReactNode;
}) {
  const region = useId();
  return (
    <div>
      <Button
        id={p.triggerId}
        className={ui.quiet}
        aria-expanded={p.open}
        aria-controls={region}
        onClick={() => p.onOpenChange(!p.open)}
      >
        {p.label}
      </Button>
      <div id={region} hidden={!p.open}>{p.open ? p.children : null}</div>
    </div>
  );
}
