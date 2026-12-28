/** An error whose message is safe and useful to show to the person. */
export class AppError extends Error {
  readonly status: number;
  readonly hint: string | undefined;
  readonly code: string | undefined;
  constructor(status: number, message: string, opts: { hint?: string; code?: string } = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.hint = opts.hint;
    this.code = opts.code;
  }
}
export const notFound = (what: string): AppError => new AppError(404, `${what} no longer exists.`);
export const badRequest = (message: string, hint?: string): AppError => new AppError(400, message, hint ? { hint } : {});
export const conflict = (message: string, hint?: string): AppError => new AppError(409, message, hint ? { hint } : {});

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const isAbort = (e: unknown): boolean => e instanceof Error && (e.name === 'AbortError' || e.name === 'APIUserAbortError');
