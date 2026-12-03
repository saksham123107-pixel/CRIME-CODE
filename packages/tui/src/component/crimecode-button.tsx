import { createSignal } from "solid-js"
import { useCrimecode } from "../context/crimecode"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { DialogCrimecodeSettings } from "./dialog-crimecode-settings"

/** Cells reserved at the right end of the horizontal tab strip. */
export const CRIMECODE_BUTTON_WIDTH = 4

export function CrimecodeButton() {
  const crimecode = useCrimecode()
  const dialog = useDialog()
  const theme = useTheme()
  const [hovered, setHovered] = createSignal(false)
  const warning = () => crimecode.missing() > 0

  return (
    <text
      width={CRIMECODE_BUTTON_WIDTH}
      flexShrink={0}
      fg={warning() ? theme.text.feedback.warning.base : hovered() ? theme.text.base : theme.text.muted}
      bg={hovered() ? theme.background.action.primary.hovered : undefined}
      selectable={false}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
      onMouseUp={(event) => {
        event.preventDefault()
        event.stopPropagation()
        dialog.replace(() => <DialogCrimecodeSettings />)
      }}
    >
      {warning() ? " ⚙! " : " ⚙  "}
    </text>
  )
}
