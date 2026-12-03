import { Component, For } from "solid-js"
import { Button } from "@opencode/ui/button"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import "@/settings/settings.css"

const repository = "https://github.com/Tazmyan/CrimeCode"

const links = [
  {
    id: "repository",
    url: repository,
    title: "settings.github.repository.title",
    description: "settings.github.repository.description",
    action: "settings.github.repository.open",
  },
  {
    id: "issues",
    url: `${repository}/issues`,
    title: "settings.github.issues.title",
    description: "settings.github.issues.description",
    action: "settings.github.issues.open",
  },
  {
    id: "releases",
    url: `${repository}/releases`,
    title: "settings.github.releases.title",
    description: "settings.github.releases.description",
    action: "settings.github.releases.open",
  },
] as const

export const SettingsGithub: Component = () => {
  const language = useLanguage()
  const platform = usePlatform()

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.tab.github")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.github.description")}</span>
          </div>
        </div>
      </div>

      <div class="settings-tab-body">
        <div class="settings-section">
          <SettingsList>
            <For each={links}>
              {(link) => (
                <SettingsRow title={language.t(link.title)} description={language.t(link.description)}>
                  <Button
                    data-action={`settings-github-${link.id}`}
                    type="button"
                    variant="outline"
                    size="normal"
                    onClick={() => platform.openExternal(link.url)}
                  >
                    {language.t(link.action)}
                  </Button>
                </SettingsRow>
              )}
            </For>
          </SettingsList>
        </div>
      </div>
    </>
  )
}
