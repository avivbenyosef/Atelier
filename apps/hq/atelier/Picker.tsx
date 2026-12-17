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

export function Picker({ label, value, choices, disabled, placeholder, onChange, compact, loading, loadError }: {
  label: "Project" | "Model" | "Template"
  value: string
  choices: Choice[]
  disabled: boolean
  placeholder: string
  onChange: (id: string) => void
  compact?: boolean
  loading?: boolean
  loadError?: string
}) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null)
  const [query, setQuery] = useState("")
  const restoreFocus = useRef(false)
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
      keywords={project ? [choice.detail ?? ""] : [choice.id, choice.detail ?? ""]} className="picker-option choice-option">
      <Icon aria-hidden="true" />
      <ComboboxItemText className="picker-name" title={project ? choice.name : choice.id}>{choice.name}</ComboboxItemText>
      {project && choice.detail ? <Branch name={choice.detail} /> : <span className="picker-detail">{choice.detail}</span>}
      <ComboboxItemIndicator><CheckIcon aria-hidden="true" /></ComboboxItemIndicator>
    </ComboboxItem>
  }

  return <div className={`picker${compact ? " picker-compact" : ""}`}>
    {!compact && <div className="picker-label">{label}{label !== "Template" && <span>Optional</span>}</div>}
    <Combobox<string> disabled={disabled} value={selected?.id ?? null} query={query}
      autoHighlight="always" filter="contains" onQueryChange={setQuery}
      onOpenChange={(next, { reason }) => {
        if (next) setQuery("")
        restoreFocus.current = reason === "item-press" || reason === "escape-key"
      }}
      onOpenChangeComplete={next => {
        if (next || !restoreFocus.current) return
        // The native popover can restore its previous focus as it leaves the top layer.
        requestAnimationFrame(() => {
          if (!restoreFocus.current) return
          restoreFocus.current = false
          button?.focus({ preventScroll: true })
        })
      }}
      onValueChange={id => { if (id !== null) onChange(id) }}>
      <ComboboxTrigger ref={setButton} className="picker-button" type="button"
        aria-label={`${label}: ${selected?.name ?? placeholder}`} title={compact ? selected?.name : undefined}>
        <Icon aria-hidden="true" />
        {compact && <span className="picker-chip-label">{label}</span>}
        <span className="picker-name">{selected?.name ?? placeholder}</span>
        {!compact && project && selected?.detail && <Branch name={selected.detail} />}
        {!compact && !project && selected && value !== "default" && <span className="picker-detail">{selected.detail}</span>}
        <CaretSortIcon aria-hidden="true" />
      </ComboboxTrigger>
      <ComboboxContent anchor={button} className={`choice-popup picker-popup${compact ? " picker-popup-compact" : ""}`}
        sideOffset={6} align="start" collisionPadding={12}>
        <div className="picker-search">
          <MagnifyingGlassIcon aria-hidden="true" />
          <ComboboxInput autoFocus aria-label={`Search ${label.toLowerCase()}s`} autoComplete="off"
            spellCheck={false} maxLength={project ? 255 : 180}
            placeholder={project ? "Find a repository or branch" : label === "Template" ? "Find a thread" : "Search or enter provider/model-id"} />
        </div>
        {loading && <div role="status" className="sr">Finding repositories…</div>}
        {!loading && !loadError && <ComboboxEmpty className="choice-note picker-empty">
          {project ? "No matching repository or branch." : label === "Template" ? "No matching thread." : "Enter a full provider/model-id to use a custom model."}
        </ComboboxEmpty>}
        {loadError && <div role="status" className="choice-note">{loadError}</div>}
        <ComboboxList className="choice-list picker-list" data-reserve={project && !query && !loadError || undefined}
          aria-busy={loading || undefined}>
          {regular.map(option)}
          {agents.length > 0 && <ComboboxGroup>
            <ComboboxGroupLabel className="picker-group">Other Agents</ComboboxGroupLabel>
            {agents.map(option)}
          </ComboboxGroup>}
          {loading && <PopupSkeleton />}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  </div>
}

export function PopupSkeleton() {
  return <div className="choice-skeleton" aria-hidden="true"><span /><span /><span /></div>
}

function Branch({ name }: { name?: string }) {
  return <span className="picker-branch" title={name}><CommitIcon aria-hidden="true" /><span>{name}</span></span>
}
