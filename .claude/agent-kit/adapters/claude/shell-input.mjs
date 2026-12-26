// What the guards judge of a shell tool's call: Bash, PowerShell and Monitor. Monitor runs its command in the shell Bash
// does (Git Bash on Windows), so only PowerShell's is read as PowerShell.

/** The command of a hook input and how to read it, or null for a Monitor call that opens a WebSocket and runs nothing. */
export function shellCommand({ tool_name: tool, tool_input: input }) {
  if (tool === 'Monitor' && typeof input?.command !== 'string') {
    if (input?.command === undefined && typeof input?.ws === 'object' && input.ws !== null) return null;
    throw new Error('no command and no WebSocket in the input of Monitor');
  }
  return { command: input?.command ?? '', ps: tool === 'PowerShell' };
}
