import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from "@ui-sdk/react/tooltip"
import type { ReactElement } from "react"

export function Tip({ children, text, shortcut }: { children: ReactElement; text: string; shortcut?: string }) {
  return <Tooltip type="description" shortcut={shortcut}>
    <TooltipTrigger render={children} />
    <TooltipContent className="tip">
      {text}
      {shortcut && <TooltipShortcut render={<kbd />} />}
    </TooltipContent>
  </Tooltip>
}
