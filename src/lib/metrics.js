/**
 * @typedef {{ indexes: string[], blobs: string[], doubles: number[] }} DataPoint
 * @typedef {{ writeDataPoint: (point: DataPoint) => void }} AnalyticsEngineDataset
 * @typedef {{ route: string, method: string, environment: string, version: string, status: number, durationMs: number }} RequestMetric
 */

/**
 * The only data a request records, from a fixed field list so nothing else from the request can leak in. The
 * environment is the index because Analytics Engine samples each index separately.
 * @param {RequestMetric} metric
 * @returns {DataPoint}
 */
export function requestPoint({ route, method, environment, version, status, durationMs }) {
  return { indexes: [environment], blobs: [route, method, environment, version], doubles: [status, durationMs] };
}

/**
 * @param {{ REQUESTS?: AnalyticsEngineDataset }} env
 * @param {RequestMetric} metric
 * @returns {boolean} whether the data point was written
 */
export function recordRequest(env, metric) {
  if (!env.REQUESTS) return false;
  try {
    env.REQUESTS.writeDataPoint(requestPoint(metric));
    return true;
  } catch {
    return false;
  }
}
