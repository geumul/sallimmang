// Turns a failed listen into one line that says what to change. Undefined means it's not one we know,
// so the caller lets it through with its stack trace.
export function listenErrorMessage(error: unknown, at: { host: string; port: number }): string | undefined {
  switch ((error as { code?: unknown } | null)?.code) {
    case 'EADDRINUSE':
      return `port ${at.port} is already in use. Set PORT to another one and start again, for example PORT=${at.port === 3001 ? 3002 : 3001}.`;
    case 'EACCES':
      return `not allowed to use port ${at.port}. Ports below 1024 often need extra rights. Set PORT to a higher one and start again, for example PORT=3000.`;
    case 'EADDRNOTAVAIL':
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return (
        `cannot listen on "${at.host}", it is not an address of this machine. ` +
        'Set SALLIMMANG_HOST to one that is, to 0.0.0.0 for all of them, or leave it out for this machine only.'
      );
    default:
      return undefined;
  }
}
