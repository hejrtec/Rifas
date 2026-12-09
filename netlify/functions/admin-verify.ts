import { handleAdminVerify } from '../../backend/adminVerifyCore.ts';
import { type NetlifyEvent, runNetlifyRoute } from '../../backend/netlifyAdapter.ts';

export async function handler(event: NetlifyEvent) {
  return runNetlifyRoute(event, 'POST', ({ authHeader }) => handleAdminVerify(authHeader));
}
