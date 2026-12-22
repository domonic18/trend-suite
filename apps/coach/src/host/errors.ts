/** Host 层错误：code 是接口错误体的唯一判别，httpStatus 决定 BFF 响应码。 */
export class CoachError extends Error {
  constructor(
    readonly code: string,
    readonly httpStatus: number,
    message: string,
  ) {
    super(message)
    this.name = 'CoachError'
  }
}

export function isCoachError(value: unknown): value is CoachError {
  return value instanceof CoachError
}

