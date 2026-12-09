import { type NetlifyEvent, runNetlifyRoute } from '../../backend/netlifyAdapter.ts';
import { handleGuardReserve } from '../../backend/raffleApiCore.ts';

export async function handler(event: NetlifyEvent) {
  return runNetlifyRoute(event, 'POST', ({ body, clientIp }) => handleGuardReserve(body, clientIp));
}
