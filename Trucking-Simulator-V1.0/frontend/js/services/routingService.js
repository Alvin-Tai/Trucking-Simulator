/**
 * Road routing abstraction layer.
 * V1.0 uses the verified California 5-terminal highway driving distance matrix.
 * NEVER silently falls back to straight-line (Haversine) distance.
 */
export class RoutingService {
  constructor(matrixData) {
    this.unit = matrixData.unit || 'miles';
    this.profile = matrixData.profile || 'highway_driving';
    this.collectedAt = matrixData.collected_at || '';
    this.map = new Map();
    for (const r of matrixData.routes || []) {
      const a = r.origin;
      const b = r.destination;
      this.map.set(`${a}->${b}`, r);
      this.map.set(`${b}->${a}`, { ...r, origin: b, destination: a });
    }
  }

  getDistance(originCode, destCode) {
    if (!originCode || !destCode) {
      throw new Error('Origin and destination terminals are required.');
    }
    if (originCode === destCode) {
      return { distance_miles: 0, source_type: 'same_terminal', source_url: '', confidence: 'Verified' };
    }
    const route = this.map.get(`${originCode}->${destCode}`);
    if (!route) {
      throw new Error(
        `Verified road distance not found for ${originCode} -> ${destCode}. ` +
        `Straight-line fallback is strictly disabled by project rules.`
      );
    }
    return {
      distance_miles: route.distance_miles,
      source_type: 'preloaded_matrix',
      source_url: route.source_url,
      confidence: route.confidence || 'Verified',
      collected_at: this.collectedAt
    };
  }
}
