import type { ComponentPropsWithRef } from "react"
import { Tip } from "./Tip"

export function IconButton({ label, tip, shortcut, className, type = "button", ...props }:
  Omit<ComponentPropsWithRef<"button">, "aria-label"> & { label: string; tip?: string; shortcut?: string }) {
  const button = <button {...props} type={type} className={className ? `icon-btn ${className}` : "icon-btn"}
    aria-label={label} />
  return tip ? <Tip text={tip} shortcut={shortcut}>{button}</Tip> : button
}
