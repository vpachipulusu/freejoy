import 'server-only';

import {
  adminRetailerApproveCandidate,
  adminRetailerEnqueueRun,
  adminRetailerGetRun,
  adminRetailerListCandidates,
  adminRetailerList,
  adminRetailerListRuns,
  adminRetailerSearchCandidates,
  adminRetailerSkipCandidate,
  adminRetailerUpdate,
  type AdminRetailerEnqueueRunData,
  type AdminRetailerListCandidatesData,
  type AdminRetailerUpdateData,
  type RetailerDiscoveryCandidateView,
} from './generated';
import { callBackend } from './server';

export type { RetailerDiscoveryCandidateView };

const withSession = { withSession: true } as const;
const timeout = () => AbortSignal.timeout(5_000);

export function fetchAdminRetailers() {
  return callBackend((client) => adminRetailerList({ client, signal: timeout() }), withSession);
}

export function fetchAdminRetailerCandidates(
  query: NonNullable<AdminRetailerListCandidatesData['query']>
) {
  return callBackend(
    (client) => adminRetailerListCandidates({ client, query, signal: timeout() }),
    withSession
  );
}

export function searchAdminRetailerCandidates() {
  return callBackend(
    (client) => adminRetailerSearchCandidates({ client, signal: AbortSignal.timeout(15_000) }),
    withSession
  );
}

export function reviewAdminRetailerCandidate(id: string, decision: 'approved' | 'skipped') {
  return callBackend(
    (client) =>
      decision === 'approved'
        ? adminRetailerApproveCandidate({ client, path: { candidate_id: id }, signal: timeout() })
        : adminRetailerSkipCandidate({ client, path: { candidate_id: id }, signal: timeout() }),
    withSession
  );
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
