// Why the server couldn't start listening, in words a person can act on.
// Undefined for an error we don't recognise, so the caller can let it through with its stack trace.
export function listenErrorMessage(error: unknown, host: string, port: number): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'EADDRINUSE') {
    const other = port === 3001 ? 3002 : 3001;
    return `port ${port} is already in use. Set PORT to another one, for example PORT=${other}, and start again.`;
  }
  if (code === 'EACCES') {
    return `not allowed to use port ${port}. Set PORT to a number from 1024 up, for example PORT=3000, and start again.`;
  }
  if (code === 'EADDRNOTAVAIL' || code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return (
      `can't listen on HOST "${host}": it isn't an address of this machine. ` +
      'Leave HOST unset to serve this machine only, or set HOST=0.0.0.0 to serve the network.'
    );
  }
  return undefined;
}
