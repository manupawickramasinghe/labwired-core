// Re-exports the external kicad-cli converter so viewer MCP and boardscan share one implementation.
export { DEFAULT_TIMEOUT_SECONDS, convertBoard } from '../viewer/mcp/convert.js';
