// AppError.js
// An error class for EXPECTED, operational failures (engine missing, bad
// AI response, ...) that should be shown to the user clearly, as opposed
// to unexpected programming errors.

export class AppError extends Error {
  /**
   * @param {string} message  user-facing message
   * @param {string} [code]   short internal code to tell error kinds apart
   */
  constructor(message, code = "INTERNAL_ERROR") {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.isOperational = true;
    Error.captureStackTrace?.(this, this.constructor);
  }
}
