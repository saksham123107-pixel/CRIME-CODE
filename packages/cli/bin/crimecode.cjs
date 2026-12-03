#!/usr/bin/env node
// CrimeCode: thin shim over the opencode CLI loader. Keeps the binary name
// "crimecode" on PATH, forwards to the normal cached launcher.
require("./opencode.cjs")
