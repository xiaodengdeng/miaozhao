export class AppError extends Error {
  constructor(code, message, httpStatus = 400) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export const fail = (code, message, httpStatus = 400) => new AppError(code, message, httpStatus);
