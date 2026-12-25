import 'server-only';

import {
  adminRetailerEnqueueRun,
  adminRetailerGetRun,
  adminRetailerList,
  adminRetailerListRuns,
  adminRetailerUpdate,
  type AdminRetailerEnqueueRunData,
  type AdminRetailerUpdateData,
} from './generated';
import { callBackend } from './server';

const withSession = { withSession: true } as const;
const timeout = () => AbortSignal.timeout(5_000);

export function fetchAdminRetailers() {
  return callBackend((client) => adminRetailerList({ client, signal: timeout() }), withSession);
}

export function updateAdminRetailer(id: string, body: AdminRetailerUpdateData['body']) {
  return callBackend(
    (client) => adminRetailerUpdate({ client, path: { retailer_id: id }, body, signal: timeout() }),
    withSession
  );
}

export function enqueueAdminRetailerRun(body: NonNullable<AdminRetailerEnqueueRunData['body']>) {
  return callBackend(
    (client) => adminRetailerEnqueueRun({ client, body, signal: timeout() }),
    withSession
  );
}

export function fetchAdminRetailerRuns(query: { limit: number; offset: number }) {
  return callBackend(
    (client) => adminRetailerListRuns({ client, query, signal: timeout() }),
    withSession
  );
}

export function fetchAdminRetailerRun(id: string) {
  return callBackend(
    (client) => adminRetailerGetRun({ client, path: { run_id: id }, signal: timeout() }),
    withSession
  );
}
