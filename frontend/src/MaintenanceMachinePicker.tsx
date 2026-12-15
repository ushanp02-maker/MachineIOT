import { useId, useState } from 'react'

type MachineOption = {
  id: string
  name: string
}

type Props = {
  machines: MachineOption[]
  initial?: string
  onSelect?: (id: string) => void
}

export function MaintenanceMachinePicker({
  machines,
  initial = '',
  onSelect
}: Props) {
  const listId = useId()
  const [query, setQuery] = useState<string>()

  const optionLabel = (machine: MachineOption) =>
    machines.filter(m => m.name === machine.name).length > 1
      ? machine.name + ' (' + machine.id + ')'
      : machine.name

  const initialMachine = machines.find(m => m.id === initial)
  const value = query ?? (initialMachine ? optionLabel(initialMachine) : '')
  const selected = machines.find(m => optionLabel(m) === value)

  return (
    <label className="field">
      Machine
      <input
        type="text"
        list={listId}
        placeholder="Search or select machine..."
        value={value}
        autoComplete="off"
        required
        ref={input => {
          input?.setCustomValidity(
            value && !selected ? 'Select a registered machine.' : ''
          )
        }}
        onChange={event => {
          const text = event.target.value
          const machine = machines.find(m => optionLabel(m) === text)
          setQuery(text)
          event.target.setCustomValidity(
            text && !machine ? 'Select a registered machine.' : ''
          )
          onSelect?.(machine?.id || '')
        }}
      />
      <datalist id={listId}>
        {machines.map(machine => (
          <option key={machine.id} value={optionLabel(machine)} />
        ))}
      </datalist>
      <input type="hidden" name="machineId" value={selected?.id || ''} />
    </label>
  )
}
