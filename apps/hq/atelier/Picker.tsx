import { useRef, useState } from "react"
import {
  Combobox, ComboboxContent, ComboboxEmpty, ComboboxGroup, ComboboxGroupLabel, ComboboxInput, ComboboxItem,
  ComboboxItemIndicator, ComboboxItemText, ComboboxList, ComboboxTrigger,
} from "@ui-sdk/react/combobox"
import {
  CaretSortIcon, CheckIcon, CommitIcon, CubeIcon, LayersIcon, MagnifyingGlassIcon,
} from "@radix-ui/react-icons"
import "./picker.css"

type Choice = { id: string; name: string; detail?: string }

export function Picker({ label, value, choices, disabled, placeholder, onChange }: {
  label: "Project" | "Model" | "Template"
  value: string
  choices: Choice[]
  disabled: boolean
  placeholder: string
  onChange: (id: string) => void
}) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null)
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const restoreFocus = useRef(false)
  const search = useRef<HTMLInputElement>(null)
  const project = label === "Project"
  const Icon = project ? CubeIcon : LayersIcon
  const selected = choices.find(c => c.id === value)
  const custom = query.trim()
  const offerCustom = label === "Model" && /^[^\s/]+\/\S+$/.test(custom) && !choices.some(c => c.id === custom)
  const options = offerCustom ? [{ id: custom, name: custom, detail: "Use custom ID" }, ...choices] : choices
  const agents = options.filter(c => c.id.startsWith("agent:"))
  const regular = options.filter(c => !c.id.startsWith("agent:"))
  function option(choice: Choice) {
    return <ComboboxItem key={choice.id} value={choice.id} label={choice.name}
      keywords={project ? [choice.detail ?? ""] : [choice.id, choice.detail ?? ""]} className="picker-option">
      <Icon aria-hidden="true" />
      <ComboboxItemText className="picker-name" title={project ? choice.name : choice.id}>{choice.name}</ComboboxItemText>
      {project && choice.detail ? <Branch name={choice.detail} /> : <span className="picker-detail">{choice.detail}</span>}
      <ComboboxItemIndicator><CheckIcon aria-hidden="true" /></ComboboxItemIndicator>
    </ComboboxItem>
  }

  return <div className="picker">
    <div className="picker-label">{label}{label !== "Template" && <span>Optional</span>}</div>
    <Combobox<string> disabled={disabled} value={selected?.id ?? null} query={query} open={open}
      autoHighlight filter="contains" onQueryChange={setQuery}
      onOpenChange={(next, { reason }) => {
        if (next) setQuery("")
        restoreFocus.current = reason === "item-press" || reason === "escape-key"
        setOpen(next)
      }}
      onOpenChangeComplete={next => {
        if (next) search.current?.focus()
        else if (restoreFocus.current) button?.focus()
      }}
      onValueChange={id => { if (id !== null) onChange(id) }}>
      <ComboboxTrigger ref={setButton} className="picker-button" type="button"
        aria-label={`${label}: ${selected?.name ?? placeholder}`}>
        <Icon aria-hidden="true" />
        <span className="picker-name">{selected?.name ?? placeholder}</span>
        {project && selected?.detail && <Branch name={selected.detail} />}
        {!project && selected && value !== "default" && <span className="picker-detail">{selected.detail}</span>}
        <CaretSortIcon aria-hidden="true" />
      </ComboboxTrigger>
      <ComboboxContent anchor={button} className="picker-popup" sideOffset={6} collisionPadding={12}>
        <div className="picker-search">
          <MagnifyingGlassIcon aria-hidden="true" />
          <ComboboxInput ref={search} aria-label={`Search ${label.toLowerCase()}s`} autoComplete="off"
            onKeyDownCapture={event => {
              // Escape dismisses this picker before the enclosing native dialog.
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return
              event.preventDefault()
              event.stopPropagation()
              restoreFocus.current = true
              setOpen(false)
            }}
            spellCheck={false} maxLength={project ? 255 : 180}
            placeholder={project ? "Find a repository or branch" : label === "Template" ? "Find a thread" : "Search or enter provider/model-id"} />
        </div>
        <ComboboxEmpty className="picker-empty">
          {project ? "No matching repository or branch." : label === "Template" ? "No matching thread." : "Enter a full provider/model-id to use a custom model."}
        </ComboboxEmpty>
        <ComboboxList className="picker-list">
          {regular.map(option)}
          {agents.length > 0 && <ComboboxGroup>
            <ComboboxGroupLabel className="picker-group">Other Agents</ComboboxGroupLabel>
            {agents.map(option)}
          </ComboboxGroup>}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  </div>
}

function Branch({ name }: { name?: string }) {
  return <span className="picker-branch" title={name}><CommitIcon aria-hidden="true" /><span>{name}</span></span>
}
