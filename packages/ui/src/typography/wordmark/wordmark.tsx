import { createUniqueId, type ComponentProps } from "solid-js"

// CrimeCode splash + hero wordmark.
//
// Nine letters — C R I M E C O D E — on the same 234×42 viewBox the small
// Logo uses (packages/ui/src/components/logo.tsx). Downstream the splash
// renders this with `w-4/5` + `h-auto`, so the aspect ratio of the viewBox is
// all that matters — the browser scales it to whatever pixel size the layout
// allocates.
//
// Letter grid (6px pixel grid, 18px glyphs on a 24px pitch):
//   C   x=12..30   R  x=36..54   I  x=63..75   M x=84..102  E x=108..126
//   C  x=132..150  O x=156..174  D x=180..198  E x=204..222
// CRIME is the light half of the wordmark, CODE the strong half in the Logo.
export function Wordmark(
  props: Pick<ComponentProps<"svg">, "class"> & { fade?: boolean; muted?: boolean; outline?: boolean },
) {
  const mask = createUniqueId()
  const maskGradient = createUniqueId()
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 234 42"
      fill="none"
      classList={{
        [props.class ?? ""]: !!props.class,
        "overflow-visible [&_path]:[vector-effect:non-scaling-stroke]": props.outline,
      }}
    >
      <g opacity={props.muted === false ? 1 : 0.6} class="[[data-color-scheme=dark]_&]:opacity-100">
        <g mask={props.fade === false ? undefined : `url(#${mask})`}>
          <g
            opacity={props.muted === false ? 1 : 0.16 * 0.7}
            fill={props.outline ? "none" : "currentColor"}
            stroke={props.outline ? "currentColor" : undefined}
            stroke-width={props.outline ? 1 : undefined}
          >
            {/* C */}
            <path pathLength={props.outline ? 1 : undefined} d="M12 6H18V36H12ZM18 6H30V12H18ZM18 30H30V36H18Z" />
            {/* R */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M36 6H42V36H36ZM42 6H54V12H42ZM48 12H54V18H48ZM42 18H54V24H42ZM48 24H54V36H48Z"
            />
            {/* I */}
            <path pathLength={props.outline ? 1 : undefined} d="M63 6H75V12H63ZM66 12H72V30H66ZM63 30H75V36H63Z" />
            {/* M */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M84 6H90V36H84ZM96 6H102V36H96ZM90 6H96V12H90ZM90 12H96V24H90Z"
            />
            {/* E */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M108 6H114V36H108ZM114 6H126V12H114ZM114 18H123V24H114ZM114 30H126V36H114Z"
            />
            {/* C */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M132 6H138V36H132ZM138 6H150V12H138ZM138 30H150V36H138Z"
            />
            {/* O */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M156 6H174V12H156ZM156 30H174V36H156ZM156 12H162V30H156ZM168 12H174V30H168Z"
            />
            {/* D */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M180 6H186V36H180ZM186 6H198V12H186ZM192 12H198V30H192ZM186 30H198V36H186Z"
            />
            {/* E */}
            <path
              pathLength={props.outline ? 1 : undefined}
              d="M204 6H210V36H204ZM210 6H222V12H210ZM210 18H219V24H210ZM210 30H222V36H210Z"
            />
          </g>
        </g>
      </g>
      <defs>
        <mask id={mask} style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="234" height="42">
          <rect width="234" height="42" fill={`url(#${maskGradient})`} />
        </mask>
        <linearGradient id={maskGradient} x1="117" y1="22" x2="117" y2="42" gradientUnits="userSpaceOnUse">
          <stop stop-color="white" stop-opacity="0.7" />
          <stop offset="1" stop-color="white" stop-opacity="0" />
        </linearGradient>
      </defs>
    </svg>
  )
}
