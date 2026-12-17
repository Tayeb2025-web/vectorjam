import { resource } from './mcpOAuth'

export const commands = {
  codex: 'codex mcp add vectorjam --url ' + resource,
  claude: 'claude mcp add --transport http vectorjam ' + resource,
}

// These prompts are public and static. Never include a session, grant, or file
// metadata in an app link. The client starts its own OAuth exchange after review.
const codexPrompt = [
  'Connect Vectorjam to Codex via MCP.',
  'If vectorjam is missing, run `' + commands.codex + '`.',
  'If it already uses that URL and needs sign-in, run `codex mcp login vectorjam`.',
  'If the URL differs, ask before changing it. Let me approve file access in the browser.',
  'Only configure the connection. Leave my project files and boards untouched.',
].join(' ')
const claudePrompt = [
  'Connect Vectorjam to Claude Code via MCP.',
  'If vectorjam is missing, run `' + commands.claude + '`.',
  'If it already exists with another URL, ask before changing it.',
  'Guide me through /mcp → vectorjam → Authenticate so I can approve file access in the browser.',
  'Only configure the connection. Leave my project files and boards untouched.',
].join(' ')

export const desktopApps = [
  { id: 'codex', name: 'Codex', subtitle: 'Desktop app', href: 'codex://new?prompt=' + encodeURIComponent(codexPrompt) },
  { id: 'claude', name: 'Claude', subtitle: 'Code in Claude Desktop', href: 'claude://code/new?q=' + encodeURIComponent(claudePrompt) },
] as const

// Claude's hosted connector works with the chat app without Claude Code.
export const claudeConnector = 'https://claude.ai/customize/connectors?' + new URLSearchParams({
  modal: 'add-custom-connector', connectorName: 'Vectorjam', connectorUrl: resource,
})
