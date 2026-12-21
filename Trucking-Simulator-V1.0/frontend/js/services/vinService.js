/**
 * Generates clearly marked SIMULATED VIN identifiers for virtual fleet realism.
 * Never impersonates real registered vehicle identities.
 */
const CHARS = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';

export function generateSimulatedVin(category = 'tractor', seq = 1) {
  const prefix = category === 'tractor' ? 'SIM-TRK' : 'SIM-TRL';
  const seqPart = String(seq).padStart(4, '0');
  let randomPart = '';
  for (let i = 0; i < 6; i++) {
    randomPart += CHARS[Math.floor(Math.random() * CHARS.length)];
  }
  return `${prefix}-${seqPart}-${randomPart}`;
}
