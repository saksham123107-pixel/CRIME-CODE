import { createEffect, For, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { prefersReducedMotion } from "@opencode/ui/motion"

const target = ["c", "r", "i", "m", "e", "c", "o", "d", "e"] as const

const choices = ["c", "r", "i", "m", "e", "o", "d"] as const

export function AnimatedWordmark(props: { active: boolean }) {
  const [state, setState] = createStore({ letters: [...target] })
  const timers = new Set<ReturnType<typeof setTimeout>>()

  createEffect(
    on(
      () => props.active,
      (active) => {
        timers.forEach(clearTimeout)
        timers.clear()

        if (!active || prefersReducedMotion()) {
          setState("letters", [...target])

          return
        }

        const starts = target.map(() => choices[Math.floor(Math.random() * choices.length)])
        const settles = target.map(() => 6 + Math.floor(Math.random() * 8))
        const last = Math.max(...settles)
        setState("letters", starts)

        Array.from({ length: last }, (_, index) => index + 1).forEach((tick) => {
          const timer = setTimeout(() => {
            setState(
              "letters",
              target.map((letter, index) =>
                tick >= settles[index] ? letter : choices[Math.floor(Math.random() * choices.length)],
              ),
            )
            timers.delete(timer)
          }, tick * 75)

          timers.add(timer)
        })
      },
    ),
  )

  onCleanup(() => timers.forEach(clearTimeout))

  return (
    <svg class="settings-about-wordmark" viewBox="0 0 234 42" aria-hidden="true">
      <defs>
        <symbol id="settings-about-letter-c" viewBox="0 0 24 42">
          <path d="M0 6H6V36H0ZM6 6H18V12H6ZM6 30H18V36H6Z" />
        </symbol>
        <symbol id="settings-about-letter-r" viewBox="0 0 24 42">
          <path d="M0 6H6V36H0ZM6 6H18V12H6ZM12 12H18V18H12ZM6 18H18V24H6ZM12 24H18V36H12Z" />
        </symbol>
        <symbol id="settings-about-letter-i" viewBox="0 0 24 42">
          <path d="M3 6H15V12H3ZM6 12H12V30H6ZM3 30H15V36H3Z" />
        </symbol>
        <symbol id="settings-about-letter-m" viewBox="0 0 24 42">
          <path d="M0 6H6V36H0ZM12 6H18V36H12ZM6 6H12V12H6ZM6 12H12V24H6Z" />
        </symbol>
        <symbol id="settings-about-letter-e" viewBox="0 0 24 42">
          <path d="M0 6H6V36H0ZM6 6H18V12H6ZM6 18H15V24H6ZM6 30H18V36H6Z" />
        </symbol>
        <symbol id="settings-about-letter-o" viewBox="0 0 24 42">
          <path d="M0 6H18V12H0ZM0 30H18V36H0ZM0 12H6V30H0ZM12 12H18V30H12Z" />
        </symbol>
        <symbol id="settings-about-letter-d" viewBox="0 0 24 42">
          <path d="M0 6H6V36H0ZM6 6H18V12H6ZM12 12H18V30H12ZM6 30H18V36H6Z" />
        </symbol>
      </defs>
      <For each={state.letters}>
        {(letter, index) => (
          <use href={`#settings-about-letter-${letter}`} x={12 + index() * 24} width="24" height="42" />
        )}
      </For>
    </svg>
  )
}
