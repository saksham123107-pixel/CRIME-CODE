# Example plugin marketplace

This directory is a Claude-compatible marketplace. It is not registered automatically; add it locally to try the
marketplace flow:

```sh
crimecode plugin marketplace add marketplaces/official
crimecode plugin install hello@crimecode-examples
```

The `hello` bundle shows the supported layout:

```text
plugins/hello/
  .claude-plugin/plugin.json   # bundle manifest
  skills/hello/SKILL.md        # skills
  commands/greet.md            # slash commands
  agents/reviewer.md           # agents
  .mcp.json                    # MCP servers
```

Installed components are available as `hello:<name>`, for example `/hello:greet`. The example MCP server is disabled so
installing the bundle does not start a process.

Hooks in `hooks/hooks.json` are discovered but are not executed yet.
