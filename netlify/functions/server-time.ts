import { type NetlifyEvent, runNetlifyRoute } from '../../backend/netlifyAdapter.ts';
import { handleServerTime } from '../../backend/raffleApiCore.ts';

export async function handler(event: NetlifyEvent) {
  return runNetlifyRoute(event, 'GET', () => handleServerTime());
}
