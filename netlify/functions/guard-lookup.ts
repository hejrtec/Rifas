import { type NetlifyEvent, runNetlifyRoute } from '../../backend/netlifyAdapter.ts';
import { handleGuardLookup } from '../../backend/raffleApiCore.ts';

export async function handler(event: NetlifyEvent) {
  return runNetlifyRoute(event, 'POST', ({ body, clientIp }) => handleGuardLookup(body, clientIp));
}
