export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}
export const notFound = (what = "Resource") => new HttpError(404, "not_found", `${what} not found.`);
export const forbidden = (msg = "You do not have permission to do that.") => new HttpError(403, "forbidden", msg);
export const conflict = (code: string, msg: string) => new HttpError(409, code, msg);
