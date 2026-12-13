export const CUBE_REQUEST_LIMIT = 8;

export function cubeFirstLoadPass(result: {
  readonly successfulRequests: readonly string[];
  readonly pixel: readonly number[];
  readonly optionalRequests: readonly string[];
  readonly unexpectedRequests: readonly string[];
  readonly errors: readonly string[];
}): boolean {
  const { successfulRequests, pixel, optionalRequests, unexpectedRequests, errors } = result;
  return successfulRequests.length <= CUBE_REQUEST_LIMIT
    && pixel.length === 3 && pixel[0] === 212 && pixel[1] === 94 && pixel[2] === 27
    && optionalRequests.length === 0 && unexpectedRequests.length === 0 && errors.length === 0;
}
