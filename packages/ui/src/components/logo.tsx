import { type ComponentProps } from "solid-js"

// CrimeCode wordmark.
//
// The wordmark keeps the 234×42 viewBox used by every consumer (new-session,
// lodger, pin-board, brick-breaker), so layout geometry stays unchanged. "CRIME"
// renders in the base icon color, "CODE" in the strong color; the pair reads as
// one word at small sizes.

export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 16 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path data-slot="logo-logo-mark-c" d="M16 0H0V20H16V14H6V6H16V0Z" fill="var(--icon-strong-base)" />
      <rect data-slot="logo-logo-mark-pixel" x="10" y="8" width="4" height="4" fill="var(--icon-base)" />
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 80 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M80 0H0V100H80V80H20V20H80V0Z" fill="var(--icon-strong-base)" />
      <rect x="54" y="44" width="20" height="12" fill="var(--icon-base)" />
    </svg>
  )
}

export const Logo = (props: { class?: string }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 234 42"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <g fill="var(--icon-base)">
        {/* C */}
        <path d="M12 6H18V36H12ZM18 6H30V12H18ZM18 30H30V36H18Z" />
        {/* R */}
        <path d="M36 6H42V36H36ZM42 6H54V12H42ZM48 12H54V18H48ZM42 18H54V24H42ZM48 24H54V36H48Z" />
        {/* I */}
        <path d="M63 6H75V12H63ZM66 12H72V30H66ZM63 30H75V36H63Z" />
        {/* M */}
        <path d="M84 6H90V36H84ZM96 6H102V36H96ZM90 6H96V12H90ZM90 12H96V24H90Z" />
        {/* E */}
        <path d="M108 6H114V36H108ZM114 6H126V12H114ZM114 18H123V24H114ZM114 30H126V36H114Z" />
      </g>
      <g fill="var(--icon-strong-base)">
        {/* C */}
        <path d="M132 6H138V36H132ZM138 6H150V12H138ZM138 30H150V36H138Z" />
        {/* O */}
        <path d="M156 6H174V12H156ZM156 30H174V36H156ZM156 12H162V30H156ZM168 12H174V30H168Z" />
        {/* D */}
        <path d="M180 6H186V36H180ZM186 6H198V12H186ZM192 12H198V30H192ZM186 30H198V36H186Z" />
        {/* E */}
        <path d="M204 6H210V36H204ZM210 6H222V12H210ZM210 18H219V24H210ZM210 30H222V36H210Z" />
      </g>
    </svg>
  )
}
